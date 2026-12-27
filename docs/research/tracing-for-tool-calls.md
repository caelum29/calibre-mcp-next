# Traces for tool calls: facts for the grilling round

Status: research note, 2026-12-15, for [#663](https://github.com/caelum29/calibre-mcp-next/issues/663)
(grill: traces for tool calls on top of the Server log). It gathers the ticket's "To research" list and
decides nothing. **Updated 2026-12-27** with section 5: the real Library measured, the record formats
compared on the same calls, and what that changes in the other sections. The decision is
[ADR-0056](../adr/0056-the-tool-call-line-carries-the-steps-of-its-call.md), accepted on 2026-12-27; what
the note calls the recommended record is the one it chose.
Basis of sections 1 to 4: `main` at `a40fafe8`, Node 24.15.0, macOS, Calibre 9.20.0,
Claude Code 2.1.347. "Seen" means observed in a run of this note's probes; "read" means read in a
source and not run; "inferred" is neither.

The probe scripts are not committed; each is described where it is used so it can be rebuilt.

## 1. Does `traceparent` ever arrive?

### What the spec says

- **2025-11-25** defines `_meta` key prefixes and reserves `modelcontextprotocol`/`mcp` prefixes; it
  says nothing about `traceparent`, `tracestate`, `baggage` or OpenTelemetry (read: the spec source).
- **2026-07-28** (the version this server targets) adds a reserved-keys table. `traceparent`,
  `tracestate` and `baggage` are reserved, unprefixed, "for OpenTelemetry trace context propagation";
  when present their values MUST follow W3C Trace Context and W3C Baggage. It shows a `tools/call` with
  `params._meta.traceparent` as a non-normative example. It does not say that a client must send them
  or that a server must read them (read: `docs/specification/2026-07-28/basic/index.mdx`).
- That text came from **SEP-414** ("Document OpenTelemetry Trace Context Propagation Conventions"),
  status Final, PR merged 2026-02-26. Its implementation issue #2868 lists the SDKs that implemented it,
  the TypeScript SDK among them. Still open or closed: SEP-2028 (copy `_meta` trace keys into HTTP
  headers) is an open draft; SEP-2448 (spans returned in-band via `_meta.otel`) was closed unmerged on
  2026-09-22.
- The **OpenTelemetry semantic conventions for MCP** (status Development) say context SHOULD travel in
  `params._meta` with unprefixed keys and a server SHOULD use it as the parent of its span; they cover
  stdio and Streamable HTTP.
- **TypeScript SDK.** `@modelcontextprotocol/sdk` 1.x (1.32.2) has no `traceparent` code. The v2
  packages inject and extract it from 2.5.0 (PR #3115, merged 2026-10-31), only with `openTelemetry:
  true` on `Client` or `McpServer`/`Server` and a registered OpenTelemetry SDK; it is off by default,
  its span names are marked experimental, and 2.5.0 adds `@opentelemetry/api ~1.9.0` as a dependency.
  This server pins `@modelcontextprotocol/server` **2.5.0** (`package.json`), so it has both, but
  `@nestjs/mcp`, which builds the SDK server, passes no `openTelemetry` option.
- **Claude Code docs.** Traces are a beta (`CLAUDE_CODE_ENABLE_TELEMETRY=1`,
  `CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1`, `OTEL_TRACES_EXPORTER`). The one MCP statement: "Outbound
  HTTP MCP requests carry `traceparent`", as an HTTP header, only when `ANTHROPIC_BASE_URL` is unset or
  points at the Anthropic API (`CLAUDE_CODE_PROPAGATE_TRACEPARENT=1` overrides). It also says Claude
  Code passes no `OTEL_*` variables to the MCP servers it spawns. Nothing about `_meta` or stdio. The
  CHANGELOG up to 2.1.347 has no entry for `_meta` trace propagation. Requests for it in
  anthropics/claude-code (#54010, #54629, #61517, #76391, #108638) are all closed `not_planned`.
- **Claude Desktop / Cowork docs** say nothing about trace context for MCP servers; the Cowork
  OpenTelemetry article covers exported events and logs only.

### What Claude Code sends (seen)

A 40-line stdio MCP server recorded the method, the `protocolVersion`, `clientInfo` and the **keys**
of `params._meta` of every request it got, and answered `initialize`, `tools/list` and one `ping`
tool. Claude Code 2.1.347 ran it in `claude -p` with `--strict-mcp-config --setting-sources ""` in a
clean environment (`HOME`, `USER`, `PATH`, `SHELL`, `LANG` only), twice:

| Run                                                                                                                                                                                       | `_meta` keys on `tools/call`            | `traceparent` |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ------------- |
| plain                                                                                                                                                                                     | `claudecode/toolUseId`, `progressToken` | absent        |
| telemetry on: `CLAUDE_CODE_ENABLE_TELEMETRY=1`, `CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1`, `OTEL_TRACES_EXPORTER=otlp` (endpoint a closed loopback port), metrics and logs exporters `none` | `claudecode/toolUseId`, `progressToken` | absent        |

Both runs opened with `server/discover`, whose `_meta` carried the 2026-07-28 envelope keys
(`io.modelcontextprotocol/protocolVersion`, `…/clientInfo`, `…/clientCapabilities`); the probe does not
speak 2026-07-28, so Claude Code fell back to `initialize` with `protocolVersion` `2025-11-25` and
`clientInfo.name` `claude-code`.

Against this server (the worktree's `src/main.ts`, the Test library, a scratch Data directory), the
same `claude -p` call wrote one `tool call` line with `client: "claude-code"` and no `traceId`: Claude
Code 2.1.347 opens a 2026-07-28 connection to this server, and the line then carries the client's name.

### What Claude Desktop sends

Not probed: it would mean changing Artem's Claude Desktop configuration. Its own MCP log for this
server (`~/Library/Logs/Claude/mcp-server-calibre-next.log`, 1010 lines, 2026-12-01 to 2026-12-15)
prints each request as `method=… id=… params { metadata: … }`, not the params themselves, and the
string `traceparent` appears in none of the 70+ files in `~/Library/Logs/Claude/`. Neither proves what
`_meta` held.

### What the real Server log holds (counted)

All seven daily files in the Data directory (`~/Library/Application Support/calibre-mcp-next/logs/`,
2026-12-09 to 2026-12-15), counting the `tool call` lines:

| `client` | `tool call` lines | with a non-empty `traceId` |
| -------- | ----------------- | -------------------------- |
| (empty)  | 1155              | 0                          |

- Every line has an empty `client`: `client` is set only from the 2026-07-28 envelope
  (`src/tools/pipeline/tool-call.interceptor.ts`; the log README that `src/adapters/log/log-file.ts` writes says so too), so none of these calls
  came over a 2026-07-28 connection, and the log cannot say which client made them. 123 distinct `pid`s
  made them.
- The file is not only real use. `pnpm tool:eval` and `pnpm test-library:call` start the server with
  `getDefaultEnvironment()` plus the Content Server URL and the Write gate
  (`scripts/lib/tool-eval/server-tools.mts`), so without `CALIBRE_MCP_DATA_DIR` they write to the same
  default Data directory. By `meta.libraryId`: 797 calls on `test-library`, 105 on another Library, 253
  with no Library (mostly `calibre_status`).

**Confidence:** high that no call in the existing log carried a valid `traceparent` (the parser drops
an invalid one silently, so "absent" and "malformed" look the same) and that Claude Code 2.1.347 sends
none over stdio, telemetry beta on or off: seen both on the probe (which made it fall back to `initialize`, 2025-11-25) and against this server (a 2026-07-28 connection), one run each. Low for Claude Desktop: not probed; a user report in
anthropics/claude-code#108638 (unverified, secondary) says its local connectors send no `_meta`.

## 2. What `pnpm tool:eval` records per run

Read in `scripts/tool-eval.mts` and `scripts/lib/tool-eval/` at `a40fafe8`. The eval plays each case as
one conversation against the Claude API (`anthropic-model.mts`) and the live server over stdio
(`server-tools.mts`): 140 tool-selection cases (119 in `cases/`, 21 in `holdout/`) and 15
query-accuracy cases, in two modes (`all`, `deferred`).

| Recorded                     | Where                                                                                                                                   | Reaches the report                                                                  |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Model id                     | `ToolEvalRun.model`, one per run (`--model`, `TOOL_EVAL_MODEL`, default `claude-haiku-5-5`)                                             | title line                                                                          |
| Dataset version, case count  | `ToolEvalRun.datasetVersion`, `caseCount`                                                                                               | title line                                                                          |
| Tool sequence of a case      | `CaseScore.calls` (tool + arguments, in order); `PlayedCase.searches` with `callsBefore`                                                | only for failures (deferred mode) and passed cases that searched, as `steps: a → b` |
| Steps (turns)                | not kept: `playCase` loops over turns but stores only the calls                                                                         | no                                                                                  |
| Pass/fail, failure reasons   | `CaseScore.pass`, `layers`, `failures`; per split, layer and tag rates                                                                  | yes                                                                                 |
| The model's last text        | `PlayedCase.answer`                                                                                                                     | for no-call failures, cut at 200 characters                                         |
| Tokens                       | `Usage` (input, output, cache read, cache write) per turn, summed per case, then per mode; the per-case sum is not kept in `PlayedCase` | per mode and total                                                                  |
| Cost                         | `costOf` from a price table for Haiku 5.5, Sonnet 5.5, Opus 5.5 (`cost.mts`)                                                            | per mode and total                                                                  |
| Time                         | nothing: no wall time per turn, per tool call or per case                                                                               | no                                                                                  |
| Server-side detail of a call | nothing: the server's stderr is `"ignore"`; its Server log goes to the default Data directory (section 1), not linked to the case       | no                                                                                  |

The report is Markdown on stdout only; no JSON of the run is written.

**What it lacks to compare Haiku and Sonnet on the same cases** (read, not run):

- One model per run, so a comparison is two runs and two reports compared by hand; nothing pairs a
  case's result across runs.
- One sample per case and no `temperature` in the request (`anthropic-model.mts` sets `model`,
  `max_tokens`, `system`, `tools`, `cache_control`), so the API default applies and run-to-run spread
  is unmeasured: a gap of a few cases between two models cannot be told from noise.
- Per-case tokens and turn counts are summed away; latency is not recorded at all.
- Nothing in the repository records the Haiku vs Sonnet result the ticket mentions.

**What a server-side trace would add to it:** the server sees one `tools/call` at a time with no case
or conversation id (Claude Code's `claudecode/toolUseId` is per call, and the eval's own client sends no
`_meta`). The eval already holds the conversation: the calls in order, their arguments, the searches
and the tokens. What it does not hold is time, inside or around a call. Joining a case to the server's
lines needs an id both sides share, and there is none today; the eval's server also writes to the
shared default log file.

**Confidence:** high (read in code at a pinned commit); the turn/latency gaps are read, not seen in a
run, since the eval calls the paid API and was not run.

## 3. OpenTelemetry footprint for a Nest stdio server

Read on opentelemetry.io, in the opentelemetry-js repository (main at `225c0ec`, 2026-12-14) and the npm
registry; the sizes and timings were measured in a scratch directory (Node 24.15.0, pnpm), not in this
repository.

### Packages

OpenTelemetry JS 3.0 shipped in October 2026; the stable line is 3.1.2 and needs Node ≥ 22.15.0. 3.x
removed `sdk-trace-base`/`sdk-trace-node` in favour of `@opentelemetry/sdk-trace` and dropped
`NodeTracerProvider#register()`: the context manager and propagator are set by hand. 2.x is supported
for a year after 3.0. All packages are Apache-2.0.

| Set                                                                                              | Packages installed | `node_modules/.pnpm` | Import time (warm, 20 runs) | RSS     |
| ------------------------------------------------------------------------------------------------ | ------------------ | -------------------- | --------------------------- | ------- |
| `@opentelemetry/api` 1.10.0 only (a no-op until an SDK registers)                                | 1                  | 1.9 MB               | ~42 ms                      | 53 MiB  |
| `api` + `sdk-trace` 3.1.2 + `exporter-trace-otlp-http` 0.302.0 + `context-async-hooks` + `core`  | 11                 | 19.4 MB              | ~88 ms                      | ~63 MiB |
| `api` + `sdk-node` 0.302.0 (pulls gRPC, protobuf, Prometheus, Zipkin, B3, instrumentation hooks) | 68                 | 40.8 MB              | ~160 ms                     | 83 MiB  |

Baseline `node -e 0`: ~30 ms. For scale, this server's start from source is a median 769 ms
(section 4). `@opentelemetry/semantic-conventions` alone is 9.86 MB unpacked.

- **Manual spans need no auto-instrumentation**: the API plus an SDK that registers a global tracer
  provider, initialised before other modules load (ESM: `node --import ./telemetry.js`). Patching
  libraries from ESM (auto-instrumentation of `fetch`/undici, Nest) also needs
  `--experimental-loader=@opentelemetry/instrumentation/hook.mjs`.
- **Nest**: docs.nestjs.com has an OpenTelemetry page (NodeSDK with auto-instrumentations, shut down in
  `onApplicationShutdown`). It warns that `@opentelemetry/instrumentation-nestjs-core` supports
  `@nestjs/core` below 12 only; this server is on `@nestjs/core` 12.6.3.

### Stdout

stdout is the JSON-RPC stream, so what matters is which parts print there (read in source, and seen in
the scratch probe):

- The OTLP exporters, `sdk-trace`, `core` and `resources` contain no `console.*` call outside tests;
  they report through `diag`, which is a no-op until a logger is set.
- `DiagConsoleLogger` maps `info` to `console.info` and `debug` to `console.debug`, **both stdout** in
  Node (`warn`/`error`/`verbose` go to stderr); seen in the probe.
- `new NodeSDK()` installs that logger only when `OTEL_LOG_LEVEL` is set; the newer `startNodeSdk()`
  always installs it, at `info` by default, and the OTLP retrying transport calls `diag.info`.
- `ConsoleSpanExporter` writes spans with `console.dir`: stdout (seen: 572 bytes to stdout, 0 to
  stderr).
- An OTLP exporter sends over HTTP or gRPC, so it can run without touching stdout as long as no
  console diag logger or console exporter is installed (inferred from the above).

### A file instead of a collector

The OpenTelemetry specification has an **OTLP File Exporter** (status Development): OTLP JSON, one
`TracesData` per line, `.jsonl`, default output **stdout**, optionally a file. JS does not ship it: the
declarative-config parser rejects `otlp_file/development` as unsupported, and the exporter is an open PR
(open-telemetry/opentelemetry-js#7228, opened 2026-10-25).

### A plain `span` line in the existing JSONL log, compared

Read, not built. A record like the `tool call` line, with `call`, a step name, a start offset, a
duration and a few ids or counts, holds the same per-step facts a span holds for one process: name,
start, duration, parent (the `call`), attributes. What it does not give, as listed in the sources
above: OTLP's wire format, so no OpenTelemetry backend reads it without a converter; the W3C ids that
would join a client's trace (none arrive, section 1); automatic HTTP spans from instrumentation. What
OpenTelemetry does not give either: a `jq`-readable file today (the JS file exporter is unreleased) or
anything about the model's own steps, which the server never sees.

### Arize Phoenix

Read in Phoenix's own docs, repository and PyPI metadata.

- **Runs locally** as `pip install arize-phoenix` then `phoenix serve`, or the `arizephoenix/phoenix`
  Docker image: UI and OTLP over HTTP on 6006 (`/v1/traces`), OTLP gRPC on 4317. Binds `127.0.0.1` by
  default; a non-loopback bind turns authentication on.
- **Storage**: SQLite by default (in a temporary folder unless `PHOENIX_WORKING_DIR` is set), or
  PostgreSQL ≥ 14 via `PHOENIX_SQL_DATABASE_URL`. **No ClickHouse**: its only mention in the Phoenix docs
  is the Langfuse comparison FAQ; `arize-phoenix` 23.0.0 has no ClickHouse dependency.
- **Ingests** OTLP traces only. `/v1/traces` accepts only `application/x-protobuf` (415 otherwise), so
  the JS `exporter-trace-otlp-http` (OTLP/JSON) does not work against it; `exporter-trace-otlp-proto`
  or gRPC does. Plain OpenTelemetry spans are accepted; without an OpenInference `openinference.span.kind`
  they show as kind `UNKNOWN` with their attributes. Since 15.10.0 it converts `gen_ai.*` attributes to
  OpenInference on ingest; nothing found on the MCP `mcp.*` attributes.
- **Node helpers**: `@arizeai/phoenix-otel` 3.1.1 (OTel 3.x line, proto exporter);
  `@arizeai/openinference-instrumentation-mcp` 0.2.44 targets the v1 `@modelcontextprotocol/sdk` and the
  OTel 2.x line.
- **Licence**: the server is Elastic License 2.0 (no offering it as a managed service); the `@arizeai/*`
  npm packages are Apache-2.0. Latest `arize-phoenix` 23.0.0, 2026-12-11, Python ≥ 3.11.

**Confidence:** high for package facts and stdout behaviour (source plus probe); medium for timings
(warm cache, ±10%, not measured inside this server). Phoenix: read only, not run.

## 4. Where a call spends its time

**Method (seen).** A fresh copy of the Test library from `pnpm test-library:serve` (Calibre 9.20.0 on
loopback). A driver started this server (`node --import tsx src/main.ts` in the worktree) with an empty
scratch Data directory and spoke raw JSON-RPC over stdio, one call at a time; each call ran twice in a
row ("cold", then "warm"). A preload module (`--import`) wrapped, without touching `src/`:
`globalThis.fetch` (Content Server HTTP, body read included), `child_process.spawn` (converters, until
`close`), and `fs.promises.readFile`/`writeFile` on paths under `text-cache/`. Each step was attributed
to the call whose wall-time window held its start. 5 runs, each a new server process and a new Data
directory; the table gives the median (and the range of the wall time). "Other" is wall time minus the
three measured steps: JSON-RPC, Nest, use-case code, text matching, rendering.

| Call (Test library)                        | Pass  | Wall ms, median (range) | Content Server HTTP ms (requests) | Converter ms              | Book text cache IO ms | Other ms |
| ------------------------------------------ | ----- | ----------------------- | --------------------------------- | ------------------------- | --------------------- | -------- |
| `calibre_status`                           | cold  | 33 (27–67)              | 26 (3)                            | –                         | –                     | 7        |
|                                            | warm  | 9 (9–11)                | 9 (3)                             | –                         | –                     | 0        |
| `calibre_find_books` `authors:Doyle`       | cold  | 15 (12–22)              | 6 (3)                             | –                         | –                     | 9        |
|                                            | warm  | 7 (5–8)                 | 5 (3)                             | –                         | –                     | 2        |
| `calibre_get_book` 3                       | cold  | 12 (10–15)              | 7 (5)                             | –                         | –                     | 5        |
|                                            | warm  | 9 (6–11)                | 7 (5)                             | –                         | –                     | 2        |
| `calibre_list_category_items` tags         | cold  | 8 (6–11)                | 4 (3)                             | –                         | –                     | 4        |
|                                            | warm  | 5 (4–6)                 | 3 (3)                             | –                         | –                     | 2        |
| `calibre_check_metadata` Books 3–5         | cold  | 14 (12–14)              | 4 (2)                             | –                         | –                     | 9        |
|                                            | warm  | 7 (5–7)                 | 4 (2)                             | –                         | –                     | 2        |
| `calibre_search_full_text` `freedom`       | cold  | 702 (658–839)           | 694 (7)                           | –                         | –                     | 8        |
|                                            | warm  | 738 (588–982)           | 734 (7)                           | –                         | –                     | 5        |
| `calibre_read_book` 15 (EPUB)              | cold  | 795 (748–1954)          | 4 (3)                             | 691 ebook-convert         | 1.9                   | 98       |
|                                            | warm  | 8 (8–12)                | 5 (2)                             | –                         | 0.5                   | 3        |
| `calibre_read_book` 12 (PDF, 400 pages)    | cold  | 1870 (1599–2497)        | 7 (3)                             | 1826 pdftotext, pdftohtml | 2.6                   | 35       |
|                                            | warm  | 9 (9–11)                | 3 (2)                             | –                         | 1.4                   | 4        |
| `calibre_search_in_book` 14 (PDF) `lambda` | cold  | 1431 (1378–1781)        | 17 (3)                            | 1276 pdftotext, pdftohtml | 4.0                   | 134      |
|                                            | warm  | 87 (83–92)              | 4 (2)                             | –                         | 3.7                   | 79       |
| `calibre_get_book_outline` 12 (PDF)        | cold¹ | 30 (28–32)              | 3 (2)                             | –                         | 1.5                   | 26       |
|                                            | warm  | 22 (20–23)              | 3 (2)                             | –                         | 1.4                   | 17       |
| `calibre_find_isbn` 8 (EPUB)               | cold  | 1416 (1131–1586)        | 5 (3)                             | 1396 ebook-convert        | –                     | 15       |
|                                            | warm  | 1300 (1124–1434)        | 6 (3)                             | 1282 ebook-convert        | –                     | 12       |

¹ After `calibre_read_book` 12 had filled the Book text cache, so not cold for the Book text.

Server start (spawn to the `initialize` answer, `tsx` from source): median 769 ms, 624 to 1164 ms.

What the steps are in this code (read):

- **Content Server HTTP**: every read goes through it (`src/adapters/content-server/http/transport.ts`,
  `fetch`); `/ajax/library-info` opens nearly every call. `calibre_status` also sends the write probe
  `POST /cdb/cmd/set_metadata/999` ([#223](https://github.com/caelum29/calibre-mcp-next/issues/223), changes nothing).
- **Database read**: none in this server. It never opens `metadata.db`; the Content Server does.
- **Embedding**: none. No Semantic search Slice code exists on `main` (no embedding or index module in `src/`).
- **Reading a Book**: download the Format over HTTP, then a converter (`ebook-convert` for EPUB,
  `pdftotext` + `pdftohtml` for PDF), then the Book text cache in the Data directory. `calibre_find_isbn`
  runs `ebook-convert` on every call, warm or not.

**The real log, end to end** (the `tool call` lines of section 1 on the Library that is not
`test-library`, 105 calls; `durationMs` only, no inner steps): `calibre_search_full_text` 17 calls,
median 3079 ms, max 74 670 ms; `calibre_check_metadata` 10 calls, median 2882 ms, max 31 974 ms;
`calibre_find_books` 11 calls, median 134 ms, max 16 059 ms; `calibre_search_in_book` 28 calls,
median 73 ms, max 13 624 ms; `calibre_get_book_outline` 3 calls, median 1057 ms. Over all 1155
lines: p50 13 ms, p90 81 ms, p99 4843 ms. Which step made the slow ones is not in the log; 11 `cs retry`
and 2 `cs gave up` lines are the only inner events in it.

**Is it worth recording?** The facts, without a verdict: on the Test library, a call is either under
~35 ms with Content Server HTTP as most of it, or 0.7 to 2.5 s with one step (a converter, or
Calibre's full-text search) as nearly all of it; a cache hit drops the converter calls to ~10 ms. On
the real Library the same tools run 10 to 40 times slower at the median and have tails of 14 to 75 s,
and the log cannot say whether HTTP, a converter or the server's own code took that time.

**Confidence:** medium-high for the Test library table (5 runs, one machine, a warm OS file cache
after the first run, the hook's own overhead not subtracted); the real-Library numbers are counts of
existing lines, not a controlled measurement.

## 5. Update 2026-12-27: the real Library, and which record to write

Basis: `main` at `dce4d614`, Node 24.15.0, macOS on an Apple M1 Max with 32 GB, Calibre 9.21.0 with its
GUI running, Claude Code 2.1.356 (not probed again). "The real Library" is one Library of 1324 Books on
that Content Server, reached over loopback; its name, titles and queries are left out.

### What changed since 2026-12-15

- **The slow lines of section 4 are gone.** The log keeps 7 days; the 14 to 75 s calls were older. The
  files of 2026-12-21 to 2026-12-27 hold 4992 `tool call` lines (2.2 MB with all other lines): 2705 on
  `test-library`, 2078 on the real Library, 3 on others, 206 with none. The slowest outside the Test library took 4674 ms.
  50 calls took 1 s or more; 69 failed (counted with `duckdb` over the files).
- **Still no `traceparent`**: 0 of those 4992 lines has a `traceId`, and `client` is empty on all (counted).
- **OpenTelemetry**: the JS OTLP file exporter (open-telemetry/opentelemetry-js#7228) is still open. This
  server now pins SDK 2.6.0; the pinned `@nestjs/mcp` 1.0.0 has no `telemetry` string in `dist/`, and the
  [release notes of 1.1.0](https://github.com/nestjs/mcp/releases/tag/1.1.0) (2026-12-22) name no such option (read).

### Method

No change to `src/`. A scratch entry file started the server from the worktree with writes off, read tools
only and a scratch `CALIBRE_MCP_DATA_DIR`, and a driver spoke raw JSON-RPC to it. Outside hooks:

1. **Ports**: the factories in `CalibreCoreModule`'s providers were replaced before Nest saw them, so that
   the Content Server, Library resolver, Book text source, text extractor, Outline source reader, text
   cache and regex scanner came back in a timing `Proxy`.
2. **Leaves**: `fetch` (until the body was read), `child_process.spawn` (until `close`) and the
   transport clock's `sleep` (the pause before a retry).
3. **Attribution** by `AsyncLocalStorage` opened in `ServerLog.withCall`, not by time window as in section
   4, so overlapping calls keep their own steps.

"Other" is wall time minus the union of the leaf steps, so parallel steps are not counted twice.
Other agent sessions worked on the machine at the same time: the 1-minute load average was between 7 and
39 on its 10 cores. The numbers are therefore those of a normal working day, not of an idle machine.

### Where slow calls spend their time (seen)

3 runs, each a new server process and an empty Data directory, one call at a time; median (range).
The share is the median of the three runs' own shares, so it can differ from the ratio of the two medians:
`calibre_search_in_book` had 8.7%, 10.9% and 9.3%.

| Call (real Library)                      | Wall ms          | Content Server HTTP ms (requests) | Converter ms | Text cache ms | Other ms (share) |
| ---------------------------------------- | ---------------- | --------------------------------- | ------------ | ------------- | ---------------- |
| `calibre_search_full_text`, 10 Books     | 3608 (2923–3657) | 3597 (12)                         | –            | –             | 11 (0%)          |
| `calibre_search_full_text`, a phrase     | 3924 (3667–4460) | 3920 (12)                         | –            | –             | 5 (0%)           |
| `calibre_check_metadata`, whole Library  | 2381 (2233–2809) | 2345 (16)                         | –            | –             | 29 (1%)          |
| `calibre_find_duplicates`, whole Library | 2860 (2750–3294) | 2754 (44)                         | –            | –             | 113 (4%)         |
| `calibre_search_in_book`, 170 MB PDF     | 1842 (1684–7281) | 161 (3)                           | 1470         | 10            | 202 (9%)         |
| the same, Book text cached               | 68 (68–85)       | 8 (2)                             | –            | 5             | 57 (82%)         |
| `calibre_read_book`, 219 MB EPUB         | 2141 (2129–4594) | 186 (3)                           | 1781         | 8             | 210 (8%)         |
| `calibre_get_book_outline`, 81 MB EPUB   | 2858 (2855–5674) | 90 (3)                            | 2627         | 6             | 163 (5%)         |
| `calibre_find_isbn`, 14 MB EPUB          | 1727 (1634–3722) | 25 (3)                            | 1688         | –             | 16 (1%)          |
| `calibre_find_books`, every Book         | 90 (64–307)      | 84 (3)                            | –            | –             | 6 (7%)           |

- **Three kinds of waiting explain 90% or more of every call over a second** at the median: Content
  Server HTTP, a converter, the pause before a retry. The server's own code matters only where the
  call is fast anyway.
- **Full-text search is slow because of its snippets**: 10 requests one after another, 214 to 776 ms
  each, against 311 ms for the search itself (one run).
- **The first run's download was the slow one**: 4.8 s for the 170 MB PDF, 4.4 s of it before the first
  byte, against 0.15 s or less in runs 2 and 3. A cache in Calibre or macOS explains it (inferred).

### What makes a tail

- **Full-text searches at the same time (seen, 3 runs).** One search beside three small calls took 3.7,
  4.4 and 4.6 s. Three at once took 9.1 to 9.7 s, 14.0 to 14.8 s and 13.2 to 15.2 s, each: the same requests,
  each answered later. `calibre_find_books` beside three searches took 0.12 to 0.36 s, so not everything waits.
- **A machine with no CPU left (seen once).** With the load average at 39 a minute later, `calibre_get_book`
  took 18.4 s: 7.5 s in one `library-info` request, then one request that hit the 10 s timeout.
  `calibre_search_in_book` failed after 25 s with three timed-out downloads of a 165 MB PDF; at load 28
  the same download took 0.07 s.
- Whether these caused the 14 to 75 s calls of early December is **inferred**: those lines are gone. In
  this week's log 17 of the 50 calls of 1 s or more overlapped another call (counted).

### One slow call as a full tree (seen)

`calibre_search_in_book` on the 170 MB PDF, text not cached, load average 13.9, one run. "Self" is a
step's time outside its children.

```
calibre_search_in_book                      3775.7 ms   self   93.8   (search in the text, rendering)
├─ libraries.resolve              @0.2         1.9
│  └─ http /ajax/library-info     @0.3         1.8
└─ texts.bookText                 @2.2      3680.0      self   52.6   (normalising the text)
   ├─ server.book                 @2.3         3.3
   │  └─ http /ajax/book          @2.3         3.3
   ├─ cache.get (miss)            @5.7         0.2
   ├─ server.formatFile           @6.0       468.8
   │  └─ http /get/PDF, 170 MB    @6.0       468.8
   ├─ extractor.extract           @474.8    2794.0      self  147.3   (writing the temp file)
   │  └─ convert pdftotext        @611.3    2646.7
   ├─ outline.read                @3320.9    349.3      self  285.5   (writing the temp file, parsing)
   │  └─ convert pdftohtml        @3598.4     63.8
   └─ cache.put                   @3670.3     11.8
```

Leaves: 1.8 + 3.3 + 0.2 + 468.8 + 2646.7 + 63.8 + 11.8 = 3196.4 ms. The four "self" values add up to
579.2 ms. Together 3775.6 of 3775.7 ms. The names in brackets are read from the code, not timed apart.
A record of leaves alone states those 579 ms (15%) as one number, `otherMs`.

### The three records on the same calls (seen)

Written by the probe: the first two through the real `formatRecord`; OTLP JSON built by hand in the shape
of the specification, not by an SDK. Bytes per call without the stderr prefix; one call each.

| Call (real Library unless said)           | Line today | Steps in the closing line | `span` line per leaf | `span` line per leaf and port | OTLP JSON, all spans |
| ----------------------------------------- | ---------- | ------------------------- | -------------------- | ----------------------------- | -------------------- |
| `calibre_get_book`, 22 ms                 | 283        | 566                       | + 922 in 5 lines     | + 2391 in 12                  | 3539                 |
| `calibre_search_in_book`, 3775 ms         | 335        | 712                       | + 1256 in 7          | + 2959 in 15                  | 4145                 |
| `calibre_find_duplicates`, 3225 ms        | 389        | 699                       | + 8521 in 44         | + 16 461 in 76                | 22 296               |
| `calibre_find_books`, closed port, 874 ms | 438        | 592                       | + 896 in 5           | + 1345 in 7                   | 2106                 |

| Can it answer …                            | Steps in the closing line       | `span` lines                | OpenTelemetry                                                |
| ------------------------------------------ | ------------------------------- | --------------------------- | ------------------------------------------------------------ |
| which step took the time                   | yes                             | yes, after joining lines    | yes, in a viewer                                             |
| how much no step explains                  | yes, `otherMs`                  | only by computing the union | only by reading the picture                                  |
| slow calls where step X dominates, by `jq` | yes, one `select`               | no, needs a group by `call` | no `jq`-readable file today                                  |
| which of 10 equal requests was slow        | no: count, sum and maximum only | yes                         | yes                                                          |
| a call that never ended (process killed)   | no                              | yes, its finished steps     | only spans already exported                                  |
| New dependencies                           | none                            | none                        | 11 packages, 19.4 MB (section 3)                             |
| Risk to stdout                             | none: the sinks the log has     | none                        | console exporter and diag logger print to stdout (section 3) |

Added to this week's 4992 calls, the steps would cost at most about 1.9 MB (377 bytes, the largest growth
in the table, for each call; inferred).

### The recommended record, literally

Four lines the probe wrote. The Library ID and the query are replaced; the fourth was rendered again from
its recorded steps with the final step names, and has no `load1` because the probe did not record it yet.

```jsonl
{"ts":"2026-12-27T09:03:52.796Z","lvl":"info","msg":"tool call","pid":70222,"tool":"calibre_get_book","call":"aeaa2d45","meta":{"durationMs":22,"isError":false,"textChars":3492,"structuredChars":3517,"libraryId":"<library>","bookIds":[116],"rpcId":3,"otherMs":1,"steps":[{"step":"http /ajax/library-info","at":0,"ms":9,"n":2,"maxMs":6,"bytes":442},{"step":"http /ajax/book","at":3,"ms":7,"bytes":4570},{"step":"http /ajax/search","at":10,"ms":7,"bytes":253},{"step":"http /interface-data/book-metadata","at":16,"ms":5,"bytes":3766}],"args":{"book_id":116}}}
{"ts":"2026-12-27T09:03:56.573Z","lvl":"info","msg":"tool call","pid":70222,"tool":"calibre_search_in_book","call":"81361b80","meta":{"durationMs":3775,"isError":false,"textChars":3268,"structuredChars":3177,"libraryId":"<library>","bookIds":[833],"rpcId":4,"otherMs":579,"steps":[{"step":"http /ajax/library-info","at":0,"ms":2,"bytes":221},{"step":"http /ajax/book","at":2,"ms":3,"bytes":5656},{"step":"text-cache get","at":6,"ms":0},{"step":"http /get/PDF","at":6,"ms":469,"bytes":169578691},{"step":"convert pdftotext","at":611,"ms":2647},{"step":"convert pdftohtml","at":3598,"ms":64},{"step":"text-cache put","at":3670,"ms":12}],"load1":13.9,"args":{"book_id":833,"query":"<query>","mode":"literal","limit":10}}}
{"ts":"2026-12-27T09:04:01.526Z","lvl":"error","msg":"tool call","pid":70258,"tool":"calibre_find_books","call":"95df5cc3","meta":{"durationMs":874,"isError":true,"errorCode":"unreachable","error":"[unreachable] The Content Server at http://127.0.0.1:9 is unreachable. Start Calibre (or calibre-server), check that CALIBRE_MCP_SERVER_URL points at it, then try again.","textChars":169,"rpcId":2,"otherMs":3,"steps":[{"step":"http /ajax/library-info","at":1,"ms":2,"n":3,"maxMs":1,"failed":3},{"step":"wait retry","at":3,"ms":870,"n":2,"maxMs":642}],"load1":12.9,"args":{"query":"<query>","limit":5}}}
{"ts":"2026-12-27T09:01:33.943Z","lvl":"error","msg":"tool call","pid":5699,"tool":"calibre_search_in_book","call":"83e82e30","meta":{"durationMs":25014,"isError":true,"errorCode":"timeout","error":"[timeout] The Content Server at http://127.0.0.1:8080 did not answer in time (3 attempts). Calibre may be busy; try again in a moment.","textChars":134,"libraryId":"<library>","bookIds":[367],"rpcId":4,"otherMs":2,"steps":[{"step":"http /ajax/library-info","at":0,"ms":3,"bytes":221},{"step":"http /ajax/book","at":3,"ms":9,"bytes":3108},{"step":"text-cache get","at":12,"ms":0},{"step":"http /get/PDF","at":13,"ms":24386,"n":3,"maxMs":10001,"failed":3},{"step":"wait retry","at":10014,"ms":614,"n":2,"maxMs":423}],"args":{"book_id":367,"query":"<query>","mode":"literal","limit":10}}}
```

The tree of one call, run on those lines (saved as `examples.jsonl`):

```bash
jq -r 'select(.call=="81361b80") | "\(.tool) \(.meta.durationMs) ms", (.meta.steps[] | "  @\(.at)\t\(.ms) ms\t\(.step)\(if .n then " ×\(.n), max \(.maxMs) ms" else "" end)\(if .failed then ", \(.failed) failed" else "" end)"), "  \t\(.meta.otherMs) ms\tother (this server)"' examples.jsonl
```

```
calibre_search_in_book 3775 ms
  @0	2 ms	http /ajax/library-info
  @2	3 ms	http /ajax/book
  @6	0 ms	text-cache get
  @6	469 ms	http /get/PDF
  @611	2647 ms	convert pdftotext
  @3598	64 ms	convert pdftohtml
  @3670	12 ms	text-cache put
  	579 ms	other (this server)
```

The largest step of every slow or failed call:

```bash
jq -r 'select(.msg=="tool call" and (.meta.isError or .meta.durationMs>=1000)) | [.call,.tool,.meta.durationMs,(.meta.steps+[{step:"other",ms:.meta.otherMs}]|max_by(.ms)|.step,.ms),.meta.load1]|@tsv' examples.jsonl
```

```
81361b80	calibre_search_in_book	3775	convert pdftotext	2647	13.9
95df5cc3	calibre_find_books	874	wait retry	870	12.9
83e82e30	calibre_search_in_book	25014	http /get/PDF	24386
```

### Where steps can be recorded (seen in the probe)

- **Wrapping ports at composition** needs no adapter change, and it named the 579 ms above. It cannot see
  inside a method: 14 requests of one `bookSummaries`, a retry, or, later, waiting for a model against
  running it. For the calls of a second or more it adds rows, not an explanation of the time.
- **Calls inside adapters** see each of those, at few places: one HTTP round trip and the pause before a
  retry (both in `http/transport.ts`, which already holds the log), the callers of `runConverter`, and
  the text cache.
- **Two waits the probe did not call** (read, `main` at `27194c57`): `calibre_lookup_metadata` sleeps 1 s
  between polls of Calibre's lookup job, for up to 50 s a Book (`metadata-download.ts`), and
  `calibre_open_book` waits for the operating system's opener, 10 s at most (`calibre-viewer.ts`).
- **Parallel steps** kept their own call and overlap in time (`calibre_get_book`, two requests at once):
  only a union of intervals adds up, a sum does not.
- **A step that outlives its call**: a call cancelled during a conversion closed at 1201 ms, and the killed
  converter's `close` came about 7 ms later. `runConverter` settles at the abort itself, so a step around
  it ends inside the call; one around `spawn` does not.
- **A queue** (simulated: the Old server's `InferenceQueue` rule, timers for models): two overlapping
  searches each kept their own steps, and the second showed 381 ms of waiting apart from 400 ms of rerank.

### Joining a `tool:eval` case to its lines (seen)

The eval's own client (`connectClient`) was given a `CALIBRE_MCP_DATA_DIR` through its existing `gate`
argument and sent `_meta.traceparent` with one trace id for two calls. Both lines landed in that directory
and carried that `traceId`. So both gaps close in `scripts/`, with no change to the server.

**Confidence:** high for which step takes the time and for the formats (seen on the same calls); medium
for the milliseconds (3 runs, a busy machine, the hooks' overhead not subtracted); low for the cause of
the early December tails.

### What this changes in the other sections

- Answered: section 4 asks which step made the real Library's tails; this section answers it for tails seen now.
- Out of date: the version in _Also found_, item 6. The server now pins SDK 2.6.0; the conclusion stands.
- Confirmed: _Also found_, item 2, for 2705 of 4992 lines.

## Also found: what the ticket states wrongly or misses

1. **"Count per client" cannot be answered from the log.** `client` comes only from the 2026-07-28
   envelope, and it is empty on all 1155 lines, so every call in the log came over a legacy
   connection. Claude Code 2.1.347 does open a 2026-07-28 connection to this server (seen, section 1),
   a fact for the `AGENTS.md` invariant "keep `stdio: { legacy: "serve" }` until the clients we target
   are confirmed to open 2026-07-28 connections"; Claude Desktop and Cowork are not confirmed.
2. **The "real" Server log is mostly the Test library.** `pnpm tool:eval` and `pnpm test-library:call`
   do not set `CALIBRE_MCP_DATA_DIR`, so they write into the default Data directory's log: 797 of 1155
   `tool call` lines name `test-library`. [ADR-0020](../adr/0020-server-log-written-for-agents.md) does not mention it; any count "from real use" has to
   filter on `meta.libraryId`.
3. **Two of the four steps in research item 4 do not exist.** This server has no database read (it
   never opens `metadata.db`; everything goes through the Content Server) and no embedding (no Semantic
   search Slice code on `main`). The steps that exist are Content Server HTTP, a converter run, the Book text cache
   in the Data directory, and in-process text work.
4. **"The id plumbing for traces exists"** holds for reading only: the interceptor parses `traceparent`
   into `traceId` and `parentSpanId` on the closing line; the server creates no span id of its own,
   drops `tracestate` and `baggage` on purpose (`parseTraceparent`'s comment), and has never received a
   valid `traceparent` (section 1).
5. **`durationMs` is the interceptor's time.** It does not include the SDK's argument validation,
   output-schema validation or stdio framing; the wire tap paired requests with responses but recorded
   no time. (#64 replaced the tap with `src/tools/extensions/sdk-rejections.ts`.)
6. **Built-in OpenTelemetry has no way in.** This server pins SDK 2.5.0, which has the `openTelemetry`
   option, but `@nestjs/mcp` 1.0.0, which builds the SDK server, has no option for it (no
   `openTelemetry` string in its `dist/`, checked 2026-12-18).
7. **The Haiku vs Sonnet result is not recorded** in the repository, and the eval as written takes one
   sample per case at the API's default temperature (section 2), so the ticket's "close to Sonnet" cannot
   be checked from HEAD.
8. **Side fact from the timings:** `calibre_find_isbn` runs `ebook-convert` on every call (about 1.3 s
   warm on Book 8); the probe saw no Book text cache read or write for it.

## Sources

Accessed 2026-12-15, except those of section 5, accessed 2026-12-27:

- `@nestjs/mcp` 1.1.0 release notes: https://github.com/nestjs/mcp/releases/tag/1.1.0
- The JS OTLP file exporter, still open: https://github.com/open-telemetry/opentelemetry-js/pull/7228

MCP and SDKs:

- MCP spec 2026-07-28, `_meta`: https://modelcontextprotocol.io/specification/2026-07-28/basic#_meta
  (source `docs/specification/2026-07-28/basic/index.mdx` in modelcontextprotocol/modelcontextprotocol)
- MCP spec 2025-11-25, `_meta`: https://modelcontextprotocol.io/specification/2025-11-25/basic#_meta
- SEP-414: https://modelcontextprotocol.io/community/seps/414-request-meta,
  https://github.com/modelcontextprotocol/modelcontextprotocol/pull/414; implementation issue
  https://github.com/modelcontextprotocol/modelcontextprotocol/issues/2868
- SEP-2028 (draft): https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2028; SEP-2448
  (closed): https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2448
- OpenTelemetry semantic conventions for MCP:
  https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/mcp.md
- TypeScript SDK OpenTelemetry docs:
  https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/advanced/opentelemetry.md; PR
  https://github.com/modelcontextprotocol/typescript-sdk/pull/3115

Claude clients:

- Claude Code monitoring, traces (beta): https://code.claude.com/docs/en/monitoring-usage#traces-beta
- Claude Code environment variables: https://code.claude.com/docs/en/env-vars
- Claude Code CHANGELOG: https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md
- Closed requests: https://github.com/anthropics/claude-code/issues/54010, /54629, /61517, /76391,
  /108638 (the last two are user reports, secondary)
- Cowork OpenTelemetry:
  https://support.claude.com/en/articles/14477985-monitor-claude-cowork-activity-with-opentelemetry

OpenTelemetry and Nest:

- JS 3.x migration guide: https://github.com/open-telemetry/opentelemetry-js/blob/main/doc/3.x/migration-guide.md
- Manual instrumentation: https://opentelemetry.io/docs/languages/js/instrumentation/
- ESM support: https://github.com/open-telemetry/opentelemetry-js/blob/main/doc/esm-support.md
- `DiagConsoleLogger`: `api/src/diag/consoleLogger.ts`; `NodeSDK`/`startNodeSdk`:
  `experimental/packages/opentelemetry-sdk-node/src/sdk.ts`, `start.ts`; `ConsoleSpanExporter`:
  `packages/sdk-trace/src/export/ConsoleSpanExporter.ts`, in https://github.com/open-telemetry/opentelemetry-js
- OTLP File Exporter spec:
  https://github.com/open-telemetry/opentelemetry-specification/blob/main/specification/protocol/file-exporter.md;
  JS PR https://github.com/open-telemetry/opentelemetry-js/pull/7228
- Nest OpenTelemetry: https://docs.nestjs.com/observability/opentelemetry
- Versions and sizes: the npm registry (`npm view <package>`)

Arize Phoenix:

- Terminal and Docker: https://arize.com/docs/phoenix/self-hosting/deployment-options/terminal.md,
  https://arize.com/docs/phoenix/self-hosting/deployment-options/docker.md
- Configuration (ports, storage): https://arize.com/docs/phoenix/self-hosting/configuration.md
- Span kinds: https://arize.com/docs/phoenix/tracing/concepts-tracing/otel-openinference/span-kinds.md
- OTLP ingest route: `src/phoenix/server/api/routers/v1/traces.py` in https://github.com/Arize-ai/phoenix
- `@arizeai/phoenix-otel`: https://arize.com/docs/phoenix/sdk-api-reference/typescript/arizeai-phoenix-otel
- Licence: `LICENSE` in https://github.com/Arize-ai/phoenix; https://pypi.org/project/arize-phoenix/

This repository (`a40fafe8`): `src/tools/pipeline/tool-call.interceptor.ts`,
`src/domain/diagnosis/tool-call.ts`, `src/adapters/log/log-file.ts`, `src/adapters/log/wire-tap.ts` (since removed),
`src/adapters/content-server/http/transport.ts`, `src/adapters/converters/run-converter.ts`,
`src/adapters/storage/file-text-cache.ts`, `scripts/tool-eval.mts`, `scripts/lib/tool-eval/`,
`package.json`, [ADR-0020](../adr/0020-server-log-written-for-agents.md).
