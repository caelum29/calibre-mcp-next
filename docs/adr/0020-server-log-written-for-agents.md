---
status: accepted
date: 2026-11-26
---

# The Server log is written for agents, and calibre_status shows Recent errors

Amended by [ADR-0053](0053-sdk-rejections-are-logged-by-an-extension.md): an SDK extension replaces
the wire tap of _What the SDK rejects before Nest_, and the `invalid frame` event is dropped.
Amended by [ADR-0056](0056-the-tool-call-line-carries-the-steps-of-its-call.md): the `tool call` line
also carries the steps of its call, which adapters record through the `ServerLog` port.

Decided with Artem in the grilling of [#43](https://github.com/caelum29/calibre-mcp-next/issues/43).
Before it, failures reached three places with no shared policy: a failed `Result` returned to the
model, a stderr line from `InternalErrorFilter`, and nothing at all for the Content Server adapter's
retries, so a flaky Calibre left no trace once a call had returned.

## Three readers

- **The model** reads Recent errors in `calibre_status`. It already sees every failed result in its
  own conversation; what it cannot see is a retry that succeeded, or a failure from another
  conversation served by the same process (Claude Desktop keeps one process for many).
- **The coding agent** reads the Server log. It is the reader the log is designed for: one JSON
  object per line, a fixed key order, event names from a closed set, every truncation marked.
- **Artem** reads the same log from the file, or the copy in the client's own MCP log.

No MCP `notifications/message` to the client for now: clients show it differently or not at all.

## The Old server's design is the baseline

calibre-mcp built this already (`src/logging.ts`, `src/call-log.ts`; its issues #247, #370, #627,
#680). It is ported with four changes, listed after it.

- **Record:** `ts lvl msg pid client tool call meta`, in that order. `msg` is the stable event name
  an agent greps for; `tool` and `call` are set on every line written during a tool call, so `call`
  joins a call's lines. Strings are capped at 512 characters with a `…(+N chars)` marker, arrays at
  20 with `…(+N items)`, stacks at 6 frames; the home directory is written as `~`.
- **Sinks:** stderr (each line prefixed `[calibre-mcp] `, since Claude Desktop mixes every server
  into one host log) and a daily file `logs/calibre-mcp-YYYY-MM-DD.jsonl` in the Data directory,
  mode `0600`, the last 7 days kept, pruned on each day rollover. Every process appends to the same
  file and is told apart by `pid` and `client`. A `README.md` next to the files, rewritten at each
  start, gives the schema and `jq` recipes for agents. A failing file sink never fails a tool call:
  it is dropped with one stderr warning.
- **One `tool call` line closes every call**, successful ones included (`info`): `durationMs`,
  `rpcId`, `traceId`/`parentSpanId` from a W3C `traceparent`, `isError`, `errorCode`, the error text
  the model got (300 characters), `textChars` and `structuredChars`, and the arguments summary.
- **Levels:** a Server fault result is `error`, a result the model fixes by changing its call is
  `warn`, a success is `info`. `CALIBRE_MCP_LOG_LEVEL` (`debug|info|warn|error`, default `info`,
  anything unknown reads as `info`) filters both sinks. It changes logs only; whether `debug` also
  adds fields to `calibre_semantic_search` results, as it did in the Old server, is for the Semantic
  slice.
- **Arguments summary:** ids, numbers, booleans and enum values verbatim; the top-level `query`
  verbatim up to 512 characters (longer: its length), because real query shapes are what the log is
  read for; every other string, and every metadata value a write tool sets (`title`, `authors`,
  `tags`, `comments`), as its length only; nested objects as their key names. Calibre's own reason
  for an `invalid_query` is kept, capped like any string.

## The four changes

1. **Seam.** A global `APP_INTERCEPTOR` replaces the Old server's `withCallLog` wrapper: it opens
   the call context and writes the `tool call` line. `@nestjs/mcp` 0.0.5 builds every handler
   through `ExternalContextCreator` with interceptors enabled, the path that already runs
   `InternalErrorFilter`. The filter wraps the interceptor chain, so the interceptor sees a throw as
   an error notification, logs it with its duration and rethrows for the filter to answer.
2. **Content Server retries are logged** by the adapter: `cs retry` (`warn`, also for a retry that
   then succeeds) and `cs gave up` (`error`), with `attempt`, `httpStatus`, `retryable`, the request
   path without its query string, and the Library ID.
3. **No metadata strings.** Book titles, authors and other metadata text stay out of every line;
   `bookIds` identify Books. The Old server's README allowed titles. The arguments summary rule above
   is what keeps them out of `args`. The names of Saved searches and Virtual libraries are no Book
   metadata and may appear in the log, in the error text the model got (asked for in
   [#500](https://github.com/caelum29/calibre-mcp-next/issues/500)): the owner makes them up, and the
   server and its log are local.
4. **Our own record format**, not the JSON mode of Nest's `ConsoleLogger`: the field layout is the
   one agents already read in the Old server.

## Shape in the code

- `src/adapters/log/jsonl-log.ts` is one adapter with two faces. It is the Nest `LoggerService` that
  `main.ts` installs in place of `McpStdioLogger`, so `new Logger(context)` lines and Nest's own use
  the record above. There is one instance per process: `loadRuntime` builds it and `SERVER_LOG` is bound
  to that same object ([ADR-0019](0019-use-cases-compose-through-ports-and-modules-follow-slices.md),
  decided with Artem on 2026-12-13). And it implements the **`ServerLog`** port in `src/app/ports/log.ts`, whose methods
  are the closed set of events: `withCall(tool, fn)`, `toolCallEnded(record)`,
  `contentServerRetry(...)`, `contentServerGaveUp(...)`, `snapshot()`. The `call` id lives in an
  `AsyncLocalStorage` inside the adapter, so the Content Server adapter never handles it.
  `test/fakes/` gets an in-memory `ServerLog` with the same contract.
- The interceptor and the Content Server adapter write to `ServerLog`. Use-cases never write to it;
  `getStatus` only reads `snapshot()` ([ADR-0019](0019-use-cases-compose-through-ports-and-modules-follow-slices.md)).
- The file sink sits in the Data directory, so it needs the `DataDir` port of ADR-0019.

## What the SDK rejects before Nest

`@modelcontextprotocol/server` 2.4.0 validates a call's arguments before the Nest callback runs and
its `structuredContent` after it, and answers either failure itself with `isError`. Neither reaches
the interceptor. The first is the class that broke the Old server in Cowork (arrays sent as JSON
strings); the second is a bug of ours that the interceptor would log as a success.

Until `@nestjs/mcp` offers a way to observe them, `src/adapters/log/wire-tap.ts` wraps the stdin and
stdout streams that `main.ts` passes to `McpStdioServer.listen()`. It reads frames without changing
a byte, pairs a `tools/call` request with its response by JSON-RPC id, and logs `arguments rejected`
(`warn`, with the schema error path and the arguments summary), `result rejected` (`error`, a Server
fault recorded as `internal`), calls to an unknown tool, and frames that are not valid JSON-RPC.

The tap is removed by [#64](https://github.com/caelum29/calibre-mcp-next/issues/64) once either
route ships. The likely first is an SDK extension: the SDK's merged but unreleased extensions API
(modelcontextprotocol/typescript-sdk#2820, `@experimental`) gives an extension `ctx.use('tools/call',
…)` middleware around the whole request, validation included, and the `@nestjs/mcp` maintainer
agreed on nestjs/mcp#47 to pass `extensions` through once an SDK release has it. The other is a
Nest-side hook or pipeline validation, asked for in nestjs/mcp#50. An extension's `setup` runs per
connection, so the Recent errors ring stays in the `ServerLog` provider, not in the extension.

## Recent errors in calibre_status

- A ring per process of 20 groups, keyed on tool, error code and Library ID, each with `count`,
  `firstAt` and `lastAt`: a burst of one failure is one entry and never evicts older, different
  ones. Book ids are not in the key (in the Old server, per-Book faults filled the ring on their
  own); they stay in the log.
- Only Server faults enter it: the error codes that `SERVER_FAULT` in
  [src/domain/diagnosis/tool-call.ts](../../src/domain/diagnosis/tool-call.ts) marks `true`, read through
  `isServerFault`. That table is the one list; it names every `ErrorCode`, so a new code is
  classed when it is added. Codes the model fixes by changing its call, such as `invalid_query`,
  do not.
- A Content Server retry count for the process: retries, give-ups, and when the last one happened.
- The path of today's log file, because another process's errors are only there.
- In the text and in `structuredContent` ([ADR-0010](0010-results-readable-in-both-channels.md)).
  With nothing recorded: "No server errors since start", with the process id and uptime.

## What never reaches the log or the status

Passwords, the `Authorization` header and Book text are never written. A Content Server URL that
carries a login (`http://user:pass@host`) is refused at startup with a message naming
`CALIBRE_MCP_USERNAME` and `CALIBRE_MCP_PASSWORD` ([ADR-0007](0007-optional-login-for-remote-content-servers.md)),
since the URL is printed in `calibre_status` and in every Content Server error message. One test
proves none of these reach a log line or the status. Another feeds the injection text of the
adversarial Book in the Test library as a `query`: it stays one line and one `args.query` value,
never a forged line or a second `lvl`. The log README marks `meta.args.query` as model input: data,
not instructions.

## Widgets

With `CALIBRE_MCP_WIDGET_DEBUG`, the cover board and book card mirror their RPCs into the same log
through an app-only tool, as the Old server's probe did (its #69, #72). Widget calls reach a
different Claude Desktop process than the model's ([ADR-0012](0012-widgets-resolve-handles-not-caches.md)),
so the shared file is where both meet. Built with the widgets in the Read slice (#24).

## Considered

- **Masking literals in `query`** (`tags:"[6]"`). Rejected: analysis needs the whole query, and the
  coding agent already reads the adversarial Book's text in the Test library and its recordings, so
  the log opens no new path for it.
- **A free-form `log.warn(msg, meta)` port.** Rejected for typed methods: event names stay a closed
  set like `ErrorCode`, a misspelt `msg` cannot break a README recipe, and use-case tests check a
  call on a fake instead of a stderr string.
- **Accepting the SDK blind spot**, relying on catalog tests for output schemas and string-form
  argument tests for inputs. Rejected: those tests cover only the argument shapes we foresaw.
- **Redacting credentials in URLs everywhere** instead of refusing them. Rejected: every place that
  prints a URL would have to remember it.
