#!/usr/bin/env node
// Compares two result files of steps.mjs: median times and checksums, step by step.
//
//   node tools/bench/compare.mjs BEFORE.csv AFTER.csv [--slower PERCENT]
//
// Exit code 1 when a checksum differs, a step failed or is missing in one file, or a step
// got slower by more than --slower percent (default 15). Exit code 2: wrong use.

import { median, readCsv } from "./lib.mjs";

const args = process.argv.slice(2);
let slower = 15;
const at = args.indexOf("--slower");
if (at >= 0) slower = Number(args.splice(at, 2)[1]);
if (args.length !== 2 || !(slower >= 0)) {
  console.error("usage: node tools/bench/compare.mjs BEFORE.csv AFTER.csv [--slower PERCENT]");
  process.exit(2);
}

function load(file) {
  const steps = new Map();
  for (const r of readCsv(file)) {
    const key = `${r.test}\t${r.rows}`;
    const s = steps.get(key) ?? { ms: [], sums: new Set(), failed: 0 };
    steps.set(key, s);
    if (r.ok !== "1") { s.failed++; continue; }
    s.ms.push(Number(r.ms));
    s.sums.add(JSON.parse(r.extra || "{}").checksum ?? "");
  }
  return steps;
}

const [before, after] = args.map(load);
if (!before.size || !after.size) {
  console.error("one of the files has no results");
  process.exit(2);
}
const sizes = new Set([...before.keys(), ...after.keys()].map((k) => k.split("\t")[1]));
const ms = (v) => (v === null ? "-" : v >= 100 ? v.toFixed(0) : v.toFixed(1));
const problems = [];
const lines = ["| Step | Before (ms) | After (ms) | Change | Results |", "|---|---:|---:|---:|---|"];
for (const key of new Set([...before.keys(), ...after.keys()])) {
  const [test, rows] = key.split("\t");
  const name = sizes.size > 1 ? `${test} (${rows} rows)` : test;
  const b = before.get(key), a = after.get(key);
  const mb = b?.ms.length ? median(b.ms) : null, ma = a?.ms.length ? median(a.ms) : null;
  const change = mb !== null && ma !== null ? (mb > 0 ? (ma / mb - 1) * 100 : 0) : null;
  let results;
  if (!b || !a) results = `MISSING in ${b ? "after" : "before"}`;
  else if (b.failed || a.failed) results = `FAILED runs: ${b.failed} before, ${a.failed} after`;
  else {
    // Every run of a step must have given the same result, in both files.
    const all = new Set([...b.sums, ...a.sums]);
    if (all.size === 1) results = all.has("") ? "no checksum" : "equal";
    else results = b.sums.size > 1 || a.sums.size > 1 ? "DIFFERENT between runs of one file" : "DIFFERENT";
  }
  if (/^[A-Z]{3}/.test(results)) problems.push(`${name}: ${results}`);
  if (change !== null && change > slower) problems.push(`${name}: ${change.toFixed(0)}% slower`);
  lines.push(`| ${name} | ${ms(mb)} | ${ms(ma)} | ${change === null ? "-" : `${change > 0 ? "+" : ""}${change.toFixed(0)}%${change > slower ? " SLOWER" : ""}`} | ${results} |`);
}
console.log(lines.join("\n"));
console.log(problems.length ? `\nNOT OK (limit: ${slower}% slower)\n${problems.map((p) => `- ${p}`).join("\n")}` : `\nOK: every checksum is equal and no step is more than ${slower}% slower.`);
process.exit(problems.length ? 1 : 0);
