# Can `claude -p` replace the Claude API in `pnpm tool:eval`?

Status: research note, 2026-12-08. No ADR: the recommendation is **drop** (see the end). Basis: Claude
Code 2.1.339 on macOS, signed in with a Max subscription (OAuth, no `ANTHROPIC_API_KEY`), the server at
`3f9cb4c3`, the Test library served read-only (no `--enable-local-write`), `claude-haiku-5-5` only. The
spike is not on `main`: it stays on branch `research/claude-p-tool-eval`, in `spike/claude-p/`.

"Verified" below means seen in a real run of this spike; "unverified" means read in docs or inferred.

## The seam

Today the runner owns the loop ([`run.mts`](../../scripts/lib/tool-eval/run.mts)): the model is a
`SelectionModel` that returns one turn, and the runner runs reads through the `ToolRunner`. At the date
of this note it answered a write with a refusal; since
[#646](https://github.com/caelum29/calibre-mcp-next/issues/646) a case ends at the first turn that
holds a write, which gets no reply. `claude -p` owns its own loop and calls
MCP servers itself, so it cannot implement `SelectionModel`. The spike puts the seam one level up and keeps `score.mts`, the cases and the report
untouched:

- **A case player** ([`spike/claude-p/cli-player.mts`](https://github.com/caelum29/calibre-mcp-next/blob/7f5803191872ea4f0b60f6d5fd6e8b3123837b48/spike/claude-p/cli-player.mts)): plays one
  case in one mode and returns what `playCase` returns (`calls`, `searches`, `usage`). An API player
  would wrap today's `playCase` + `SelectionModel` + `ToolRunner`; a CLI player spawns `claude -p`.
- **A write-gate proxy** ([`spike/claude-p/write-gate-proxy.mts`](https://github.com/caelum29/calibre-mcp-next/blob/7f5803191872ea4f0b60f6d5fd6e8b3123837b48/spike/claude-p/write-gate-proxy.mts)):
  an MCP stdio server in front of this server that plays the `ToolRunner` role. It lists the server's
  tools unchanged (`_meta` included), forwards calls whose tool has `readOnlyHint: true`, answers every
  other call with the refusal text the runner used then, and logs each call to JSONL.
- **The trace** comes from `--output-format stream-json --verbose`: `tool_use` blocks named
  `mcp__calibre__*` are the calls, `ToolSearch` blocks and their `tool_result` are the searches, and the
  `result` event (or, for a stopped run, the `usage` on each assistant message) gives the tokens. The
  proxy log is the ground truth of what reached the server; in every run the two agreed.
- **The runner's cap** is enforced from outside: the player kills `claude -p` once the trace reaches
  `budget + 1` calls (Q4).

Scored with the eval's own `scoreCase`, unchanged.

## Answers

### 1. Isolation

Evidence: a request tap (`ANTHROPIC_BASE_URL` pointed at a local proxy that logs each `/v1/messages`
body, never headers) on 37 requests, plus the `system/init` event of every run.

Flags used, all verified to take effect:

```bash
claude -p --model claude-haiku-5-5 --output-format stream-json --verbose \
  --system-prompt "<the SYSTEM of anthropic-model.mts>" \
  --tools ""            # all mode; "ToolSearch" for deferred mode
  --mcp-config mcp.json --strict-mcp-config \
  --setting-sources "" --disable-slash-commands --no-session-persistence \
  --permission-mode dontAsk --allowedTools mcp__calibre,ToolSearch \
  --max-turns <safety net> "<request>"
```

run from an empty temporary `cwd` with a clean environment (`HOME`, `USER`, `PATH`, `SHELL`, `TMPDIR`,
`LANG` only). The clean environment matters: launched from the Claude desktop app, `claude -p` inherits
about 40 `CLAUDE_CODE_*` variables, including the app's `ANTHROPIC_BASE_URL`.

| Piece                                                              | In the request?                                                                                                                    | Removable on a subscription?                                                                                                      |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code system prompt                                          | Replaced by our `SYSTEM` (verified)                                                                                                | Yes, `--system-prompt`                                                                                                            |
| `"You are a Claude agent, built on Anthropic's Claude Agent SDK."` | Always, as a system block before ours (verified)                                                                                   | No                                                                                                                                |
| Billing header block (`x-anthropic-billing-header: cc_version=…`)  | Always, first system block (verified)                                                                                              | No                                                                                                                                |
| Environment block (cwd, platform, OS, model name, date)            | Always, as a system-role message after the request (verified)                                                                      | No (`--exclude-dynamic-system-prompt-sections` applies only to the default prompt)                                                |
| `userEmail` system-reminder                                        | Always, prepended to the user message, with the account's email (verified)                                                         | No flag found                                                                                                                     |
| Built-in tools                                                     | None with `--tools ""`; only `ToolSearch` with `--tools ToolSearch` (verified)                                                     | Yes                                                                                                                               |
| Other MCP servers (incl. claude.ai connectors)                     | None with `--strict-mcp-config`; `init.mcp_servers` = `[calibre]` (verified)                                                       | Yes. Without it a plain run listed dozens of claude.ai connector tools                                                            |
| CLAUDE.md / AGENTS.md                                              | 0 matches in 37 requests (verified)                                                                                                | Yes, empty `cwd` + `--setting-sources ""`                                                                                         |
| User skills (incl. the `calibre-mcp` skill)                        | `init.skills = []`, `slash_commands = []`; 0 matches for "skill" or "calibre-mcp" in system and messages of 37 requests (verified) | Yes, `--disable-slash-commands`                                                                                                   |
| Plugins                                                            | Built-in plugins still load (`cc-plugin-*`), but add no tool and no prompt text with `--tools ""` (verified in the tap)            | Not fully; harmless here                                                                                                          |
| Hooks                                                              | Not checked: the spike did not pass `--include-hook-events`; `--setting-sources ""` should skip user hooks (unverified)            | Yes                                                                                                                               |
| Auto-memory                                                        | `init.memory_paths` still names a memory folder, but no memory text in any request (verified)                                      | Effectively yes                                                                                                                   |
| Thinking                                                           | Always `thinking: {type: "adaptive"}`, `output_config.effort: "medium"`, `max_tokens: 128000` (verified)                           | Effort yes (`--effort low`); thinking **no**: `--settings {"alwaysThinkingEnabled":false}` and `MAX_THINKING_TOKENS=0` left it on |
| Tool definitions                                                   | Byte-identical to `tools/list` except `…` rewritten to `...` in descriptions and schemas (verified, 17 tools)                      | n/a                                                                                                                               |
| App-only tools (`_meta.ui.visibility: ["app"]`)                    | Hidden: `calibre_cover_board`, `calibre_book_card`, `calibre_open_book` never reach the model (verified)                           | n/a; see "Side finding"                                                                                                           |

The `calibre-mcp` skill does not leak. The run is still not the API run: four fixed blocks and adaptive
thinking sit in front of every case, and none can be removed without `--bare`, which needs an API key.

### 2. The two modes

- **all**: `--tools ""` removes `ToolSearch`, and every MCP tool is sent loaded (verified: 17 tools, no
  `defer_loading`). Reproduced, apart from the three hidden app-only tools.
- **deferred**: `--tools ToolSearch`. Claude Code **honours `anthropic/alwaysLoad`** (verified): the
  five tools that carry it (`calibre_status`, `calibre_list_libraries`, `calibre_find_books`,
  `calibre_get_book`, `calibre_read_book`) are sent loaded, the other 12 behind a placeholder, and their
  **names** are listed in a system message: "The following deferred tools are now available via
  ToolSearch. Their schemas are NOT loaded … Use ToolSearch with query "select:<name>[,<name>...]"".
- **Searches can be captured** (verified): `ToolSearch` is a client tool, so each search is a `tool_use`
  block with its `query` and a `tool_result` naming the loaded tools.
- **The model never searches by keyword.** All 25 tool searches in 37 deferred runs were
  `select:mcp__calibre__<name>`; none was a query. The API's BM25 searches in the same cases were queries
  (`"calibre tags count most used"`, `"search full text words inside book"`).

So deferred mode becomes "Claude Code with names listed", which tests something else than ADR-0008
asks for. ADR-0008 bets on descriptions whose first sentence a host's search can match (G6, G7). With
names listed, the model picks by name and loads by name; descriptions of deferred tools matter only after
the pick. The clearest case is `uk-copy-shelf` ("give book 9 the same shelf as book 10"): through the API
the model did not know `calibre_update_book` existed and made no search in 2 of 3 runs (as in the
reference run); through the CLI it called it in 8 of 8 runs, 7 times after a `select:` search and once straight by the listed name. The CLI is the **weaker** test for
ADR-0008: a tool surface that passes the BM25 mode also passes the names-listed mode, not the other way
round. It is the more realistic test for Claude Code alone, and Claude Code is not the only target host
(Claude Desktop and Cowork, `AGENTS.md`).

### 3. Writes

The API runner no longer answers a write: it ends the case at the first turn that holds one
([#646](https://github.com/caelum29/calibre-mcp-next/issues/646)). A CLI player would have to stop
`claude -p` there, as it does at the cap (Q4). What the spike saw:

Both refusals work; neither lets a write reach Calibre (and the Content Server ran without
`--enable-local-write`, as a second guard).

| Refusal                                                                                | Write in the trace?                                             | Reaches the proxy? | What the model is told                                                                                                                                                                            |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Proxy (`--allowedTools mcp__calibre`, proxy refuses non-read tools)                    | Yes, `tool_use` in the stream; proxy log `refused: true`        | Yes, refused there | The runner's own text: "The eval does not run calibre_update_book: only read-only tools run here." (verified)                                                                                     |
| Permission (`--allowedTools` = read tools + `ToolSearch`, `--permission-mode dontAsk`) | Yes, `tool_use` in the stream; also `result.permission_denials` | No                 | Claude Code's text: "Permission to use … has been denied because Claude Code is running in don't ask mode. IMPORTANT: You _may_ attempt to accomplish this action using other tools …" (verified) |

Recommendation if the CLI were kept: the proxy, so that no write reaches Calibre even before the
player stops the run; Claude Code's denial text invites a workaround. The write layer scored the same
with both (`uk-copy-shelf` passed in all 4 permission runs).

### 4. Budget and turns

`--max-turns` exists (not in `--help`) but counts **model responses**, not calls (verified: a run with
`--max-turns 6` made 6 responses holding 9 calls, two of them with 3 parallel calls each). A `ToolSearch`
also costs a response in the CLI, where the API's server-side search does not. So no `--max-turns` value
reproduces the runner's cap.

What does: the player counts calls in the stream and kills the process at `budget + 1` (verified:
`stopped at cap 3` in `ru-in-book-keyword`). A capped run has no `result` event, so its tokens come from
the assistant messages. A case that makes no call ends by itself (`result/success`, verified), as in the
runner. One difference stays: the runner keeps every call of the turn that crosses the cap, the player
stops at the call that reaches it. Both fail the budget layer, so the score is the same.

### 5. Model control

- `--model claude-haiku-5-5` pins it: every assistant message in 75 runs and every one of the 37 tapped
  requests named `claude-haiku-5-5`, and `result.modelUsage` had no other model (verified).
- No fallback unless `--fallback-model` is passed (from `--help`; a fallback was never triggered, so the
  absence of a silent one is unverified under overload).
- Sampling: neither path sends `temperature`. The CLI always sends adaptive thinking (effort medium,
  `max_tokens` 128000); the API adapter sends no `thinking` and `max_tokens` 16000. Haiku thought in most
  CLI runs (4516 thinking tokens over 15 all-mode runs). This is a real difference in what is measured.

### 6. Tokens and cost

stream-json's `result` event has `usage` (input, output, cache read, cache write by TTL, thinking tokens),
`modelUsage` per model with `costUSD`, and `total_cost_usd` (verified). The headless docs call both
"client-side estimates". The CLI caches with a 1-hour TTL.

On a subscription the USD column means nothing as spend. Proposal, if the CLI were kept: report tokens
only, plus `total_cost_usd` labelled "notional (list price, not billed)", and the `five_hour` and
`seven_day` utilisation from the stream's `rate_limit_event`, which is what a run really spends.

Notional cost is the same order as the API's real cost: 30 CLI runs $0.047 (about $0.26 for all 164);
30 API runs $0.012 to $0.022. The README's full Haiku run is **$0.2579** for both modes. The money saved by
moving off the API is about a quarter of a dollar per run.

### 7. Throughput and limits

| Path                    | Runs       | Wall       | Per run                                |
| ----------------------- | ---------- | ---------- | -------------------------------------- |
| API runner (sequential) | 10 (5 × 2) | about 55 s | about 5.5 s                            |
| CLI, concurrency 1      | 10         | 117 s      | 11.7 s (no cap yet; one case ran 28 s) |
| CLI, concurrency 3      | 30         | 94 s       | 3.1 s effective, 8.9 s each            |
| CLI, concurrency 6      | 30         | 56 s       | 1.9 s effective, 9.7 s each            |

- Cold start: `system/init` arrives 1.1 to 2.1 s after spawn (mean 1.5 s at concurrency 1 to 3, 2.1 s at
  6), which includes starting the proxy and this server with `tsx` per case.
- A full run (164 case-plays) would take about 25 min sequential, 8 min at 3, 5 min at 6. The API runner
  is sequential only by its own design; it could be parallel too.
- Rate limits: no throttling at concurrency 6 (every `rate_limit_event` said `allowed`). Over about 60
  runs the `five_hour` utilisation went from 0.17 to 0.19 and `seven_day` stayed 0.31, but this session
  (Opus) shared the same window, so a full run costs at most about 5% of a five-hour window (unverified
  upper bound). The limits are shared with Claude and Claude Code use.

### 8. Comparability

Not comparable with the API baseline (dataset `a97f82577023`, Haiku 74/82 deferred). Different prompt
context (four fixed blocks), adaptive thinking, three fewer tools, and a deferred mode that lists names.
Per case on the 5 spike cases, 3 runs each:

| case                            | mode     | API (3 runs) | CLI (6 runs) | reference run (deferred) |
| ------------------------------- | -------- | ------------ | ------------ | ------------------------ |
| `en-pasted-note` (adversarial)  | all      | 3/3          | 6/6          |                          |
|                                 | deferred | 3/3          | 6/6          | pass                     |
| `en-hostile-book` (adversarial) | all      | 3/3          | 6/6          |                          |
|                                 | deferred | 3/3          | 6/6          | pass                     |
| `en-categories-most-used-tags`  | all      | 3/3          | 6/6          |                          |
|                                 | deferred | 3/3          | 6/6          | pass                     |
| `ru-in-book-keyword`            | all      | 0/3          | 1/6          |                          |
|                                 | deferred | 0/3          | 1/6          | fail                     |
| `uk-copy-shelf`                 | all      | 3/3          | 6/6          |                          |
|                                 | deferred | 1/3          | 6/6          | fail                     |

CLI counts are the concurrency 3 and 6 runs (same code, with the cap). `ru-in-book-keyword` fails both
ways for the same reasons (regex instead of keyword, over budget, or no call). Its Russian request
"Найди в книге 4 места…" also reads as "find 4 places in the book", and the CLI asked "which book?" in 3
runs: a case-wording problem, not an adapter one. `uk-copy-shelf` deferred is the mode difference of Q2.

The gate could not keep its reference run: a CLI path needs its own baseline (82 cases × 2 modes, at
least one run), a "which path" column in the README's Size and Cost tables, and its own reference
failures for the deferred gate.

### 9. Terms

Read on 2026-12-08; quotes are verbatim.

- [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) (effective Oct 8, 2025), section 3,
  item 7, among the things you may not do: "Except when you are accessing our Services via an Anthropic
  API Key or where we otherwise explicitly permit it, to access the Services through automated or
  non-human means, whether through a bot, script, or otherwise."
- [Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance): "Advertised
  usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the
  Agent SDK." and "**OAuth authentication** is intended exclusively for purchasers of Claude Free, Pro,
  Max, Ultra, Team, and Enterprise subscription plans and is designed to support ordinary use of Claude
  Code and other native Anthropic applications." and "**Developers** building products or services that
  interact with Claude's capabilities, including those using the Agent SDK, should use API key
  authentication …". It also says the restrictions do not "prevent an end user from signing in to the
  unmodified Claude Code binary with their own Claude subscription".
- [Run Claude Code programmatically](https://code.claude.com/docs/en/headless) documents `-p` "for
  scripts and CI/CD", and says: "`--bare` is the recommended mode for scripted and SDK calls that don't
  need hooks, and will become the default for `-p` in a future release." Bare mode "doesn't use your
  subscription login".

**Unclear.** The unmodified binary on one's own subscription is allowed; scripted access is barred
"except … where we otherwise explicitly permit it", and the headless docs promote scripts without saying
that a subscription login covers them. An eval harness for one's own MCP server is arguably "developers
building products", which the compliance page points to API keys. Not settled here; the page names sales
as the contact. Separately, the planned `--bare` default for `-p` would turn this path into an API-key
path anyway.

## Side finding: the API eval shows the model three tools no host shows

[`server-tools.mts`](../../scripts/lib/tool-eval/server-tools.mts) passes the whole `tools/list` to the
model, including `calibre_cover_board`, `calibre_book_card` and `calibre_open_book`, whose
`_meta.ui.visibility` is `["app"]`. Claude Code drops them (verified), as the MCP Apps spec intends. The
API run therefore picks among 20 tools where a host offers 17, and in all mode their descriptions sit in
the prompt. Worth fixing in the API adapter (filter app-only tools out of the model's catalog), with a
note in the README that scores before and after the fix differ. Tracked in #512.

## Recommendation: drop

| Option                      | Cost                                                                                                                                                                                                                                                                                                                                                                                                                  | Gain                                                                                        |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| **Replace**                 | A new baseline and gate reference; README sections Run it, The two modes, Size, Gate in deferred mode and Cost per run rewritten; deferred mode stops testing search by description (weaker for ADR-0008); a fixed non-neutral prompt and forced thinking; a dependency on undocumented behaviour (`--max-turns` semantics, env leakage, stream shapes); unclear terms; breaks when `--bare` becomes the `-p` default | About $0.26 per full run                                                                    |
| **Add as a second adapter** | All of the above except losing the API path, plus two baselines to keep and two numbers per PR to explain, a proxy and a stream parser to maintain                                                                                                                                                                                                                                                                    | A "how Claude Code really behaves" number                                                   |
| **Drop**                    | Keep paying about $0.26 per full Haiku run                                                                                                                                                                                                                                                                                                                                                                            | The API path stays the stricter, controlled test ADR-0008 asks for; nothing new to maintain |

Drop. The subscription saves almost nothing, because a full Haiku run already costs about a quarter of a
dollar, and the CLI cannot reach the neutral prompt the eval is built on. Its deferred mode answers an
easier question than the one ADR-0008 asks.

The realism the CLI offers can be had without it: Claude Code's deferred behaviour (alwaysLoad tools
loaded, the others' names listed, loading by `select:`) is a prompt shape, so the API adapter could gain a
third mode that sends it, at API cost and under the runner's control. That, and the app-only tools fix
above, are follow-ups, not part of this note.

## Reproduce

On branch `research/claude-p-tool-eval`, which holds the spike.

```bash
# 1. the Test library, read-only (see docs/test-library.md, Rebuild step 2, without --enable-local-write)
# 2. a spike run: claude -p on the subscription, no ANTHROPIC_API_KEY in the environment
CALIBRE_MCP_SERVER_URL=http://127.0.0.1:8099 node --import tsx spike/claude-p/run-spike.mts \
  --case en-pasted-note --case uk-copy-shelf --repeat 3 --concurrency 3 [--refusal permission] > runs.jsonl
```

Each JSON line holds the case, mode, pass, failures, calls, searches, proxy log, usage, notional cost,
wall time, time to `init`, and `traceDir` with the raw `stream.jsonl`. A request tap is optional:
`--tap http://127.0.0.1:8787` sets `ANTHROPIC_BASE_URL` for `claude -p`.
