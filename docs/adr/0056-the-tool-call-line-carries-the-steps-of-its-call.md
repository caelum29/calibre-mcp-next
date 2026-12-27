---
status: accepted
date: 2026-12-27
---

# The `tool call` line carries the steps of its call

Decided with Artem on 2026-12-27, for
[#663](https://github.com/caelum29/calibre-mcp-next/issues/663) (traces for tool calls). Amends
[ADR-0020](0020-server-log-written-for-agents.md), _One `tool call` line closes every call_. The
measurements are in [the research note](../research/tracing-for-tool-calls.md), section 5. The step names
`wait lookup` and `open link` were added with Artem the same day, after a review found those two waits.

ADR-0020's closing line says how long a call took, not what it waited for. On the real Library three
kinds of waiting explain 90% or more of each measured call over a second, at the median of 3 runs: Content
Server HTTP, a converter, the pause before a retry. Nobody but this server can name them: no client sends a
trace context over stdio as far as seen, and the model's own steps never reach a server.

## Decision

**A step is one wait on something outside this server's own code, and the `tool call` line lists the
steps of its call.** There is no new event, file, switch or dependency.

### The record

`meta` of the `tool call` line gains three fields, before `args`:

- `otherMs`: the wall time no step covers, which is this server's own code. Always there, so a cost
  nobody named is a number and not a silence.
- `steps`: one entry per step name, in order of first start: `step`, `at` (first start, ms from the
  call's start), `ms` (time during which at least one of them ran), and only when they say something `n`
  and `maxMs` (more than one), `bytes`, `items`, `failed` and `open` (still running when the call closed).
- `load1`: the machine's 1-minute load average, only on a call of 1 s or more or a failed one, and not
  where the platform has none. It tells a slow Calibre from a Mac with no CPU left.

```jsonl
{"ts":"2026-12-27T09:03:56.573Z","lvl":"info","msg":"tool call","pid":70222,"tool":"calibre_search_in_book","call":"81361b80","meta":{"durationMs":3775,"isError":false,"textChars":3268,"structuredChars":3177,"libraryId":"<library>","bookIds":[833],"rpcId":4,"otherMs":579,"steps":[{"step":"http /ajax/library-info","at":0,"ms":2,"bytes":221},{"step":"http /ajax/book","at":2,"ms":3,"bytes":5656},{"step":"text-cache get","at":6,"ms":0},{"step":"http /get/PDF","at":6,"ms":469,"bytes":169578691},{"step":"convert pdftotext","at":611,"ms":2647},{"step":"convert pdftohtml","at":3598,"ms":64},{"step":"text-cache put","at":3670,"ms":12}],"load1":13.9,"args":{"book_id":833,"query":"<query>","mode":"literal","limit":10}}}
```

`ms` and `otherMs` come from the union of the intervals: `calibre_get_book` sends requests at once, and
a sum would pass the wall time. Steps with different names can still overlap, so `at` shows it.

### Step names

A closed set, typed in the port: a kind, then what it waits on.

| Kind         | Steps                                                                                                                                                          | From     |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `http`       | The route, from a fixed list of those this server calls: `/get/PDF`, `/cdb/cmd/annotations`. Never a path as sent: ids, item values and file names stand in it | now      |
| `convert`    | The program: `pdftotext`, `pdftohtml`, `pdfinfo`, `ebook-convert`                                                                                              | now      |
| `text-cache` | `get`, `put`                                                                                                                                                   | now      |
| `wait`       | `retry`, and `lookup`, the pause between two polls of Calibre's metadata lookup job                                                                            | now      |
| `open`       | `link`: the operating system's opener, handed a `calibre://` link                                                                                              | now      |
| `wait`       | `embed`, `rerank`: the time in a model's queue                                                                                                                 | Semantic |
| `load`       | `embedder`, `reranker`: the time this call waited for a model to load, whichever call started it                                                               | Semantic |
| `embed`      | The query's embedding                                                                                                                                          | Semantic |
| `index`      | `vector`, `keyword`                                                                                                                                            | Semantic |
| `rerank`     | The cross-encoder, with `items` = the pairs scored                                                                                                             | Semantic |

The Semantic search Slice ([#840](https://github.com/caelum29/calibre-mcp-next/issues/840), its map) adds
names, not fields. Waiting and running are two steps because the Old server's reranker runs one call at a
time: without them, a search stuck behind another looks like a slow model.

### Where a step is recorded

- **`ServerLog` gains `step(name, fn, facts?)`**: it runs `fn`, times it, rethrows what `fn` throws and
  counts it as `failed`; `facts` reads `bytes`, `items` and `failed` from the value, since expected
  failures are `Result` values ([ADR-0016](0016-expected-failures-are-result-values.md)). Outside a call
  it only runs `fn`.
- **Adapters call it, around the wait itself**: the round trip and the retry pause in
  `http/transport.ts`, the pause between lookup polls in `metadata-download.ts`, each `runConverter`, the text
  cache's `get` and `put`, the opener in `calibre-viewer.ts`; later the model and Index
  adapters. ADR-0020's rule stands: use-cases never write the log, and the call's id stays in the log
  adapter's `AsyncLocalStorage`.
- **Steps are leaves.** One step never holds another, so there are no ids or parents; the kind groups them.
- **Running totals, not a list**: the adapter keeps one entry per name, so a long call does not grow memory.
- **A step still running when its call closes** is written with `open` and the time so far. What it does
  afterwards is not recorded.

### Always, for every call

Steps are written for every call, at the level the closing line has today. The largest growth measured is
377 bytes a call, which makes at most about 1.9 MB on a week of 4992 calls (2.2 MB today). A threshold
would save that and lose the normal case a slow call is compared with. How long the
log is kept is not decided here: it stays at ADR-0020's 7 days.

### Who reads it

An agent reads the tree of one call, and the largest step of each slow call, with two `jq` recipes that
go into the log's README; both ran on the note's examples. `calibre_status` does not change here: it already
names the log file, and the model cannot act on a timing.

## Considered options

- **A `span` line per step.** It names which of ten equal requests was slow, and survives a killed
  process. Rejected: `calibre_find_duplicates` takes 44 lines and 8.5 KB instead of 310 bytes, and every
  question needs lines joined by `call` first.
- **`span` lines for slow and failed calls only.** Little volume, two records for one fact. `n`, `maxMs`
  and `failed` answered every slow call measured. To be added if a real case needs the single request.
- **OpenTelemetry behind a switch.** Rejected for now: 11 packages and 19.4 MB, a console exporter and a
  diagnostic logger that print to stdout, no released file exporter for JS, no client context to join and
  no viewer in use. `step` is the seam a second adapter would implement.
- **Wrapping ports at composition**, as the Old server's `search-timings.ts` does. It touches no adapter
  and splits `otherMs` further. Rejected: it cannot see inside a method, so 14 requests, a retry, or a
  model's queue and its run are one number.
- **Steps for this server's own code** (normalising, parsing, temp files). Not worth building now: 9% or
  less of the slow calls at the median. `otherMs` shows when that changes.
- **Only a duration per kind** (`httpMs`, `convertMs`). Smaller, but it hides which route.

## Consequences

- The closing line grows from about 0.3 to 0.7 KB.
- A new adapter that waits on something outside the process records a step, or its time lands in `otherMs`.
- Reading the files a user names, as `calibre_add_books` does, is no step: a slow network folder shows in
  `otherMs`.
- Time in a step includes time the event loop was busy with another call.
- A killed process leaves no closing line, so no steps, as today.
