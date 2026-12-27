// The person goes on at once after a command that moves rows, columns or their order. Whatever they do
// before its answer ends as if they had waited for it, or it is said what was not entered.
//
// Every case is done twice, side by side: with a pause after the command, and with its answer on its way.
// CI runs the cases that are named in PART; WAITING=all runs all of them.

import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { Server, goToCell, menuCommand, menuItem, type WsClient } from "./server";

test.describe.configure({ mode: "parallel" });
const server = new Server();
test.beforeAll(async () => server.start());
test.afterAll(async () => server.dispose());

const ALL = process.env.WAITING === "all", CHROMIUM = (process.env.E2E_BROWSER ?? "chromium") === "chromium";
/** What CI runs in every browser: about 6 minutes with one worker. */
const PART = new Set([
  "Insert row above, then two words: as after waiting",
  "Insert row above, then Home in a word: as after waiting",
  "Insert row above, then four words, each with other keys: as after waiting",
  "Insert row above, then a word, then Undo in the toolbar: as after waiting",
  "Insert row above, then a word, the command again and a word: as after waiting",
  "Insert row above, then a paste, then a word over it: as after waiting",
  "Insert table rows above, then two words: as after waiting",
  "Insert table rows above, then a word, then Sort in the toolbar: as after waiting",
  "Insert table rows above, then a paste, then a word over it: as after waiting",
  "Delete row, then two words: as after waiting",
  "Sort Z to A in the toolbar, then two words: as after waiting",
  "Subtotals…, then two words: as after waiting",
  "Fold in the command palette, then two words: as after waiting",
  "a filter by value, then two words: as after waiting",
  "Undo of an insert, then two words: as after waiting",
  "a table's sort in the toolbar, then two words: as after waiting",
  "a filter at the column's name, then two words: as after waiting",
  "a table's sort in the toolbar, then a word and Shift+Enter: as after waiting",
  "Insert row above, then a press on another cell and a word: in the record that was seen",
  "Undo of an insert, then a double press on another cell and a word: in the record that was seen",
  "Insert row above, then a press on another cell and Delete row in the menu of the cell: as after waiting, or nothing and a message",
  "Insert row above, then a press on another cell and Mod+D: as after waiting, or nothing and a message",
  "Insert row above, then a press on another cell and Delete: as after waiting, or nothing and a message",
  "Sort Z to A in the toolbar, then a press on another cell and a word in the bar: as after waiting, or nothing and a message",
  "Sort Z to A in the toolbar, then a press on another cell and a drag over two cells, then Delete: as after waiting, or nothing and a message",
  "Insert table rows above, then a press on another cell and Clear contents in the menu bar: as after waiting, or nothing and a message",
  "a table's sort in the toolbar, then a press on another cell and Delete row in the menu of the cell: as after waiting, or nothing and a message",
  "a table's sort in the toolbar, then a press on another cell and a paste: as after waiting, or nothing and a message",
  "Redo of a value in a table, then a press on another cell and a double press and +x: as after waiting, or nothing and a message",
  "Sort Z to A in the toolbar and a press on a row that moves, then a word after a moment: for the cell that was pressed, which is selected",
  "Sort Z to A in the toolbar and a press on a row that moves, then Mod+C and Mod+V in D9 after a moment: for the cell that was pressed, which is selected",
  "Insert row above and a press on a row that moves, then Delete after a moment: for the cell that was pressed, which is selected",
  "a table's sort in the toolbar and a press on a row that moves, then a word after a moment: for the cell that was pressed, which is selected",
  "Insert row above and a double press on a row that moves, then a word as soon as it is selected: nothing is changed, and it is said",
  "a table's sort in the toolbar and a press on a row that moves, then Delete as soon as it is selected: nothing is changed, and it is said",
  "a press 60 ms after an insert in a table of 1,000 rows selects the cell that is there then",
  "a press 60 ms after a sort in a table of 1,000 rows selects the cell that is there then",
  "Insert row above, then a press on the row above, which did not move, and a key: as after waiting",
  "Insert row above, then a press on the letter of a column, which did not move, and a key: as after waiting",
  "“total 1234” with a key that cannot wait, after an insert in a sheet: nothing of it is entered, and all of it is named",
  "Insert table rows above, then a value that its column refuses, then two more: nothing behind it is written",
  "Insert row above, and somebody else fills the cell before the answer is here: the word is not entered over it, and named",
  "somebody else inserts a row above of a sheet before ours arrives: the words that wait are entered nowhere, and named",
  "somebody else deletes the row above of a table before our answer is here: the words that wait are entered nowhere, and named",
  "after x5 is filtered out with B3 selected, the words go to rows that are shown",
  "after a sort in the filter with one cell selected, it is still the one that is selected",
  "that keys wait is shown with their text and told once, and a right click on a row that moved opens no menu",
  "a right click while a filter is being made opens the menu of a column that stays, and none for another record",
  "a dialog that moves cells is gone at once, and says why when it was refused",
  "Insert row above and a press on a row that moves, then “aa”, a pause, “bb”, “cc”: all of it is given up and named, until the person goes on",
  "a table's sort in the toolbar and a press on a row that moves, then “hello”, a pause, “ world”: all of it is given up and named, until the person goes on",
  "twelve entries behind a press on a row that moves: the first message comes with the first key",
  "a row is put in, pressed and filled in at once: it is entered",
  "Escape behind a press on a row that moves ends it, and says nothing when nothing was typed",
]);
const left = new Set(PART);
function check(title: string, body: (o: { context: BrowserContext }) => Promise<void>): void {
  left.delete(title);
  if (ALL || PART.has(title)) test(title, async ({ context }) => body({ context }));
}
/** The cells of the sheet and the selection. */
type State = { cells: (string | null)[][]; at: string };
type Late = { ms: number; out: boolean };
type Look = { page: Page; ws: WsClient; line: { ms: number; out: number; at: number; before?: (op: string) => Promise<void>; after?: (op: string) => Promise<void> }; state: (all?: boolean) => Promise<State>; said: () => Promise<string>; close: () => Promise<void> };

async function look(context: BrowserContext, table: boolean): Promise<Look> {
  const wb = await server.createWorkbook("Waiting"), ws = await server.connect(wb), page = await context.newPage(), line: Look["line"] = { ms: 0, out: 0, at: 0 };
  await ws.call("sheet_create", { name: "Calc" });
  if (table) await ws.call("create_table_from_query", { name: "towns", sql: "SELECT * FROM (VALUES (1, 'oslo', 'p'), (2, 'rome', 'q'), (3, 'bern', 'r'), (4, 'kiev', 's'), (5, 'lima', 't')) t(id, city, note) ORDER BY id" });
  else for (const [r, row] of [["name", "n", "k"], ["d", "x3", "k1"], ["a", "x5", "k2"], ["e", "x1", "k3"], ["b", "x4", "k4"], ["c", "x2", "k5"]].entries())
    await ws.call("sheet_set", { sheet: 0, inputs: row.map((value, column) => ({ row: r, column, value })) });
  await page.addInitScript(() => {
    try { localStorage.setItem("alephgrid-welcome-done", "1"); } catch { /* */ }
    const said: string[] = [];
    (window as unknown as { said: string[] }).said = said;
    new MutationObserver(() => {
      for (const e of document.querySelectorAll(".toast-text, .entry-refused, .grid-note")) { const t = e.textContent ?? ""; if (t && said.at(-1) !== t) said.push(t); }
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await page.routeWebSocket(/\/ws\//, (client) => {
    const srv = client.connectToServer();
    let last = Promise.resolve(), gone = Promise.resolve();
    client.onMessage((m) => {
      const wait = line.out ? new Promise((r) => setTimeout(r, line.out)) : null;
      line.at = Date.now();
      const { op } = JSON.parse(String(m));
      gone = gone.then(async () => { await wait; await line.before?.(op); srv.send(m); await line.after?.(op); });
    });
    srv.onMessage((m) => { const wait = line.ms ? new Promise((r) => setTimeout(r, line.ms)) : null; last = last.then(async () => { await wait; line.at = Date.now(); client.send(m); }); });
  });
  if (CHROMIUM) await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: server.url });
  await page.goto(`${server.url}/w/${wb}`);
  await expect(page.locator(".cell-ref")).toHaveText("A1");
  if (table) await page.getByRole("tab", { name: "towns", exact: true }).click();
  await goToCell(page, "B3");
  await expect(page.locator(".formula-input")).toHaveValue(table ? "rome" : "x5");
  await expect(page.locator(".grid-host[role=grid], [role=grid]").first()).toBeFocused();
  /** `all`: also the records that a filter hides. */
  const cells = async (all: boolean) => {
    if (table) {
      const { tables } = (await ws.call("sheets")).find((s) => s.name === "towns")!, { view } = tables![0];
      const own = await ws.call("open_view", { spec: { table: "towns", sort: view.sort, filters: all ? [] : view.filters } });
      const { rows } = await ws.call("fetch", { view_id: own.view_id, row_start: 0, row_count: 12, column_start: 0, column_count: 3 });
      return rows.map((r) => [...r] as (string | null)[]);
    }
    const { rows, styles } = await ws.call("sheet_fetch", { sheet: 0, row_start: 0, row_count: 16, column_count: 7 });
    // The formats that are set come after the rows.
    return [...Array.from({ length: 16 }, (_, r) => Array.from({ length: 7 }, (_, c) => rows[r]?.[c]?.[0] ?? null)), ...(styles ?? []).map((x) => [JSON.stringify(x)])];
  };
  return { page, ws, line, state: async (all = false) => ({ cells: await cells(all), at: (await page.locator(".cell-ref").textContent()) ?? "" }),
    said: () => page.evaluate(() => (window as unknown as { said: string[] }).said.join("\n")), close: async () => {
      await page.close();
      ws.close();
      // There are hundreds of them in the whole matrix.
      await server.api(`/api/workbooks/${wb}`, { method: "DELETE" });
      await server.api(`/api/trash/${wb}`, { method: "DELETE" });
    } };
}

const tool = (page: Page, name: string) => page.getByRole("toolbar", { name: "Workbook tools" }).getByRole("button", { name, exact: true });
const pick = async (page: Page, name: RegExp) => (await menuItem(page, name)).first().press("Enter");
const word = async (page: Page, text: string) => { await page.keyboard.type(text); await page.keyboard.press("Enter"); };
const press = async (page: Page, ...keys: string[]) => { for (const k of keys) await page.keyboard.press(k); };
const palette = async (page: Page, name: string) => { await press(page, "ControlOrMeta+Shift+k"); await page.getByRole("dialog", { name: "Commands" }).getByRole("combobox").fill(name); await press(page, "Enter"); };
/** Text from another app, pasted into the cells. */
const paste = (page: Page, text: string) => page.evaluate((text) => {
  const event = new Event("paste", { bubbles: true, cancelable: true }), clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", text);
  Object.defineProperty(event, "clipboardData", { value: clipboardData });
  document.querySelector(".grid-host")!.dispatchEvent(event);
}, text);
/** A dialog's button, pressed. It opens before anything is late. */
const confirm = (page: Page, dialog: string, name: string) => page.getByRole("dialog", { name: dialog, exact: true }).getByRole("button", { name, exact: true });
const box = async (page: Page, r: number, c: number): Promise<[number, number]> => {
  const b = (await page.locator(".grid-host").first().boundingBox())!;
  return [b.x + 90 + c * 104, b.y + 36 + r * 24];
};

/** `ready` is done while everything is quick; `go` is the command. `once`: a second time needs no `ready`. */
type Command = { table?: boolean; once?: boolean; ready?: (l: Look) => Promise<void>; go: (page: Page, l: Look) => Promise<void> };
const uncheck = async (page: Page, name: string) => { await page.getByRole("checkbox", { name: new RegExp(`^${name}\\b`) }).uncheck(); };
const settled = (page: Page) => page.waitForTimeout(700);
const COMMANDS: Record<string, Command> = {
  "Insert row above": { go: (page) => menuCommand(page, "Insert", /[Rr]ow.* above/) },
  "Insert column left": { go: (page) => menuCommand(page, "Insert", /[Cc]olumn.* left/) },
  "Delete row": { ready: async ({ page }) => { await press(page, "Shift+F10"); await menuItem(page, /^Delete row/); }, go: (page) => pick(page, /^Delete row/) },
  "Sort Z to A in the toolbar": { ready: async ({ page }) => { await tool(page, "Sort").click(); await menuItem(page, /Z to A|Z → A/); }, go: (page) => pick(page, /Z to A|Z → A/) },
  "Sort…": { ready: async ({ page }) => { await menuCommand(page, "Data", "Sort…"); await expect(confirm(page, "Sort", "Sort")).toBeVisible(); }, go: (page) => confirm(page, "Sort", "Sort").click() },
  "Insert cells…": { ready: async ({ page }) => { await menuCommand(page, "Edit", "Insert cells…"); await expect(confirm(page, "Insert cells", "Insert")).toBeVisible(); }, go: (page) => press(page, "Enter") },
  "Delete cells…": { ready: async ({ page }) => { await menuCommand(page, "Edit", "Delete cells…"); await expect(confirm(page, "Delete cells", "Delete")).toBeVisible(); }, go: (page) => confirm(page, "Delete cells", "Delete").click() },
  "Subtotals…": { ready: async ({ page }) => { await menuCommand(page, "Data", "Subtotals…"); await expect(confirm(page, "Subtotals", "Add subtotals")).toBeVisible(); }, go: (page) => confirm(page, "Subtotals", "Add subtotals").click() },
  "Hide row": { go: (page) => palette(page, "Hide rows") },
  "Group rows": { go: (page) => palette(page, "Group rows or columns") },
  "Fold in the command palette": {
    once: true,
    ready: async ({ page, ws }) => { await ws.call("sheet_group", { sheet: 0, axis: "rows", start: 1, count: 2, on: true }); await expect(page.locator(".outline-fold")).toHaveCount(1); await settled(page); },
    go: (page) => palette(page, "Fold group"),
  },
  "a filter by value": {
    ready: async ({ page }) => { await press(page, "ControlOrMeta+Shift+l"); await uncheck(page, "x3"); },
    go: (page) => page.getByRole("button", { name: "Apply", exact: true }).click(),
  },
  "a sort in the filter": { ready: async ({ page }) => { await press(page, "ControlOrMeta+Shift+l"); await expect(page.getByRole("button", { name: "Apply", exact: true })).toBeVisible(); await settled(page); }, go: (page) => page.getByRole("button", { name: /Z to A|Z → A|Largest/ }).first().click() },
  "Undo of an insert": { ready: async ({ page }) => { await menuCommand(page, "Insert", /[Rr]ow.* above/); await settled(page); }, go: (page) => tool(page, "Undo").click() },
  "Insert table rows above": { table: true, go: (page) => menuCommand(page, "Edit", "Insert table rows above") },
  "Delete table rows": { table: true, go: (page) => menuCommand(page, "Edit", "Delete table rows") },
  "a sort at the column's name": { table: true, ready: async ({ page }) => { await goToCell(page, "B1"); await press(page, "Shift+F10"); await menuItem(page, /Z to A|Z → A/); }, go: (page) => pick(page, /Z to A|Z → A/) },
  "a table's sort in the toolbar": { table: true, ready: async ({ page }) => { await tool(page, "Sort").click(); await menuItem(page, /^city: .*Z.*A/); }, go: (page) => pick(page, /^city: .*Z.*A/) },
  "a filter at the column's name": {
    table: true,
    ready: async ({ page }) => { await goToCell(page, "B1"); await press(page, "Alt+ArrowDown"); await uncheck(page, "oslo"); },
    go: (page) => page.getByRole("button", { name: "Apply", exact: true }).click(),
  },
};

/** What the person does next, and the words of it. `again`: the command once more. */
type Next = { words: string[]; go: (page: Page, again: () => Promise<void>) => Promise<void> };
const NEXT: Record<string, Next> = {
  "two words": { words: ["aaa", "bbb"], go: async (page) => { await word(page, "aaa"); await word(page, "bbb"); } },
  "ArrowLeft in a word": { words: ["abXc"], go: async (page) => { await page.keyboard.type("abc"); await press(page, "ArrowLeft"); await word(page, "X"); } },
  "Home in a word": { words: ["Xabc"], go: async (page) => { await page.keyboard.type("abc"); await press(page, "Home"); await word(page, "X"); } },
  "Alt+Backspace": { words: ["one X"], go: async (page) => { await page.keyboard.type("one two"); await press(page, process.platform === "darwin" ? "Alt+Backspace" : "Control+Backspace"); await word(page, "X"); } },
  "Mod+A in a word": { words: ["X"], go: async (page) => { await page.keyboard.type("abc"); await press(page, "ControlOrMeta+a"); await word(page, "X"); } },
  "Mod+Z in a word": { words: ["abcX"], go: async (page) => { await page.keyboard.type("abc"); await press(page, "ControlOrMeta+z"); await word(page, "X"); } },
  "Shift and arrows, Delete and End": { words: ["aYcZ"], go: async (page) => { await page.keyboard.type("abbc"); await press(page, "ArrowLeft", "Shift+ArrowLeft", "Shift+ArrowLeft"); await page.keyboard.type("Yq"); await press(page, "ArrowLeft", "Delete", "End"); await word(page, "Z"); } },
  "four words, each with other keys": {
    words: ["abXc", "one X", "X", "aYcZ"],
    go: async (page, again) => { for (const k of ["ArrowLeft in a word", "Alt+Backspace", "Mod+A in a word", "Shift and arrows, Delete and End"]) await NEXT[k].go(page, again); },
  },
  "a word, then Undo in the toolbar": { words: ["aaa"], go: async (page) => { await word(page, "aaa"); await tool(page, "Undo").click(); } },
  "a word, then Sort in the toolbar": { words: ["aaa"], go: async (page) => { await word(page, "aaa"); await tool(page, "Sort").click(); await pick(page, /^(city: )?.*A (to|→) Z/); } },
  "a word, the command again and a word": { words: ["aaa", "bbb"], go: async (page, again) => { await word(page, "aaa"); await again(); await word(page, "bbb"); } },
  "four words at 120 ms a key": { words: ["w1", "w2", "w3", "w4"], go: async (page) => { for (const w of ["w1", "w2", "w3", "w4"]) { await page.keyboard.type(w, { delay: 120 }); await page.keyboard.press("Enter"); await page.waitForTimeout(120); } } },
  "a paste, then a word over it": { words: ["ab"], go: async (page) => { await paste(page, "pasted"); await word(page, "ab"); } },
  "a paste of two cells, then a word over the first": { words: ["ab"], go: async (page) => { await paste(page, "p1\np2"); await word(page, "ab"); } },
  "a word, then a paste": { words: ["ab", "pasted"], go: async (page) => { await word(page, "ab"); await paste(page, "pasted"); } },
  "a word and Shift+Enter": { words: ["ab"], go: async (page) => { await page.keyboard.type("ab"); await press(page, "Shift+Enter"); } },
  "words and Tabs": { words: ["a1", "b1", "c1", "d1"], go: async (page) => { await page.keyboard.type("a1"); await press(page, "Tab"); await page.keyboard.type("b1"); await press(page, "Tab"); await word(page, "c1"); await word(page, "d1"); } },
  "an arrow, then a word": { words: ["aaa"], go: async (page) => { await press(page, "ArrowDown", "ArrowRight"); await word(page, "aaa"); } },
};

const same = (a: State, b: State) => JSON.stringify(a) === JSON.stringify(b);
const lateness = (l: Look, late: Late) => { l.line[late.out ? "out" : "ms"] = late.ms; };

/** Whether `got` is what waiting gave, or each word that is missing was named and nothing else is other. */
function verdict(got: State, waited: State, base: State, words: string[], said: string): string | null {
  if (same(got, waited)) return null;
  const has = (s: State, w: string) => s.cells.some((r) => r.includes(w)), lost = words.filter((w) => has(waited, w) && !has(got, w));
  const unnamed = lost.filter((w) => !said.split("\n").some((m) => /not (entered|saved)/.test(m) && m.includes(w)));
  if (unnamed.length) return `lost without a word: ${unnamed.join(", ")}`;
  if (!lost.length && !/not (entered|carried out|saved)/.test(said)) return "other cells or another selection, and no message";
  const rows = Math.max(got.cells.length, waited.cells.length, base.cells.length);
  for (let r = 0; r < rows; r++) for (let c = 0; c < 7; c++) {
    const g = got.cells[r]?.[c] ?? null, w = waited.cells[r]?.[c] ?? null, b = base.cells[r]?.[c] ?? null;
    if (g !== w && g !== b) return `cell ${r + 1},${c + 1} holds ${g}`;
  }
  return null;
}

/** The state once the page and the server have nothing more to tell each other. */
async function atRest(l: Look): Promise<State> {
  const end = Date.now() + 15_000;
  await l.page.waitForTimeout(300);
  while (Date.now() < end && (Date.now() - l.line.at < 900 + l.line.ms + l.line.out || await l.page.getByText("Saving…", { exact: true }).first().isVisible())) await l.page.waitForTimeout(50);
  return l.state();
}

/** Nothing came or went for a while: the command is done. */
async function done(l: Look): Promise<void> {
  const end = Date.now() + 15_000;
  await l.page.waitForTimeout(300);
  while (Date.now() < end && Date.now() - l.line.at < 800) await l.page.waitForTimeout(50);
}

async function run(l: Look, command: Command, next: Next, late: Late | null): Promise<{ base: State; end: State }> {
  const again = async () => { if (!command.once) await command.ready?.(l); await command.go(l.page, l); };
  await command.ready?.(l);
  if (late) lateness(l, late);
  await command.go(l.page, l);
  if (!late) await done(l);
  const base = await l.state();
  await next.go(l.page, async () => { await again(); if (!late) await done(l); });
  return { base, end: await (late ? l.state() : atRest(l)) };
}

async function compare(context: BrowserContext, command: Command, next: Next, lates: Late[]): Promise<void> {
  const waited = await look(context, !!command.table);
  const first = run(waited, command, next, null);
  const looks: Look[] = [];
  for (const _ of lates) looks.push(await look(context, !!command.table));
  const { base, end } = await first;
  for (const [i, late] of lates.entries()) {
    const l = looks[i], how = `${late.ms} ms ${late.out ? "to" : "from"} the server`;
    await l.page.bringToFront();
    await run(l, command, next, late);
    const got = await atRest(l);
    const said = await l.said();
    expect(verdict(got, end, base, next.words, said), `${how}\nsaid: ${said}\ngot: ${JSON.stringify(got)}\nwaited: ${JSON.stringify(end)}`).toBeNull();
    if (process.env.LOGS && !same(got, end)) console.log(`given up, ${how}: ${said.split("\n").at(-1)}`);
    await l.close();
  }
  await waited.close();
}

const LATES: Late[] = ALL ? [{ ms: 0, out: false }, { ms: 150, out: false }, { ms: 150, out: true }, { ms: 600, out: false }, { ms: 600, out: true }] : [{ ms: 150, out: false }, { ms: 400, out: true }];

for (const [what, command] of Object.entries(COMMANDS)) for (const [then, next] of Object.entries(NEXT)) {
  // The value that is filtered out is not in the list a second time.
  if (/^a filter/.test(what) && /again/.test(then)) continue;
  check(`${what}, then ${then}: as after waiting`, async ({ context }) => { await compare(context, command, next, ALL || (what === "Insert row above" && then === "two words") ? LATES : LATES.slice(0, 1)); });
}

/** The value that a press at row `r` of column B shows, and the word typed after it. */
for (const [what, command] of Object.entries(COMMANDS)) for (const clicks of [1, 2]) {
  check(`${what}, then ${clicks === 1 ? "a press" : "a double press"} on another cell and a word: in the record that was seen`, async ({ context }) => {
    for (const [late, gap] of [[{ ms: 150, out: false }, 0], ...(ALL ? [[{ ms: 400, out: true }, 50]] as [Late, number][] : []), ...(ALL ? [[{ ms: 0, out: false }, 0]] as [Late, number][] : []), ...(ALL ? [[{ ms: 400, out: false }, 300]] as [Late, number][] : [])] as [Late, number][]) {
      const l = await look(context, !!command.table), { page } = l;
      await page.bringToFront();
      await command.ready?.(l);
      const shown = String((await l.state()).cells[command.table ? 3 : 4][1]);
      lateness(l, late);
      await command.go(page, l);
      await page.waitForTimeout(gap);
      const [x, y] = await box(page, 4, 1);
      if (clicks === 1) await page.mouse.click(x, y); else await page.mouse.dblclick(x, y);
      // What the page shows there at the press: a press that waits is on what was there before the command.
      const seen = (await page.locator(".cell-ref").textContent()) !== "B5" ? shown : await page.evaluate(() => document.querySelector<HTMLInputElement>(".grid-editor:not([style*='none'])")?.value || document.querySelector<HTMLInputElement>(".formula-input")!.value);
      await word(page, "zz");
      l.line.ms = l.line.out = 0;
      await atRest(l);
      await expect.poll(async () => (await l.state(true)).cells.flat().some((v) => String(v).endsWith("zz")) || /zz/.test(await l.said()), { timeout: 5000 }).toBe(true).catch(() => { /* said below */ });
      const end = await l.state(true), said = await l.said(), all = ["x1", "x2", "x3", "x4", "x5", "oslo", "rome", "bern", "kiev", "lima"].filter((v) => seen.includes(v));
      const missing = (command.table ? ["oslo", "rome", "bern", "kiev", "lima"] : ["x1", "x2", "x3", "x4", "x5"]).filter((v) => !end.cells.flat().includes(v));
      const why = `${late.ms} ms, seen: ${seen}\nsaid: ${said}\n${JSON.stringify(end)}`;
      const gone = /Delete/.test(what) ? 1 : 0;
      // A double press opens the cell with what it holds.
      const written = end.cells.flat().filter((v) => String(v).endsWith("zz"));
      if (written.length) {
        expect(written, why).toEqual([clicks === 1 ? "zz" : `${all[0]}zz`]);
        expect(missing.filter((v) => !all.includes(v)).length, why).toBeLessThanOrEqual(gone);
        if (!gone) expect(missing, why).toEqual(all);
      } else {
        expect(said, why).toMatch(/zz/);
        expect(missing.length, why).toBeLessThanOrEqual(gone);
      }
      await l.close();
    }
  });
}

const value = (undone: boolean, table: boolean): Command => ({
  table,
  ready: async (l) => {
    await goToCell(l.page, "B3");
    await word(l.page, table ? "roma" : "y5");
    await goToCell(l.page, "B3");
    await atRest(l);
    if (undone) { await press(l.page, "ControlOrMeta+z"); await atRest(l); }
  },
  go: (page) => press(page, undone ? "ControlOrMeta+Shift+z" : "ControlOrMeta+z"),
});
/** Commands that leave another record at the place that is pressed, or the same one. */
const MOVES: Record<string, Command> = {
  ...Object.fromEntries(["Sort Z to A in the toolbar", "Insert row above", "Insert table rows above", "a table's sort in the toolbar"].map((k) => [k, COMMANDS[k]])),
  "Undo of a value": value(false, false), "Redo of a value": value(true, false), "Undo of a value in a table": value(false, true), "Redo of a value in a table": value(true, true),
};
/** An item of the menu that a press opens, unless the press was given up. */
const inMenu = async (page: Page, item: RegExp) => {
  const menu = page.locator(".menu"), given = page.locator(".toast, .entry-refused", { hasText: /Try again|not (entered|carried out|saved)/i });
  await expect(menu.or(given).first()).toBeVisible();
  if (await menu.count()) await pick(page, item);
};
/** The fill handle of the cell that is selected, where the pointer turns into a cross. */
const handle = async (page: Page): Promise<[number, number]> => {
  const [x, y] = await box(page, 2, 1);
  for (let dx = 0; dx < 120; dx += 4) {
    await page.mouse.move(x + dx, y + 11);
    if (await page.locator(".grid-scroller").first().evaluate((e) => (e as HTMLElement).style.cursor) === "crosshair") return [x + dx, y + 11];
  }
  throw new Error("no fill handle");
};
/** What the person does right after a press on a cell of column B that has another record then. */
const ACTS: Record<string, (page: Page, at: [number, number]) => Promise<void>> = {
  "a paste": async (page, at) => { await page.mouse.click(...at); await paste(page, "PP"); },
  "Mod+D": async (page, at) => { await page.mouse.click(...at); await press(page, "ControlOrMeta+d"); },
  "Mod+X, two down and Mod+V": async (page, at) => { await page.mouse.click(...at); await press(page, "ControlOrMeta+x", "ArrowDown", "ArrowDown", "ControlOrMeta+v"); },
  "Delete row in the menu of the cell": async (page, at) => { await page.mouse.click(...at); await page.mouse.click(...at, { button: "right" }); await inMenu(page, /^Delete (table )?row/); },
  "a word in the bar": async (page, at) => { await page.mouse.click(...at); await page.locator(".formula-input").click(); await word(page, "+z"); },
  "Delete": async (page, at) => { await page.mouse.click(...at); await press(page, "Delete"); },
  "Clear contents in the menu bar": async (page, at) => { await page.mouse.click(...at); await page.getByRole("navigation", { name: "Workbook menus" }).getByRole("button", { name: "Edit", exact: true }).click(); await inMenu(page, /^Clear contents/); },
  "a drag over two cells, then Delete": async (page, [x, y]) => { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + 12); await page.mouse.move(x, y + 24); await page.mouse.up(); await press(page, "Delete"); },
  "a drag of the fill handle": async (page, [x, y]) => { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + 20); await page.mouse.move(x, y + 36); await page.mouse.up(); },
  "the name box": async (page, at) => { await page.mouse.click(...at); await page.locator(".cell-ref").click(); await page.keyboard.type("D9"); await press(page, "Enter"); },
  "Bold in the toolbar": async (page, at) => { await page.mouse.click(...at); await tool(page, "Bold").click(); },
  "a double press and +x": async (page, at) => { await page.mouse.dblclick(...at); await word(page, "+x"); },
  "a word": async (page, at) => { await page.mouse.click(...at); await word(page, "zz"); },
};
const typedBy: Record<string, string> = { "a paste": "PP", "a word in the bar": "+z", "a double press and +x": "+x", "a word": "zz" };

// The person presses another cell before the rows are there. If it still shows the same then, all goes on as
// after waiting; if not, nothing at all is changed, and it is said what was given up.
for (const [what, command] of Object.entries(MOVES)) for (const [then, act] of Object.entries(ACTS))
  check(`${what}, then a press on another cell and ${then}: as after waiting, or nothing and a message`, async ({ context }) => {
    const waited = await look(context, !!command.table), at = then === "a drag of the fill handle" ? await handle(waited.page) : await box(waited.page, what.startsWith("a table's sort") ? 3 : 4, 1);
    await command.ready?.(waited);
    await command.go(waited.page, waited);
    await done(waited);
    const base = (await atRest(waited)).cells;
    await waited.page.bringToFront();
    await act(waited.page, at);
    const end = (await atRest(waited)).cells;
    await waited.close();
    for (const ms of ALL ? [0, 300, 700] : [300]) {
      const l = await look(context, !!command.table), { page } = l;
      await page.bringToFront();
      await command.ready?.(l);
      lateness(l, { ms, out: false });
      await command.go(page, l);
      await act(page, at);
      const got = (await atRest(l)).cells, said = await l.said(), how = `${ms} ms\nsaid: ${said}\ngot: ${JSON.stringify(got)}\nwaited: ${JSON.stringify(end)}`;
      // With an answer that is late, another record is there when the press is done: it is for none.
      if (JSON.stringify(got) !== JSON.stringify(end) || (ms && !/of a value/.test(what))) {
        expect(got, how).toEqual(base);
        expect(said, how).toMatch(/not (entered|carried out|saved)|Try again/i);
        if (typedBy[then]) expect(said, how).toContain(typedBy[then]);
      }
      // The command that moved nothing left the cell where it was.
      if (/of a value/.test(what)) expect(got, how).toEqual(end);
      await l.close();
    }
  });

const ref = (page: Page) => page.locator(".cell-ref");
const MOVERS = Object.fromEntries(Object.entries(MOVES).filter(([k]) => !/of a value/.test(k)));
const rowOf = (what: string) => (what.startsWith("a table's sort") ? 3 : 4);
/** Done once the person had time to look: it is for the cell that they pressed, which is selected. */
const LATER: Record<string, (page: Page, l: Look) => Promise<void>> = {
  "a word": async (page) => { await word(page, "zz"); },
  "Delete": async (page) => { await press(page, "Delete"); },
  "a paste": async (page) => { await paste(page, "PP"); },
  "Mod+C and Mod+V in D9": async (page) => { await press(page, "ControlOrMeta+c"); await goToCell(page, "D9"); await press(page, "ControlOrMeta+v"); },
};
for (const [what, command] of Object.entries(MOVERS)) for (const [then, act] of Object.entries(LATER)) {
  if (command.table && /Mod/.test(then)) continue;
  check(`${what} and a press on a row that moves, then ${then} after a moment: for the cell that was pressed, which is selected`, async ({ context }) => {
    // Only Chromium lets a test read what was copied.
    if (/Mod/.test(then) && !CHROMIUM) return;
    const r = rowOf(what), at = `B${r + 1}`, waited = await look(context, !!command.table), [x, y] = await box(waited.page, r, 1);
    await command.ready?.(waited);
    await command.go(waited.page, waited);
    await done(waited);
    await atRest(waited);
    await waited.page.bringToFront();
    await waited.page.mouse.click(x, y);
    await act(waited.page, waited);
    const end = (await atRest(waited)).cells;
    await waited.close();
    for (const [ms, clicks] of ALL ? [[0, 1], [200, 1], [500, 1], [200, 2]] : [[200, 1]]) {
      const l = await look(context, !!command.table), { page } = l;
      await page.bringToFront();
      await command.ready?.(l);
      lateness(l, { ms, out: false });
      await command.go(page, l);
      await page.waitForTimeout(60);
      if (clicks === 1) await page.mouse.click(x, y); else await page.mouse.click(x, y, { button: "right" });
      await expect(ref(page)).toHaveText(at);
      l.line.ms = 0;
      await page.waitForTimeout(1500);
      if (await page.locator(".menu").count()) await press(page, "Escape");
      await expect(ref(page)).toHaveText(at);
      await act(page, l);
      const got = (await atRest(l)).cells;
      expect(got, `${ms} ms\nsaid: ${await l.said()}\ngot: ${JSON.stringify(got)}\nwaited: ${JSON.stringify(end)}`).toEqual(end);
      await l.close();
    }
  });
}

// In the first moment after the rows are drawn the person has not seen them yet.
for (const [what, command] of Object.entries(MOVERS)) for (const clicks of [1, 2]) for (const [then, act] of Object.entries({ "a word": LATER["a word"], "Delete": LATER["Delete"] }))
  check(`${what} and a ${clicks === 2 ? "double " : ""}press on a row that moves, then ${then} as soon as it is selected: nothing is changed, and it is said`, async ({ context }) => {
    for (const ms of ALL ? [100, 400] : [300]) {
      const l = await look(context, !!command.table), { page } = l, r = rowOf(what);
      await page.bringToFront();
      await command.ready?.(l);
      const before = [...(await l.state()).cells].map((x) => JSON.stringify(x)).filter((x) => /[a-z0-9]/i.test(x.replaceAll("null", ""))).sort();
      lateness(l, { ms, out: false });
      await command.go(page, l);
      const [x, y] = await box(page, r, 1);
      if (clicks === 1) await page.mouse.click(x, y); else await page.mouse.dblclick(x, y);
      await expect(ref(page)).toHaveText(`B${r + 1}`);
      if (clicks === 2) await expect(page.locator(".grid-editor").first()).toBeVisible();
      await act(page, l);
      await expect.poll(() => l.said()).toMatch(/moved before the click/);
      if (clicks === 2) await press(page, "Escape");
      const { cells } = await atRest(l), said = await l.said();
      expect(cells.map((x) => JSON.stringify(x)).filter((x) => /[a-z0-9]/i.test(x.replaceAll("null", ""))).sort(), said).toEqual(before);
      await expect(ref(page)).toHaveText(`B${r + 1}`);
      const note = page.locator(".entry-refused");
      if (then === "a word") { await expect(note).toContainText("“zz”"); await expect(note.getByRole("button", { name: "Correct" })).toBeVisible(); } else expect(said).toMatch(/not carried out/);
      await l.close();
    }
  });

for (const [what, op] of [["an insert", "Insert table rows above"], ["a sort", "a table's sort in the toolbar"], ["an Undo of an insert", ""]] as const)
  check(`a press 60 ms after ${what} in a table of 1,000 rows selects the cell that is there then`, async ({ context }) => {
    for (const way of ALL ? ["press", "press", "press", "double", "drag", "shift"] : ["press"]) {
      const l = await look(context, false), { page, ws } = l;
      await ws.call("create_table_from_query", { name: "big", sql: "SELECT i AS id, 'c' || (i * 7919 % 1000) AS city, 'n' || i AS note FROM range(1000) r(i) ORDER BY i" });
      await page.bringToFront();
      await page.getByRole("tab", { name: "big", exact: true }).click();
      await goToCell(page, "B3");
      await expect(page.locator(".formula-input")).toHaveValue(/^c/);
      if (op.includes("sort")) await COMMANDS[op].ready!(l);
      if (!op) { await COMMANDS["Insert table rows above"].go(page, l); await atRest(l); await press(page, "ControlOrMeta+z"); } else await COMMANDS[op].go(page, l);
      await page.waitForTimeout(60);
      const [x, y] = await box(page, 7, 1);
      if (way === "drag") { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + 24, { steps: 3 }); await page.mouse.up(); }
      else if (way === "double") await page.mouse.dblclick(x, y);
      else if (way === "shift") { await page.keyboard.down("Shift"); await page.mouse.click(x, y); await page.keyboard.up("Shift"); }
      else await page.mouse.click(x, y);
      // A sort by itself puts the selection on the first record.
      await expect(ref(page), way).toHaveText(way === "shift" ? /^B[234]:B8$/ : way === "drag" ? /^B8(:B9)?$/ : "B8");
      if (way === "double") await expect(page.locator(".grid-editor").first()).toBeVisible();
      await l.close();
    }
  });

// What did not move is what the person saw: all goes on as after waiting.
for (const [where, r, c, act] of [["the row above", 0, 1, LATER["a word"]], ["an empty cell far below", 9, 4, LATER["a word"]], ["the letter of a column", -1, 1, LATER["Delete"]]] as const)
  check(`Insert row above, then a press on ${where}, which did not move, and a key: as after waiting`, async ({ context }) => {
    const ends: State["cells"][] = [];
    for (const ms of ALL ? [null, 0, 100, 400] : [null, 300]) {
      const l = await look(context, false), { page } = l;
      await page.bringToFront();
      lateness(l, { ms: ms ?? 0, out: false });
      await COMMANDS["Insert row above"].go(page, l);
      if (ms === null) { await done(l); await atRest(l); }
      await page.mouse.click(...await box(page, r, c));
      await act(page, l);
      ends.push((await atRest(l)).cells);
      expect(ends.at(-1), `${ms} ms: ${await l.said()}`).toEqual(ends[0]);
      expect(await l.said()).toBe("");
      await l.close();
    }
  });

check("Insert row above, then Replace in the find bar at once: as after waiting", async ({ context }) => {
  const ends: State["cells"][] = [];
  for (const ms of [null, 400]) {
    const l = await look(context, false), { page } = l;
    await page.bringToFront();
    await press(page, "ControlOrMeta+Shift+h");
    const bar = page.locator(".find-bar");
    await bar.getByRole("textbox", { name: "Replace with" }).fill("y");
    await bar.getByRole("searchbox", { name: "Find" }).fill("x");
    await expect(bar.getByRole("status")).toHaveText("5 matches");
    await goToCell(page, "B3");
    lateness(l, { ms: ms ?? 0, out: false });
    await COMMANDS["Insert row above"].go(page, l);
    if (ms === null) { await done(l); await atRest(l); }
    await bar.getByRole("button", { name: "Replace", exact: true }).click();
    ends.push((await atRest(l)).cells);
    expect(ends.at(-1), `${ms} ms`).toEqual(ends[0]);
    await l.close();
  }
});

// An entry that is given up is given up whole, also what is typed of it after the rows are there.
for (const table of [false, true]) for (const [text, keys] of [["total 1234", ["total 12", "ControlOrMeta+z", "34"]], ["tehthe cat", ["teh", "ControlOrMeta+z", "the cat"]], ["it's-okso far", ["it's-ok", process.platform === "darwin" ? "Alt+Backspace" : "Control+Backspace", "so far"]]] as [string, string[]][])
  check(`“${text}” with a key that cannot wait, after an insert in a ${table ? "table" : "sheet"}: nothing of it is entered, and all of it is named`, async ({ context }) => {
    for (const [ms, delay] of ALL ? [[100, 60], [200, 60], [300, 150], [500, 150]] : [[300, 100]]) {
      const l = await look(context, table), { page } = l, command = COMMANDS[table ? "Insert table rows above" : "Insert row above"];
      await page.bringToFront();
      await l.state();
      l.line.ms = ms;
      await command.go(page, l);
      for (const k of keys) if (/^(ControlOrMeta|Alt|Control)\+/.test(k)) { await page.waitForTimeout(delay); await press(page, k); } else await page.keyboard.type(k, { delay });
      await press(page, "Enter");
      const { cells } = await atRest(l), said = await l.said(), all = cells.flat().filter(Boolean).join("|");
      // Quick answers: the browser did the key itself, and the entry is what it made of it.
      if (/not entered/.test(said)) { expect(said).toContain(`“${text}” was not entered`); expect(all, said).not.toMatch(/34|cat|far|total|teh|ok/); }
      else expect(ms).toBeLessThan(500);
      await l.close();
    }
  });

for (const [then, keys, table] of [["a value that its column refuses, then two more", ["abc", "Enter", "5", "Enter", "6", "Enter"], true]] as const)
  check(`Insert table rows above, then ${then}: nothing behind it is written`, async ({ context }) => {
    for (const ms of ALL ? [100, 300, 700] : [300]) {
      const l = await look(context, table), { page } = l;
      await page.bringToFront();
      await goToCell(page, "A3");
      const before = (await l.state()).cells;
      l.line.ms = ms;
      await COMMANDS["Insert table rows above"].go(page, l);
      for (const k of keys) if (k === "Enter") await press(page, k); else await page.keyboard.type(k);
      const { cells } = await atRest(l), said = await l.said();
      expect(cells.filter((r) => r.some((v) => v !== null)), said).toEqual(before);
      expect(said).toMatch(/5 6/);
      await l.close();
    }
  });

for (const command of ["Insert row above", "Sort Z to A in the toolbar"]) check(`${command}, and somebody else fills the cell before the answer is here: the word is not entered over it, and named`, async ({ context }) => {
  for (const ms of ALL ? [300, 700] : [500]) {
    const l = await look(context, false), { page, ws, line } = l;
    await page.bringToFront();
    await COMMANDS[command].ready?.(l);
    let once = true;
    line.after = async (op) => {
      if (!/^sheet_(insert_rows|sort)$/.test(op) || !once) return;
      once = false;
      await new Promise((ok) => setTimeout(ok, 100));
      await ws.call("sheet_set", { sheet: 0, inputs: [{ row: 2, column: 1, value: "theirs" }] });
    };
    line.ms = ms;
    await COMMANDS[command].go(page, l);
    await word(page, "aaa");
    const { cells } = await atRest(l), said = await l.said();
    expect(cells[2][1], said).toBe("theirs");
    expect(cells.flat(), said).not.toContain("aaa");
    expect(said).toMatch(/Someone else changed the cell.*“aaa” was not entered/);
    await l.close();
  }
});

// What waits is for cells that are not there as the person thinks: it is entered nowhere, and that is said.
for (const table of [false, true]) for (const way of ["inserts a row above", "deletes the row above"]) for (const when of ["before ours arrives", "before our answer is here"]) {
  if (table && /inserts/.test(way)) continue;
  check(`somebody else ${way} of a ${table ? "table" : "sheet"} ${when}: the words that wait are entered nowhere, and named`, async ({ context }) => {
    const l = await look(context, table), { page, ws, line } = l, op = table ? "insert_rows" : "sheet_insert_rows";
    let once = true;
    const change = async (sent: string) => {
      if (sent !== op || !once) return;
      once = false;
      if (!table) { const { layout } = (await ws.call("sheets"))[0]; await ws.call(/inserts/.test(way) ? "sheet_insert_rows" : "sheet_delete_rows", { sheet: 0, at: 1, count: 1, layout }); return; }
      const own = await ws.call("open_view", { spec: { table: "towns", sort: [], filters: [] } });
      await ws.call("delete_rows", { view_id: own.view_id, start: 0, count: 1 });
    };
    line[when === "before ours arrives" ? "before" : "after"] = async (sent) => { if (when !== "before ours arrives") await new Promise((r) => setTimeout(r, 100)); await change(sent); };
    line.ms = 700;
    await menuCommand(page, table ? "Edit" : "Insert", table ? "Insert table rows above" : /[Rr]ow.* above/);
    await word(page, "aaa"); await word(page, "bbb");
    await atRest(l);
    line.ms = 0;
    const end = await atRest(l), said = await l.said(), all = end.cells.flat();
    expect(all, said).not.toContain("aaa");
    expect(all, said).not.toContain("bbb");
    expect(said).toMatch(/“aaa bbb” was not entered/);
    // Nothing that was there is gone but what the other person deleted.
    const missing = (table ? ["oslo", "rome", "bern", "kiev", "lima"] : ["x1", "x2", "x3", "x4", "x5"]).filter((v) => !all.includes(v));
    expect(missing).toEqual(/deletes/.test(way) ? [table ? "oslo" : "x3"] : []);
    // The keys are for the cells again.
    await word(page, "next");
    await expect.poll(async () => (await l.state()).cells.flat()).toContain("next");
    await l.close();
  });
}

for (const [out, on, one, two] of [["x5", "B3", "B4", "B5"], ["x5", "B2", "B2", "B4"], ["x2", "B6", "B7", "B8"]] as const)
  check(`after ${out} is filtered out with ${on} selected, the words go to rows that are shown`, async ({ context }) => {
    for (const late of [{ ms: 0, out: false }, { ms: 150, out: true }]) {
      const l = await look(context, false), { page } = l;
      await goToCell(page, on);
      await press(page, "ControlOrMeta+Shift+l");
      await uncheck(page, out);
      lateness(l, late);
      await page.getByRole("button", { name: "Apply", exact: true }).click();
      await atRest(l);
      await expect(page.locator(".cell-ref")).toHaveText(one);
      await word(page, "aaa");
      await word(page, "bbb");
      const { cells } = await atRest(l), at = (ref: string) => cells[Number(ref.slice(1)) - 1][1];
      expect(cells[0]).toEqual(["name", "n", "k", null, null, null, null]);
      expect(cells.flat()).toContain(out);
      expect([at(one), at(two)]).toEqual(["aaa", "bbb"]);
      await l.close();
    }
  });

check("after a sort in the filter with one cell selected, it is still the one that is selected", async ({ context }) => {
  const l = await look(context, false), { page } = l;
  await COMMANDS["a sort in the filter"].ready!(l);
  await COMMANDS["a sort in the filter"].go(page, l);
  await atRest(l);
  await expect(page.locator(".cell-ref")).toHaveText("B3");
  await word(page, "word");
  const { cells } = await atRest(l);
  expect(cells[0].slice(0, 3)).toEqual(["name", "n", "k"]);
  expect(cells[2][1]).toBe("word");
  await l.close();
});

check("that keys wait is shown with their text and told once, and a right click on a row that moved opens no menu", async ({ context }) => {
  const l = await look(context, false), { page, line } = l;
  line.ms = 1500;
  await page.evaluate(() => {
    const told: string[] = [];
    (window as unknown as { told: string[] }).told = told;
    for (const e of document.querySelectorAll("[role=status]")) new MutationObserver(() => { if (e.textContent) told.push(e.textContent); }).observe(e, { childList: true, characterData: true, subtree: true });
  });
  await menuCommand(page, "Insert", /[Rr]ow.* above/);
  await page.keyboard.type("wo", { delay: 60 });
  await expect(page.locator(".busy")).toHaveText("What you type is entered when the rows are there: “wo”");
  await page.keyboard.type("rd", { delay: 60 });
  await expect(page.locator(".busy")).toHaveText("What you type is entered when the rows are there: “word”");
  const [x, y] = await box(page, 5, 1);
  await page.mouse.click(x, y, { button: "right" });
  await expect(page.locator(".cell-ref")).toHaveText("B6");
  // At once, and not at the end of the moment in which nothing is taken.
  await expect(page.locator(".toast")).toContainText("The rows or columns moved before the click. Try again.", { timeout: 600 });
  await expect(page.locator(".menu")).toHaveCount(0);
  await expect(page.locator(".busy")).toBeHidden();
  const told = await page.evaluate(() => (window as unknown as { told: string[] }).told);
  expect(told.filter((t) => /What you type is entered/.test(t))).toEqual(["What you type is entered when the rows are there."]);
  await expect(page.locator(".cell-ref")).toHaveText("B6");
  // The entry before it ended with the click, as it does when nothing waits.
  expect((await atRest(l)).cells[2][1]).toBe("word");
  await l.close();
});

// What is given up is given up whole, however long the person stops in it. It is said with the first key.
const PIECES: Record<string, { go: (page: Page, pause: () => Promise<void>) => Promise<void>; named: string[] }> = {
  "“hello”, a pause, “ world”": { named: ["hello world"], go: async (page, pause) => { await page.keyboard.type("hello"); await pause(); await word(page, " world"); } },
  "“12”, a pause, “34”": { named: ["1234"], go: async (page, pause) => { await page.keyboard.type("12"); await pause(); await word(page, "34"); } },
  "“zz”, a pause, Enter, “yy”": { named: ["zz", "yy"], go: async (page, pause) => { await page.keyboard.type("zz"); await pause(); await press(page, "Enter"); await word(page, "yy"); } },
  "“aa”, a pause, “bb”, “cc”": { named: ["aa", "bb", "cc"], go: async (page, pause) => { await word(page, "aa"); await pause(); await word(page, "bb"); await pause(); await word(page, "cc"); } },
};
const filled = (s: State) => s.cells.map((x) => JSON.stringify(x)).filter((x) => /[a-z0-9]/i.test(x.replaceAll("null", ""))).sort();
for (const what of Object.keys(MOVERS)) for (const [i, [then, { go, named }]] of Object.entries(PIECES).entries())
  check(`${what} and a press on a row that moves, then ${then}: all of it is given up and named, until the person goes on`, async ({ context }) => {
    for (const [n, pause] of (ALL ? [1300, 3000, 6000] : [1300]).entries()) {
      const l = await look(context, !!MOVERS[what].table), { page } = l, at = `B${rowOf(what) + 1}`, note = page.locator(".entry-refused");
      await page.bringToFront();
      await MOVERS[what].ready?.(l);
      const before = filled(await l.state());
      l.line.ms = 300;
      await MOVERS[what].go(page, l);
      await page.mouse.click(...await box(page, rowOf(what), 1));
      await expect(ref(page)).toHaveText(at);
      l.line.ms = 0;
      await go(page, () => page.waitForTimeout(pause));
      await expect(note).toContainText("Click a cell or press Escape to go on.");
      await expect(note).toContainText(`“${named[0]}”`);
      if (named.length > 1) await expect(page.locator(".toast")).toContainText(`“${named.join(" ")}” was not entered`);
      expect(filled(await atRest(l)), `${pause} ms: ${await l.said()}`).toEqual(before);
      await expect(ref(page)).toHaveText(at);
      const end = ["Escape", "a press", "Correct", "Discard"][(i + n) % 4], other = `B${rowOf(what) + 2}`;
      if (end === "Escape") await press(page, "Escape");
      else if (end === "a press") await page.mouse.click(...await box(page, rowOf(what) + 1, 1));
      else await note.getByRole("button", { name: end }).click();
      await expect(page.getByText("Click a cell or press Escape to go on.")).toHaveCount(0);
      const was = await page.locator(".formula-input").inputValue();
      if (end === "Correct") {
        await note.getByRole("button", { name: "Put it in the selected cell" }).click();
        await expect(page.locator(".grid-editor").first()).toHaveValue(named[0]);
        await press(page, "Enter");
      } else {
        await expect(ref(page)).toHaveText(end === "a press" ? other : at);
        await word(page, "qq");
      }
      // A Table that is read again is sorted again: the value took the place of the one that was selected.
      const now = (await atRest(l)).cells.map((x) => x[1]), typed = end === "Correct" ? named[0] : "qq";
      if (MOVERS[what].table) { expect(now, end).toContain(typed); expect(now, end).not.toContain(was); } else expect(now[rowOf(what) + (end === "a press" ? 1 : 0)], end).toBe(typed);
      await l.close();
    }
  });

check("twelve entries behind a press on a row that moves: the first message comes with the first key", async ({ context }) => {
  const l = await look(context, false), { page } = l;
  const before = filled(await l.state());
  l.line.ms = 300;
  await COMMANDS["Insert row above"].go(page, l);
  await page.mouse.click(...await box(page, 4, 1));
  await expect(ref(page)).toHaveText("B5");
  await page.evaluate(() => {
    const w = window as unknown as { key?: number; told?: number };
    document.addEventListener("keydown", () => { w.key ??= performance.now(); }, true);
    new MutationObserver(() => { if (document.querySelector(".entry-refused:not([hidden])")) w.told ??= performance.now(); }).observe(document, { childList: true, subtree: true, attributes: true });
  });
  const words = Array.from({ length: 12 }, (_, i) => `w${i + 1}`);
  for (const w of words) { await page.keyboard.type(w, { delay: 40 }); await press(page, "Enter"); }
  const after = await page.evaluate(() => { const w = window as unknown as { key: number; told: number }; return w.told - w.key; });
  expect(after).toBeLessThan(300);
  await expect(page.locator(".toast")).toContainText(`“${words.join(" ")}” was not entered`);
  expect(filled(await atRest(l))).toEqual(before);
  await l.close();
});

// The row that the person put in is the one they mean.
check("a row is put in, pressed and filled in at once: it is entered", async ({ context }) => {
  for (const what of ["Insert row above", "Insert table rows above"]) for (const [ms, gap] of ALL ? [[0, 0], [0, 150], [0, 300], [0, 500], [150, 150], [150, 300], [150, 500], [600, 40]] : [[150, 300], [500, 40]]) {
    const { table } = COMMANDS[what], l = await look(context, !!table), { page } = l;
    await page.bringToFront();
    l.line.ms = ms;
    await COMMANDS[what].go(page, l);
    await page.waitForTimeout(gap);
    await page.mouse.click(...await box(page, 2, 1));
    await page.keyboard.type("aa");
    await press(page, "Tab");
    await word(page, "7");
    const { cells } = await atRest(l);
    expect(cells[table ? 1 : 2].slice(1, 3), `${what}, ${ms} ms, ${gap} ms: ${await l.said()}`).toEqual(["aa", "7"]);
    expect(await l.said()).not.toMatch(/not entered|not saved/i);
    await l.close();
  }
});

check("Escape behind a press on a row that moves ends it, and says nothing when nothing was typed", async ({ context }) => {
  for (const when of ["after the rows", "before the rows", "after a key"]) {
    const l = await look(context, false), { page } = l;
    await page.bringToFront();
    l.line.ms = 300;
    await COMMANDS["Insert row above"].go(page, l);
    await page.mouse.click(...await box(page, 4, 1));
    if (when === "before the rows") await press(page, "Escape");
    await expect(ref(page)).toHaveText("B5");
    if (when === "after a key") await page.keyboard.type("k");
    if (when === "before the rows") await page.waitForTimeout(1200); else await press(page, "Escape");
    await word(page, "zz");
    expect((await atRest(l)).cells[4][1], when).toBe("zz");
    const said = await l.said();
    if (when === "after a key") expect(said).toContain("“k”"); else expect(said, when).not.toMatch(/not (entered|saved)/i);
    await l.close();
  }
});

check("a press, a drag of the fill handle and one of a column's edge show that they wait", async ({ context }) => {
  for (const what of ["a press", "the fill handle", "a column's edge"]) {
    const l = await look(context, false), { page } = l;
    const [x, y] = await box(page, 1, 1);
    await page.mouse.click(x, y);
    const [left, top] = await box(page, 1, 1), [right] = await box(page, 1, 2), edge = left + (right - left) / 2;
    l.line.ms = 1000;
    await menuCommand(page, "Insert", /[Rr]ow.* above/);
    if (what === "a press") await page.mouse.click(...await box(page, 4, 2));
    else {
      await page.mouse.move(edge, what === "a column's edge" ? (await box(page, -1, 1))[1] : top + 11);
      await page.mouse.down();
      await page.mouse.move(edge + 40, top + 60, { steps: 4 });
    }
    await expect(page.locator(".busy"), what).toHaveText(/^Waiting for the rows/);
    if (process.env.SHOTS && what === "a press") await page.screenshot({ path: `${process.env.SHOTS}/round10-waiting-line.png` });
    await page.mouse.up();
    await expect(page.locator(".busy")).toBeHidden();
    await l.close();
  }
});

check("a right click while a filter is being made opens the menu of a column that stays, and none for another record", async ({ context }) => {
  for (const [r, c] of [[-1, 0], [1, 1]]) {
    const l = await look(context, true), { page, line } = l;
    await COMMANDS["a filter at the column's name"].ready!(l);
    line.ms = 500;
    await COMMANDS["a filter at the column's name"].go(page, l);
    const [x, y] = await box(page, r, c);
    await page.mouse.click(x, y, { button: "right" });
    if (r < 0) await expect(page.getByRole("menuitem", { name: "Hide column", exact: true })).toBeVisible();
    else await expect(page.locator(".toast")).toContainText("Try again.");
    await expect(page.locator(".menu")).toHaveCount(r < 0 ? 1 : 0);
    await l.close();
  }
});

check("a dialog that moves cells is gone at once, and says why when it was refused", async ({ context }) => {
  const l = await look(context, false), { page, ws, line } = l;
  await COMMANDS["Insert cells…"].ready!(l);
  let once = true;
  line.before = async (op) => { if (op !== "sheet_shift_cells" || !once) return; once = false; await ws.call("sheet_insert_rows", { sheet: 0, at: 1, count: 1, layout: (await ws.call("sheets"))[0].layout }); };
  line.ms = 500;
  await press(page, "Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 400 });
  await word(page, "aaa");
  const { cells } = await atRest(l), said = await l.said();
  expect(cells.flat()).not.toContain("aaa");
  expect(said).toMatch(/“aaa” was not entered/);
  await l.close();
});

if (left.size) throw new Error(`PART names cases that are not there: ${[...left].join("; ")}`);
