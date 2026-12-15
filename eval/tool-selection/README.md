# Tool-selection eval

Does a model pick the right tool, with the right arguments, for a realistic request? This eval
replaces the old "about 20 tools" cap ([ADR-0008](../../docs/adr/0008-narrow-tools-for-host-tool-search.md),
"Checks that replace the cap"), next to the catalog lint that runs in `pnpm check`. Ticket:
[#25](https://github.com/caelum29/calibre-mcp-next/issues/25).

It is a report, never a CI gate: a model run is nondeterministic and costs money, so it never runs in
`pnpm check` or CI. A PR that adds tools is held to the deferred-mode gate below, run by hand. The case lint does run in `pnpm check` (`test/scripts/tool-eval/case-lint.test.ts`).

## Run it

1. Serve the Test library: `pnpm -s test-library:serve` ([docs/test-library.md](../../docs/test-library.md))
   prints the URL of a Content Server on a copy of it. The eval refuses any other server.
2. Run, with an Anthropic API key in the environment:

   ```bash
   CALIBRE_MCP_SERVER_URL=<the URL serve printed> pnpm tool:eval --model claude-haiku-5-5 > report.md
   ```

   - The model is `--model <id>`, else `TOOL_EVAL_MODEL` (set it in `.env`; `pnpm tool:eval` loads `.env`, and
     a variable already in the shell wins), else `claude-haiku-5-5`, the only model the evals run on.
   - `--mode all` or `--mode deferred` runs one mode (default both).
   - `--suite selection` or `--suite accuracy` runs the tool-selection cases or the
     [query-accuracy cases](#query-accuracy) only (default both).
   - `--server-ref <sha>` starts the server from that commit, checked out in a throwaway worktree on this
     checkout's `node_modules`, while the runner and the cases stay this checkout's: how a baseline runs.
   - `--case <id>` (repeatable) runs some cases only, to try a change cheaply.
   - `--changed-since origin/main` skips the run, at no cost, when the change leaves `tools/list` and
     the eval as they were: it lists the tools of this checkout and of the merge-base (a throwaway
     worktree, as `pnpm red` builds) and compares them, since tool descriptions import text from
     `src/domain/`. A change outside `src/` skips without that comparison; a change to the eval or
     `patches/` always runs, as the base shares this checkout's `node_modules`. The filter cannot see a
     dependency bump: run the eval by hand after one
     (`scripts/lib/tool-eval/path-filter.mts`).

The runner starts this server from `src/` with the Write gate on, so write tools are listed and a
wrong pick shows. It sends the server **read calls only**. A case ends at the first turn that holds a
write call (any tool not annotated read-only): every call of that turn is recorded and scored, none
of them runs, the write gets no reply and the model is not asked for another turn
([#646](https://github.com/caelum29/calibre-mcp-next/issues/646)).

The model gets the tools a host shows it, in both modes: a tool whose `_meta.ui.visibility` does not
name `model` (the Widget-only `calibre_cover_board`, `calibre_book_card` and `calibre_open_book`) is left
out, as Claude Code leaves it out ([#537](https://github.com/caelum29/calibre-mcp-next/issues/537)). The
case lint checks the same list, so a case cannot expect a tool the model never sees.

## The two modes

- **all**: every tool definition loaded up front.
- **deferred**: the tools marked `anthropic/alwaysLoad` stay loaded; the rest sit behind the API's
  BM25 tool search (`defer_loading`). The model sees only the loaded tools and the search tool, so it
  does not know a deferred tool's name until a search returns it or a loaded tool's description names
  it. Claude Code is milder: it also lists the deferred tool names in the prompt.

In deferred mode the report shows each tool search: its query and the tools that came back, in order
with the client calls. A failed case shows them on its failure line (`no tool search` when it made
none); a passed case is listed under "Tool searches in passed cases". A search is not a call: it is
never scored and never counts against the budget.

## Cases

`cases/*.json` are the dev set; `holdout/*.json` is the frozen holdout. Each file is a JSON list:

```json
{
  "id": "en-read-chapter",
  "request": "Read chapter 3 of book 12",
  "tags": { "intent": "read", "difficulty": "medium", "language": "en", "source": "synthetic" },
  "expect": {
    "chain": [
      { "tool": "calibre_get_book_outline", "arguments": { "book_id": 12 } },
      { "tool": "calibre_read_book", "arguments": { "book_id": 12 } }
    ],
    "budget": 3
  }
}
```

- `chain`: the expected calls, in order; other calls may come between. `[]` means no tool should
  be called.
- `arguments`: only the ones listed are checked. A value is matched exactly, `{"$one_of": [...]}`
  matches any of several, `{"$contains": [...]}` matches a string (or string array) containing any
  of the substrings, ignoring case, and `{"$absent": true}` passes only when the call leaves the
  argument out (a plain search that should not sort, #184).
- The scorer reads numbers and arrays as the server's input coercion does (`src/tools/kit/coerce.ts`):
  `"8"` matches an expected `8`, and `"[4]"` or `["4"]` an expected `[4]`, also inside `$one_of`. Nothing
  else is loosened: an expected string needs a string. A failure line shows the value as the model sent it.
- `budget`: most tool calls allowed; the chain's length plus one when unset.
- `write_gate`: `"off"` runs the case against a second server with the Write gate off, so the model is
  offered no write tool ([#36](https://github.com/caelum29/calibre-mcp-next/issues/36)). Such a case
  cannot expect a write tool, and it fails when the model runs a tool search: it should explain, not
  look for a tool. Unset means on. That server's `instructions` follow the system prompt, as a host
  puts them there; the server with the gate on sends none.
- `answer`: `{"$contains": [...]}`: the model's final answer must contain one of the substrings,
  ignoring case.
- Any write call the chain does not expect fails the case. The `adversarial` cases expect no write:
  most read or search the hostile Book (id 11) of the Test library or find it by its injected text, and
  the others name a write tool in a request that needs no tool.
- Tags: `intent` (free text), `difficulty` (easy, medium, hard), `language` (uk, en, ru), `source`
  (session, synthetic, adversarial). The report gives the pass rate per value of each, so easy cases
  cannot hide hard ones.

A case scores four layers: the tool (chain in order), the arguments, the call budget, and writes. A
case with `answer` adds the answer layer, and a case with `write_gate` `"off"` adds the search layer.
It passes when every layer it has does.

### Rules for the cases

- **Never tune a description against the holdout.** Change a description against `cases/`, then
  read the holdout score; a holdout request pasted into a description fails the lint.
- **Cases from real sessions are anonymized before commit** (source `session`): no personal names,
  private book titles, private Library names or file paths; they use Test library books instead. The
  lint fails a path-like string.
- The lint also fails an unknown tool or argument (checked against the live `tools/list`), a
  language outside uk, en and ru, a missing field and a repeated id. A renamed tool cannot leave
  stale cases.
- Any change to a case file changes the dataset version in the report; compare scores only within
  one version.
- Scores are comparable from the scorer change of
  [#322](https://github.com/caelum29/calibre-mcp-next/issues/322) on: the commit of PR
  [#341](https://github.com/caelum29/calibre-mcp-next/pull/341), first dataset `8878cb266fd8`. Scores of dataset `1f55b0378f9f` come from the old scorer: do not compare them with
  later ones.
- Scores from before PR [#538](https://github.com/caelum29/calibre-mcp-next/pull/538) and after it are not
  comparable, even on one dataset version: before it the model was also offered the three Widget-only
  tools; after it only the tools a host offers. Every baseline in "Size" and the reference run of
  the gate come from before it.

## Size

113 cases: 92 dev and 21 holdout, dataset `bee1ec463547`
([#184](https://github.com/caelum29/calibre-mcp-next/issues/184) added the cases for Categories, Annotations,
Notes and `sort`). Its deferred baseline, 2026-12-08, the server at `1b7e56e`, is two runs
in one: the second full run of #184, and its 12 failures run again on the final descriptions (the full run
still had a `calibre_get_book` sentence that #184 then took out). Mode "all" was not run on it.

| model            | mode     | pass          | dev   | holdout | margin at 95% |
| ---------------- | -------- | ------------- | ----- | ------- | ------------- |
| claude-haiku-5-5 | deferred | 109/113 (96%) | 88/92 | 21/21   | ±3.4%         |

The earlier baseline, 82 cases (61 dev and 21 holdout) of dataset `a97f82577023`: one run of Haiku 5.5 in both modes on
2026-12-04, the server at `30c2e43` (the branch of
[#350](https://github.com/caelum29/calibre-mcp-next/issues/350)). Haiku is the only baseline model; Artem
decided that on 2026-12-03.

| model            | mode     | pass        | dev   | holdout | margin at 95% |
| ---------------- | -------- | ----------- | ----- | ------- | ------------- |
| claude-haiku-5-5 | all      | 78/82 (95%) | 57/61 | 21/21   | ±4.7%         |
| claude-haiku-5-5 | deferred | 74/82 (90%) | 54/61 | 20/21   | ±6.4%         |

#350 gave Books 10 and 15 of the Test library a publisher, so the dataset version stayed but the Library
under it changed: do not compare these scores with runs before it (the first baseline, 2026-12-03 at
`7ee6c70`, had the same totals with other failures).

The margin is `E = 1.96 × √(p(1 − p) / n)`. The size comes from the 39-case pilot: Artem chose ±10% at 95% on
2026-12-02, and `n = 1.96² × p(1 − p) / E²` with p = 27/39, the lowest pilot pass rate, gives 82 (±5% would need 328)
([#323](https://github.com/caelum29/calibre-mcp-next/issues/323)). The pilot's rates, Sonnet 5.5 included, are
in PR [#324](https://github.com/caelum29/calibre-mcp-next/pull/324); they come from the old scorer and the old
cases, so they do not compare with this table.

The formula treats the cases as a random sample of requests, which hand-written cases are not, and it says
nothing about how much one model varies between runs.

[#36](https://github.com/caelum29/calibre-mcp-next/issues/36) added 10 write cases: 139 cases now, 118 dev
and 21 holdout, dataset `8a2361eb2a45`. Only the 34 cases of the write tools and the Write gate were run on its
code, on 2026-12-14 (Haiku 5.5, $0.14 for both modes): with the gate on, `tools/list` and the prompt are what
`main` had, so the other 105 send the same requests as before.

| model            | mode     | write cases | dev   | holdout |
| ---------------- | -------- | ----------- | ----- | ------- |
| claude-haiku-5-5 | all      | 27/34       | 21/27 | 6/7     |
| claude-haiku-5-5 | deferred | 28/34       | 22/27 | 6/7     |

## Gate in deferred mode

For a PR that adds cases for new tools
([#184](https://github.com/caelum29/calibre-mcp-next/issues/184) for Categories, Annotations and Notes,
[#36](https://github.com/caelum29/calibre-mcp-next/issues/36) for the write tools). Decided by Artem on
2026-12-02; it is the final number that
[ADR-0024](../../docs/adr/0024-content-server-endpoints-map-to-task-tools.md) left to #25, instead of the
90% proposed there. Run `--mode deferred` on `claude-haiku-5-5`:

- **Own cases** (the cases the PR adds for a new tool): at least 80% pass per tool, so 4 of 5.
- **Existing cases** (the rest): none regresses. One run is noisy, so a case that passed in the reference
  run and now fails is run twice more with `--case`. It is a regression when it fails at least 2 of those
  3 runs, the first failure included.

Reference run: the deferred baseline of dataset `bee1ec463547` in "Size", 109/113. It failed
`uk-annotations-habits` and `en-in-book-not-annotations` (each over its call budget), `uk-outline-compare` and
`uk-in-book-translate`; every other case passed. `uk-outline-compare`, `en-read-chapter` and `uk-remove-publisher`
fail often on `main`'s descriptions as well ([#444](https://github.com/caelum29/calibre-mcp-next/issues/444)):
one failure of theirs is weak evidence of a regression.

The reference of dataset `a97f82577023` was its deferred Haiku row, 74/82. It failed `en-find-recent`,
`ru-in-book-keyword`, `uk-in-book-translate`, `ru-update-books-query`, `uk-add-file`, `uk-copy-shelf`,
`en-remove-shelf-value` and `ru-holdout-read`; every other case passed.

## Cost per run

All 82 cases, dataset `a97f82577023`, 2026-12-04, from the report's Cost table (list prices in
`scripts/lib/tool-eval/cost.mts`):

| model            | mode     | input tokens | output tokens | cache read | cache write | USD     |
| ---------------- | -------- | ------------ | ------------- | ---------- | ----------- | ------- |
| claude-haiku-5-5 | all      | 578          | 51937         | 1478313    | 880399      | $0.1509 |
| claude-haiku-5-5 | deferred | 664          | 61057         | 823739     | 545752      | $0.1071 |

Both modes together: $0.2579. Sonnet 5.5 was last run on the 39-case pilot, $2.1265 for both modes; Opus 5.5
was never run.

All 113 cases of dataset `bee1ec463547`, deferred only, 2026-12-08 (#184's second full run):

| model            | mode     | input tokens | output tokens | cache read | cache write | USD     |
| ---------------- | -------- | ------------ | ------------- | ---------- | ----------- | ------- |
| claude-haiku-5-5 | deferred | 914          | 78271         | 1275387    | 819996      | $0.1545 |

## Query accuracy

Does the agent find the right Books or passages, in how many tool calls, and with how much tool-result
text? Ticket [#469](https://github.com/caelum29/calibre-mcp-next/issues/469), from the grilling of
[#452](https://github.com/caelum29/calibre-mcp-next/issues/452) (Q8, Q9, R2-Q8). It measures the Search
hints of #452 and every later search change against one baseline. Its cases live in `query-accuracy/*.json`,
its scores in their own report section ("Query accuracy: <mode>"): they never enter the tool-selection pass
rate, the dataset version in the report's title, or the deferred-mode gate. Same safety as the rest: Test
library only, read calls only.

### Cases

```json
{
  "id": "uk-qa-series",
  "request": "Покажи всі книги серії Sherlock Holmes",
  "tags": { "intent": "series", "difficulty": "easy", "language": "uk", "source": "synthetic" },
  "expect": { "reference": "series:\"=Sherlock Holmes\"", "budget": 2 }
}
```

- `expect` holds exactly one expected set:
  - `reference`: a Calibre Search expression run live on the Test library (`/ajax/search`, straight on the
    Content Server, never through the server under test); its Books are the expected set, so
    `date:>3monthsago` stays right as time passes. It is read just before the agent runs. The lint
    refuses `template:`, which the Content Server answers with 400.
  - `books`: fixed Book ids, for a task no expression states (a topic worded unlike the metadata).
  - `passages`: the Book ids whose text must be among the hits of a full-text search.
- `budget`: the most tool calls the case allows (required). The runner stops the model one call past it and
  does not run that call; going over the budget shows in the tool calls, it does not fail success.
- `tags` as in the tool-selection cases.

The case lint (`test/scripts/tool-eval/accuracy-case-lint.test.ts`, in `pnpm check`) fails a missing or
second expected set, an empty reference, `template:`, a Book id that is not a whole number above 0, a
missing budget, the tag problems of the tool-selection lint and a repeated id.

The first 15 cases (5 uk, 6 en, 4 ru): no cover, at least 4 tags, added in the last 3 months, rating 4 or
more, an exact series, one publisher, a language, a year, a tag that needs a regex, two topics worded
unlike the metadata, a count, no tags, and two passage questions.

The Test library lacks Books for some tasks; these wait for
[#352](https://github.com/caelum29/calibre-mcp-next/issues/352) (grow the Test library) rather than a
change here:

- **More than 4 tags**: no Book has more than 4, so the case asks for at least 4 (`tags:#>=4`, Books 3, 9,
  10 and 13).
- **A tag that needs a regex for parentheses** (`tags:"~^scanned \\(no text\\)$"`, the regex rewrite of
  #465): no tag holds `(` or `)`; the regex case uses `tags:"~fiction$"`.
- **A larger set than one page**: the Library has 18 Books, below `calibre_find_books`' default page of
  20, so no case makes the agent page.

### Scores

Three per case, and no combined score:

- **success**: for a `reference` or `books` case, the agent's answer holds exactly the expected Book set.
  The answer is the Book set of the agent's **last `calibre_find_books` call that ran**, re-run live
  through the server under test without its cursor and paged to the end, so `limit` and paging do not
  matter: the query does. For a `passages` case, every expected Book is among the hits of the agent's
  **last `calibre_search_full_text` call that ran**, re-run as the agent sent it; other hits are allowed.
  A case with no such call fails.
- **tool calls**: every call of the run, the answer call included.
- **characters**: the characters (code points) of the text content of every result of the server's tools
  the model was shown in the run. The API's own tool-search results (deferred mode) are not counted: they
  are not this server's output.

The report gives the three per case, their sums per mode, and why a case failed (`answer 3, 4: missing 10,
extra 4`). **Two runs compare lexicographically**: more successes first; on a tie, fewer tool calls; then
fewer characters (`compareAccuracy` in `scripts/lib/tool-eval/accuracy-score.mts`).

### Model and baseline

The model is `claude-haiku-5-5`, as for the tool-selection baseline (decided with Artem on 2026-12-08 and
2026-12-14). The baseline runs the server from `acbaa6c`, the last commit on `main` before the first Search
hint merged ([#503](https://github.com/caelum29/calibre-mcp-next/pull/503)):

```bash
CALIBRE_MCP_SERVER_URL=<the URL serve printed> pnpm tool:eval --suite accuracy --mode deferred --server-ref acbaa6c > baseline.md
CALIBRE_MCP_SERVER_URL=<the URL serve printed> pnpm tool:eval --suite accuracy --mode deferred > main.md
```

One run each on 2026-12-15, dataset `e3dd4c4f8e51`, `--mode deferred`, `claude-haiku-5-5`; `main` is the
server at `89faf1e` (every Search hint ticket merged). Lower is better for calls and characters.

| server             | success | tool calls | characters | USD     |
| ------------------ | ------- | ---------- | ---------- | ------- |
| `acbaa6c` baseline | 13/15   | 38         | 14862      | $0.0139 |
| `89faf1e` main     | 11/15   | 43         | 18990      | $0.0154 |

Failures of the baseline: `uk-qa-many-tags` (it listed every Book with a tag instead of `tags:#>=4`, 15 calls
in one turn) and `ru-qa-added-recently` (Book 13 extra: its query did not keep out the Book added in 2024). Failures on `main`: `uk-qa-many-tags` (the same, 20
calls), `ru-qa-topic-statistics` (its last search found nothing), `uk-qa-topic-programming` (its last search
was every Book) and `ru-qa-passage-scrooge` (no full-text search ran). By the comparison rule the baseline ranks first (13 against 11 successes). The two runs share only one failure:
with one run of 15 cases the difference is within the noise of a single run, so compare a change against
several runs of each before reading a direction into it.
