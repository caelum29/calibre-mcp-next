# Traces for tool calls: facts for the grilling round

Status: research note, 2026-12-15, for [#663](https://github.com/caelum29/calibre-mcp-next/issues/663)
(grill: traces for tool calls on top of the Server log). No ADR yet; it gathers the ticket's "To
research" list and decides nothing. Basis: `main` at `a40fafe8`, Node 24.15.0, macOS, Calibre 9.20.0,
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

All accessed 2026-12-15.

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
