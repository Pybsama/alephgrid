# Timing and equal results

A change that makes Alephgrid faster must show a time before and after, and must return
exactly the same results. These files check both.

| File | What it does |
|---|---|
| `steps.mjs` | Starts a server, runs named steps, and adds one CSV row per run: the time and a checksum of the result |
| `compare.mjs` | Compares two such files, step by step |
| `data.mjs` | Makes the test Table: made-up orders, 10 columns, a fixed seed |
| `lib.mjs` | What they share: the server process, the WebSocket client, the result file |
| `statements.mjs` | Lists the SQL statements behind one operation, with times and a plan |
| `bench.mjs` | An older tool: a mixed load with 1, 5 and 20 clients. See [OPERATIONS.md](../../docs/OPERATIONS.md#benchmarks) |

They need Node 22 or later and no packages. The server listens on 127.0.0.1 only.

## Compare two versions

```sh
node tools/bench/steps.mjs --bin OLD/alephgrid --rows 2000000 --label before --out before.csv
node tools/bench/steps.mjs --bin NEW/alephgrid --rows 2000000 --label after --out after.csv
node tools/bench/compare.mjs before.csv after.csv
```

Run both on the same computer, one after the other, with nothing else running. The second run
uses the data files of the first (`--data`, by default `tools/bench/.work/data`). Keep them until
both runs are done: the program writes the Parquet file, so another version could write
another file.

`compare.mjs` prints a table and ends with code 1 when:

- a checksum differs, between the files or between the runs of one file;
- a step failed, or is in one file only;
- the median of a step got slower by more than 15%. `--slower 30` changes the limit.

Steps of a few milliseconds move by more than 15% on a busy computer. Before you believe such
a change, run both versions again with more runs (`--runs 9 --steps pages,sorts`).

## Options of steps.mjs

| Option | Default | Meaning |
|---|---|---|
| `--bin FILE` | | The program to test. Needed |
| `--out FILE` | | The CSV file. Rows are added, so use a new file for each run. Needed |
| `--rows N` | 2000000 | Rows of the Table, at least 10000 |
| `--steps a,b` | all | `import_csv import_parquet pages sorts filters sql pivot edit insert delete export formulas mcp people open` |
| `--runs N` | 3 | Runs of each step |
| `--port P`, `--memory SIZE` | 7931, 1GB | For the server |
| `--label TEXT` | | Goes to the `config` column |
| `--formulas LIST` | 1,100,1000 | How many formulas to enter |
| `--people N`, `--seconds N` | 10, 30 | The step with several people |
| `--data DIR` | `.work/data` | Where the CSV and Parquet files are kept |

`node tools/bench/steps.mjs selftest --bin FILE` checks the harness itself. It runs a Table of
10,000 rows through every step twice and expects equal checksums. It also spoils a result file
in three ways and expects `compare.mjs` to notice.

## What is timed

- The server restarts before every run of most steps, so nothing it kept in memory helps the
  next run. The `mcp` step restarts once. The operating system still has the files in memory.
- A sort or filter (`sort_amount`) and the pages after it (`fetch_sort_amount_first`) are
  timed apart.
- Formulas are timed until every cell has its value, not until the reply.
- The checksum is worked out after the clock stops.
- An export is timed until the file is saved.
- `people10_paced_*` holds the median and the 95th percentile of one 30-second run.
- `rss_peak_mb` is the server's memory while the step ran, sampled five times a second. A
  short step can have a peak that no sample saw.

## What the checksums cover

| Step | Checksum of |
|---|---|
| Import, edit, insert, delete and each undo | The row count, the columns and types, a hash of every row, and the ids and cells of the first, middle and last page |
| Pages | The row ids in order and all cells |
| Sorts and filters | The row count and the ids of the first, middle and last page. Rows with equal values must keep the order of the Table, because the engine promises that |
| SQL and pivot | The whole result, with the names and types of the SQL columns |
| CSV export | Every byte of the file, and the row count |
| Parquet export | The file read back by the server and written as CSV, and the row count |
| Formulas | All shown values. Each is also checked against a query |
| MCP | What the tool returned about the data, and what is in the cells after a write. Ids, times and receipts are left out |
| Several people | The first ten pages of each person, and the Table at the end. All other pages and every edit are checked too, but not in the checksum, because their number depends on speed |
| First open | The sheets, the columns, the first page, and the list of what agents did |

Money in the test data is a multiple of 0.25. Sums of such numbers are exact, so they are the
same whatever order the engine adds them in. Ids of added rows count from the first added row,
because an undo does not give ids back.

Not covered:

- Rows of a sorted view outside its three pages.
- Sums of numbers that a DOUBLE cannot hold exactly. Their last digits may change with the
  order of adding.
- Empty cells, dates without a time, decimals and very long text. The Table has none.
- What a person sees: the browser is not started.
- Cold disks. `server_start` has a time and no checksum.

## Statements behind an operation

`statements.mjs` needs a program that prints its statements. That is a build feature,
`sql-profile`. It is off by default and must stay off in releases, because the statements hold
values from cells. It also needs `ALEPHGRID_SQL_PROFILE` in the environment, which the script
sets.

```sh
cargo build -p alephgrid-server --features sql-profile
node tools/bench/statements.mjs --bin target/debug/alephgrid --rows 2000000 --out DIR
```

It writes `statements-<operation>.txt` for each operation: the statements in the order they
ended, and the plan of the slowest one. Times of a debug build are good for shares and plans,
not for comparing with a release.
