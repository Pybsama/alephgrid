// What the timing harness is built from: the server process, HTTP, the WebSocket client,
// checksums and the result file.

import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

export const now = () => performance.now();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const HEADER = "utc,machine,rows,config,test,run,ms,ok,error,rss_peak_mb,data_dir_mb,extra,note";
export const MACHINE = `${os.cpus()[0]?.model ?? os.arch()} ${os.cpus().length} cores ${Math.round(os.totalmem() / 2 ** 30)} GB`;

/** Checksum of any JSON value. Numbers, strings, order and nulls all count. */
export const checksum = (value) => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

const run = (cmd, args) => new Promise((ok) => execFile(cmd, args, (e, out) => ok(e ? "" : out)));

// ------------------------------------------------------------------ the server

/** One server on 127.0.0.1, started and stopped by its own process id. */
export class Server {
  constructor({ bin, port, memory, dataDir, log }) {
    Object.assign(this, { bin, port, memory, dataDir, log, child: null, peak: 0 });
    // Resident memory, sampled about five times a second.
    this.timer = setInterval(() => this.sample(), 200);
    this.timer.unref();
  }

  async sample() {
    const pid = this.child?.pid;
    if (!pid || this.sampling) return;
    this.sampling = true;
    const kb = Number.parseInt(await run("ps", ["-o", "rss=", "-p", String(pid)]), 10) || 0;
    this.sampling = false;
    this.peak = Math.max(this.peak, kb / 1024);
  }

  /** Starts the program and returns the milliseconds until it answers. */
  async start() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const log = fs.openSync(this.log, "a");
    const t = now();
    const args = ["--data-dir", this.dataDir, "--host", "127.0.0.1", "--port", String(this.port), "--memory-budget", this.memory, "--no-browser", "--unsafe-trust-loopback"];
    const child = spawn(this.bin, args, { stdio: ["ignore", log, log] });
    fs.closeSync(log);
    this.child = child;
    let failed = null;
    child.once("error", (e) => (failed = e));
    for (;;) {
      if (failed) throw failed;
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`the server exited (${child.exitCode ?? child.signalCode}); see ${this.log}`);
      try {
        this.config = await this.request("GET", "/api/config");
        break;
      } catch (e) {
        if (now() - t > 60_000) throw new Error(`the server did not answer in 60 s: ${e.message}`);
        await sleep(5);
      }
    }
    const ms = now() - t;
    fs.appendFileSync(`${this.log}.pids`, `${new Date().toISOString()} started ${child.pid}\n`);
    return ms;
  }

  /** Asks this server, and only this process, to stop, and waits for it. */
  async stop() {
    const child = this.child;
    this.child = null;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise((r) => child.once("exit", r));
    child.kill("SIGTERM");
    const hard = setTimeout(() => {
      console.error(`server ${child.pid} did not stop in 60 s: killed`);
      child.kill("SIGKILL");
    }, 60_000);
    await gone;
    clearTimeout(hard);
    fs.appendFileSync(`${this.log}.pids`, `${new Date().toISOString()} stopped ${child.pid}\n`);
  }

  /** One HTTP request. `body` is sent as JSON, `file` as it is; `to` saves the answer. */
  request(method, url, { body, file, headers = {}, to } = {}) {
    return new Promise((ok, no) => {
      const h = { ...headers };
      if (body !== undefined) {
        body = JSON.stringify(body);
        h["content-type"] = "application/json";
        h["content-length"] = Buffer.byteLength(body);
      }
      if (file) h["content-length"] = fs.statSync(file).size;
      const r = http.request({ host: "127.0.0.1", port: this.port, method, path: url, headers: h, agent: false }, (res) => {
        if (to && res.statusCode < 300) {
          const out = fs.createWriteStream(to);
          res.on("error", no);
          out.on("error", no);
          out.on("finish", () => (res.complete ? ok(null) : no(new Error("the answer was cut off"))));
          return void res.pipe(out);
        }
        const parts = [];
        res.on("data", (d) => parts.push(d));
        res.on("error", no);
        res.on("end", () => {
          const text = Buffer.concat(parts).toString();
          if (res.statusCode >= 300) return no(new Error(`HTTP ${res.statusCode} ${text.slice(0, 600)}`));
          // MCP answers as a stream of events; the last one holds the result.
          if (/^(event|data|id):/.test(text)) return ok(JSON.parse(text.split("\n").filter((l) => l.startsWith("data:")).at(-1).slice(5)));
          ok(text ? JSON.parse(text) : null);
        });
      });
      r.on("error", no);
      if (file) fs.createReadStream(file, { highWaterMark: 1 << 20 }).on("error", no).pipe(r);
      else r.end(body);
    });
  }
}

// ------------------------------------------------------------------ the WebSocket client

export class Client {
  static async open(port, workbook) {
    const c = new Client();
    c.pending = new Map();
    c.next = 0;
    c.calculating = []; // [time, cells waiting], as the server announces them
    c.ws = new WebSocket(`ws://127.0.0.1:${port}/ws/${workbook}`);
    let hello;
    const ready = new Promise((r) => (hello = r));
    c.ws.onmessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.event) {
        if (d.event === "hello") hello();
        if (d.event === "calculating") c.calculating.push([now(), d.waiting]);
        return;
      }
      const p = c.pending.get(d.id);
      if (!p) return;
      c.pending.delete(d.id);
      if (d.ok) p[0](d.result);
      else p[1](Object.assign(new Error(`${d.code ?? "error"}: ${d.error}`), { code: d.code }));
    };
    const closed = new Promise((_, no) => {
      c.ws.onclose = () => {
        for (const p of c.pending.values()) p[1](new Error("connection closed"));
        c.pending.clear();
        no(new Error("connection closed"));
      };
    });
    closed.catch(() => {});
    await Promise.race([ready, closed]);
    return c;
  }

  call(op, params = {}) {
    const id = ++this.next;
    return new Promise((ok, no) => {
      if (this.ws.readyState !== WebSocket.OPEN) return no(new Error("connection closed"));
      this.pending.set(id, [ok, no]);
      this.ws.send(JSON.stringify({ id, op, ...params }));
    });
  }

  close() {
    this.ws.close();
  }
}

// ------------------------------------------------------------------ results

const field = (s) => (/[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);

export class Results {
  constructor(file, { rows, label, server }) {
    Object.assign(this, { file, rows, label, server, failed: 0 });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!fs.existsSync(file)) fs.writeFileSync(file, HEADER + "\n");
  }

  /** Times `f`. Its answer, or its error, goes to `write` later, with a checksum. */
  async measure(test, runNumber, f) {
    this.server.peak = 0;
    const t = now();
    let value, error, ms;
    try {
      value = await f();
      ms = value?.ms ?? now() - t; // a step that waits for events says itself when it was done
    } catch (e) {
      ms = now() - t;
      error = e.message;
      const c = this.server.child;
      if (c && (c.exitCode !== null || c.signalCode !== null)) error += ` [server exited ${c.exitCode ?? c.signalCode}]`;
    }
    await this.server.sample();
    return { test, run: runNumber, ms, value, error, peak: this.server.peak };
  }

  async write(m, sum, extra = {}) {
    const mb = Number.parseInt(await run("du", ["-sm", this.server.dataDir]), 10) || "";
    const error = m.error ? String(m.error).replaceAll("\n", " ").slice(0, 800) : "";
    if (error) this.failed++;
    const note = `load ${os.loadavg()[0].toFixed(1)}; version ${this.server.config?.version ?? "?"}`;
    const row = [new Date().toISOString(), MACHINE, this.rows, this.label, m.test, m.run, m.ms.toFixed(2), error ? 0 : 1, error, m.peak.toFixed(0), mb, JSON.stringify({ ...(error || !sum ? {} : { checksum: sum }), ...extra }), note];
    fs.appendFileSync(this.file, row.map((v) => field(String(v))).join(",") + "\n");
    console.log(`${new Date().toISOString().slice(11, 19)} ${m.test} #${m.run} ${m.ms.toFixed(1)} ms ${error ? `FAILED ${error}` : (sum ?? "")}`);
  }

  /**
   * Times `f`, then works out the checksum of its answer outside the timing. A result that
   * cannot be checked is a failed step.
   */
  async step(test, runNumber, f, check, extra) {
    const m = await this.measure(test, runNumber, f);
    let sum;
    if (!m.error && check) {
      try {
        sum = await check(m.value);
      } catch (e) {
        m.error = `check: ${e.message}`;
      }
    }
    await this.write(m, sum, typeof extra === "function" ? (m.error ? {} : extra(m.value)) : extra);
    return m.error ? undefined : m.value;
  }
}

/** Rows of a CSV file as objects. */
export function readCsv(file) {
  const text = fs.readFileSync(file, "utf8");
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === "," || ch === "\n") {
      row.push(cell);
      cell = "";
      if (ch === "\n") { rows.push(row); row = []; }
    } else if (ch !== "\r") cell += ch;
  }
  if (cell || row.length) rows.push([...row, cell]);
  const head = rows.shift() ?? [];
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

export function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
