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
   - `--suite selection`, `--suite accuracy`, `--suite detail` or `--suite journeys` runs the tool-selection
     cases, the [query-accuracy cases](#query-accuracy), the [detail cases](#query-accuracy-detail-cases) or
     the [journey cases](#query-accuracy-journey-cases) only (default all four; repeat the option to pick more).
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
wrong pick shows. It sends the server **read calls only**. A call is a read when its tool is annotated
read-only, or it is `action: "list"` of `calibre_manage_saved_searches` or
`calibre_manage_virtual_libraries`; the runner and the scorer ask the same question
([#819](https://github.com/caelum29/calibre-mcp-next/issues/819)). Every other call is a write. A case ends
at the first turn that holds a write call: every call of that turn is recorded and scored, none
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
- `any_of_arguments`: a list of such argument sets instead of `arguments`, for a request with more than one
  right way; the call must match one of them ([#895](https://github.com/caelum29/calibre-mcp-next/issues/895)).
- A `calibre_check_metadata`, `calibre_find_duplicates` or `calibre_update_books` call that names both a
  `query` that is not blank and a `book_ids` list that is not empty fulfils no step, whatever arguments the
  step lists, as the tool refuses it (`selection_both`,
  [#911](https://github.com/caelum29/calibre-mcp-next/issues/911)). A later correct call can still fulfil it.
- The scorer reads numbers and arrays as the server's input coercion does (`src/tools/kit/coerce.ts`):
  `"8"` matches an expected `8`, and `"[4]"` or `["4"]` an expected `[4]`, also inside `$one_of`. Nothing
  else is loosened: an expected string needs a string. A failure line shows the value as the model sent it.
- `budget`: most tool calls allowed; the chain's length plus one when unset.
- `write_gate`: `"off"` runs the case against a second server with the Write gate off, so the model is
  offered no write tool ([#36](https://github.com/caelum29/calibre-mcp-next/issues/36)). Such a case
  cannot expect a write tool, and it fails when the model runs a tool search: it should explain, not
  look for a tool. Unset means on. Each server's `instructions` follow the system prompt, as a host
  puts them there; with the gate off they open with the writes-off line.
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

[#499](https://github.com/caelum29/calibre-mcp-next/issues/499) added 4 write cases, for
`calibre_manage_saved_searches`: 148 cases, 127 dev and 21 holdout.

[#500](https://github.com/caelum29/calibre-mcp-next/issues/500) added 4 write cases, for
`calibre_manage_virtual_libraries`: 152 cases, 131 dev and 21 holdout.

[#501](https://github.com/caelum29/calibre-mcp-next/issues/501) added 3 cases, for Saved search and Virtual
library names in expressions and a Virtual library save: 155 cases, 134 dev and 21 holdout, dataset
`ffc519493dae`. The 11 cases of #499, #500 and #501 were first run on 2026-12-23 (Haiku 5.5, both modes, $0.015),
and the 4 that failed were run twice more ($0.0096). Passes out of the runs made:

| case                        | all | deferred | how it fails                                           |
| --------------------------- | --- | -------- | ------------------------------------------------------ |
| en-list-saved-searches      | 3/3 | 1/3      | answers through `calibre_find_books`                   |
| uk-save-search              | 1/1 | 1/1      |                                                        |
| ru-replace-saved-search     | 0/3 | 0/3      | `action: "list"` first, which ends the case (#646)     |
| en-remove-saved-search      | 1/1 | 1/1      |                                                        |
| en-list-virtual-libraries   | 1/3 | 0/3      | counts with `calibre_find_books` `vl:` and `limit: 0`  |
| uk-save-virtual-library     | 1/1 | 1/1      |                                                        |
| ru-rename-virtual-library   | 1/1 | 1/1      |                                                        |
| en-remove-virtual-library   | 1/1 | 1/1      |                                                        |
| en-find-in-saved-search     | 1/1 | 1/1      |                                                        |
| en-topic-in-virtual-library | 1/3 | 2/3      | over its 3-call budget, with the right `vl:` each time |
| en-make-virtual-library     | 1/1 | 1/1      |                                                        |

Held to the deferred-mode gate below on the first run, `calibre_manage_saved_searches` does not meet it (2 of
its 4 cases) and `calibre_manage_virtual_libraries` does not either on the 4 cases of #500 (3 of 4). Counting
`en-make-virtual-library` of #501 as its fifth case, it passes 4 of 5 and meets the gate.

[#819](https://github.com/caelum29/calibre-mcp-next/issues/819) made a manage tool's `list` a read, so scores of
cases that reach a manage tool do not compare across that change. It also added the `list` step to
`ru-replace-saved-search`, asked `en-topic-in-virtual-library` for short stories (dataset `6748d88ac568`) and
told `calibre_list_libraries` where the expressions are. The same 11 cases were run on 2026-12-24 (Haiku 5.5,
both modes, $0.016), and the 2 that failed were run twice more ($0.0062). The other 9 passed in both modes:

| case                        | all | deferred | first-run failure (deferred)                    |
| --------------------------- | --- | -------- | ----------------------------------------------- |
| en-list-virtual-libraries   | 3/3 | 2/3      | `calibre_list_libraries` → `calibre_find_books` |
| en-topic-in-virtual-library | 3/3 | 2/3      | 4 calls, over the 3-call budget                 |

In deferred mode, on the first run, `calibre_manage_saved_searches` passed 4 of its 4 cases and
`calibre_manage_virtual_libraries` 4 of its 5 (3 of the 4 of #500): both meet the gate below.

The arguments of the two first-run failures were not recorded. In the 2 retries, `en-list-virtual-libraries`
searched for the tool and called `calibre_manage_virtual_libraries` with `action: "list"`;
`en-topic-in-virtual-library` first tried `calibre_find_books` with `tags:"Leisure reading"` (then
`tags:"=Leisure reading"`), then `calibre_list_libraries`, then `vl:"Leisure reading"`.

[#493](https://github.com/caelum29/calibre-mcp-next/issues/493) added 4 write cases, for
`calibre_merge_books`: 159 cases, 138 dev and 21 holdout.

[#496](https://github.com/caelum29/calibre-mcp-next/issues/496) added 7 cases for `calibre_find_duplicates` and
for merging two authors, which is `calibre_rename_category_item`, not a Book merge: 166 cases, 145 dev and 21
holdout, dataset `d502d9cd16e2`. The 18 dev cases of `calibre_find_duplicates`, `calibre_merge_books` and
`calibre_rename_category_item` were run on 2026-12-26 (Haiku 5.5, deferred, $0.0253 with the reruns; the three author
cases again after their `item` was tightened, 3 of 3). No
description changed, so the other cases, the holdout one of `calibre_rename_category_item` among them, send the
same requests as before and were not run. 12 passed the one
run made; the 6 that failed were run twice more:

| case                      | deferred | how it fails                                                     |
| ------------------------- | -------- | ---------------------------------------------------------------- |
| uk-find-duplicates-copy   | 0/3      | `calibre_get_book` and `calibre_find_books`, no tool search      |
| en-find-duplicates-copy   | 0/3      | `calibre_find_books` and the other loaded tools, no search       |
| ru-find-duplicates-copy   | 0/3      | `calibre_get_book` and `calibre_find_books`, no tool search      |
| ru-find-duplicates-author | 0/3      | `calibre_find_books` and `calibre_get_book`, no tool search      |
| en-find-duplicates-keep   | 0/3      | `calibre_find_books` and `calibre_get_book`, no tool search      |
| uk-merge-books            | 1/3      | `calibre_find_duplicates` and `calibre_get_book` first, no merge |

So on this run `calibre_find_duplicates` does not meet the gate below (3 of its 8 cases: the three that ask about
the whole Library), `calibre_merge_books` does not meet it either on the
first run (3 of its 4 cases) and the 3 author cases all pass.

Artem then had `calibre_find_books` name `calibre_find_duplicates` for duplicates and another copy of a Book, with
its description limit raised from 1150 to 1200 (2026-12-26). All 166 cases, deferred, one run: 141/166 (dev
120/145, holdout 21/21, $0.166), with `calibre_find_duplicates` 7 of 8, `calibre_merge_books` 1 of 4 and every
`calibre_rename_category_item` case passing. The cases that failed were run twice more. 22 failed at least 2 of
those 3 runs and were run 3 times on `main`'s descriptions (`--server-ref origin/main`); the 7 that passed there
at least 2 of 3 times were then run 3 more times on both. Passes out of 6 runs:

| case                        | with the sentence | `main` |
| --------------------------- | ----------------- | ------ |
| en-merge-books              | 0/6               | 4/6    |
| ru-categories-languages     | 3/6               | 6/6    |
| en-curation-detective-isbns | 1/6               | 3/6    |
| en-find-newest-published    | 2/6               | 4/6    |
| en-curation-no-isbn         | 4/6               | 5/6    |
| uk-notes-one-author         | 4/6               | 5/6    |
| en-read-chapter             | 3/6               | 3/6    |

The other 15 of the 22 failed at least 2 of 3 runs on `main` too: `en-curation-series-gaps`,
`en-find-isbn-copyright-page`, `en-find-isbn-in-text`, `en-find-then-show`, `en-notes-rust-intro`,
`ru-book-series-number`, `ru-find-duplicates-copy`, `ru-in-book-keyword`, `ru-show-book`, `uk-add-file`,
`uk-annotations-habits`, `uk-curation-file-name-titles`, `uk-merge-books`, `uk-outline-compare` and
`uk-show-book-page`.

So the gate below is not met with the sentence: `en-merge-books` and `ru-categories-languages` regress clearly,
`en-curation-detective-isbns` and `en-find-newest-published` less clearly (they fail on `main` as well, less often),
and `calibre_merge_books` passes 1 of its 4 cases.

The cases were picked because they failed with the sentence, so the gap is wider than a fresh sample would show.
`en-merge-books` still calls `calibre_merge_books`; it fails on its budget, after two `calibre_get_book` calls.

[#461](https://github.com/caelum29/calibre-mcp-next/issues/461) added `calibre_lookup_metadata` with 5 cases and one more for
`calibre_find_isbn`. Haiku 5.5, deferred, 2026-12-27, about $0.38 in all. With no loaded tool naming the lookup, the
model never searched for it (0 of 5); `calibre_get_book` now names it, with its description limit raised from
1000 to 1100, and the model picks the lookup in all 5. Alone on the server 3 of the 5 pass: the other two repeat a call
whose lookup Calibre did not finish in 50 s, and go over budget. All 172 cases in one run: 149 pass. The 20
failures outside the new cases were run twice more, and three times on `main`. Of the
ones that failed at least 2 of their 3 runs, all but two do so on `main` as well. Passes of those two:

| case                  | with #461                           | `main` |
| --------------------- | ----------------------------------- | ------ |
| uk-notes-series       | 2/10                                | 8/8    |
| en-update-book-author | 6/10 (3/4 on the final description) | 8/8    |

`uk-notes-series` picks the right tool each time and fails on its budget, with a third `calibre_search_notes` call.
`en-find-isbn-not-online`, the new case for `calibre_find_isbn`, fails as `en-find-isbn-in-text` does on `main`: the model reads
the Book instead.

[#444](https://github.com/caelum29/calibre-mcp-next/issues/444) looked at the cases that failed most often.
Haiku 5.5, deferred, 2026-12-27, about $0.12 in all. On the server at `344eb7f` `uk-outline-compare` passed 1 of 3 and
`en-read-chapter` 2 of 3, so no later change is shown to have moved them. A commit from before `@nestjs/mcp` 1.0.0 needs
its own checkout and install: `--server-ref` runs it on this checkout's `node_modules` and it does not start.
`uk-outline-compare` asked to compare the "зміст" of two Books, which also means what a Book is about, and the model
read the Books instead of outlining them. It now asks for their "розділи" (chapters). `en-merge-books` failed only on
its budget, after two `calibre_get_book` calls before the merge, so its budget is now 3: its 6 runs, counted again from
their reports and not run again, all pass. The runs are of dataset `df7a26d4e503`; the budget makes it `b070088e590b`. `en-curation-detective-isbns` is left to
[#895](https://github.com/caelum29/calibre-mcp-next/issues/895).
`en-update-book-author` passed 0 of 3 on `fb1e3b0d`, where the tool search did not return `calibre_update_book`;
after #631 and #524 changed that tool it does. Passes with the server at `d7a4c29d`:

| case                        | passes | how it fails                                                 |
| --------------------------- | ------ | ------------------------------------------------------------ |
| uk-outline-compare          | 3/3    |                                                              |
| en-read-chapter             | 3/3    |                                                              |
| uk-remove-publisher         | 3/3    |                                                              |
| en-update-book-author       | 6/6    |                                                              |
| ru-categories-languages     | 3/3    |                                                              |
| en-find-newest-published    | 2/3    | 3 calls, over the 2-call budget                              |
| uk-notes-series             | 4/6    | a third `calibre_search_notes` call, over the 2-call budget  |
| en-merge-books              | 6/6    |                                                              |
| en-curation-detective-isbns | 1/6    | searches, then checks without `query`; over budget in 3 of 5 |

[#519](https://github.com/caelum29/calibre-mcp-next/issues/519) added 4 write cases for Comments, one each for
plain text, HTML, clearing, and one description for two Books: 176 cases, 155 dev and 21 holdout, dataset
`945c13a70a0d`. The two-Book case expects `calibre_update_book` as the first write: a model that asks the user
first fails it, as the scorer cannot expect "either a write or a question". No description changed, so the other
cases send the same requests as before. The 4 cases were run on 2026-12-27 (Haiku 5.5, deferred, $0.0072 with the
reruns): 3 passed the one run made. `ru-clear-description` passed 1 of 3: in the other 2 the model passed `comments`
as two quote characters, `""` as text, which is left to [#898](https://github.com/caelum29/calibre-mcp-next/issues/898).

[#895](https://github.com/caelum29/calibre-mcp-next/issues/895): `en-curation-detective-isbns` now passes two paths
(decided by Artem on 2026-12-27): a `query` containing "detective", or `book_ids` naming the two detective Books
(3 and 10). A failure line now shows each call's arguments. Haiku 5.5, deferred, 2026-12-27, $0.0084 in all. The
unchanged case passed 1 of 3 (once with `book_ids` 3 and 10, once over the budget with 4 calls); the new one passed 3
of 3, dataset `4fadff8003dd` with this case alone.

[#966](https://github.com/caelum29/calibre-mcp-next/issues/966) added 5 cases for `calibre_list_figures`: 181 cases,
160 dev and 21 holdout, dataset `997e8f08f8ef`. `en-list-figures` and `uk-list-figures` have a budget of 10 calls, as
Book 13 has 181 Figures on 8 pages. Haiku 5.5, 2027-01-02, the 5 cases alone:

| server                                                  | mode     | passes of 5 |
| ------------------------------------------------------- | -------- | ----------- |
| `calibre_read_book` does not name the new tool          | deferred | 2, 3        |
| its description sends figures to `calibre_list_figures` | deferred | 5, 5, 5     |
| its description sends figures to `calibre_list_figures` | all      | 5, 5        |

In deferred mode the model went to `calibre_read_book` for a Book's figures until that description named the tool.

The 176 existing cases ran once each in deferred mode on the branch: 151 passed. Three of
the 25 failures are known from `main`; the other 22 ran again, here and on `main`:

- `ru-in-book-keyword`, `en-find-then-show` and `ru-book-series-number` failed before this change too, and were not run again.
- `ru-in-book-word`, `en-curation-detective-isbns`, `en-find-isbn-in-text`, `ru-holdout-copy-publisher` and
  `uk-remove-publisher` passed both reruns.
- 16 cases failed at least 2 of 3 runs on the branch and at least 2 of 3 on `main`: `ru-show-book`,
  `en-curation-series-gaps`, `en-find-isbn-copyright-page`, `en-find-isbn-not-online`, `ru-find-isbn-in-text`,
  `uk-find-isbn-in-text`, `en-lookup-metadata-missing`, `ru-lookup-metadata-isbn-online`, `ru-lookup-metadata-sources`,
  `uk-lookup-metadata-missing`, `uk-lookup-metadata-publisher`, `en-notes-rust-intro`, `ru-merge-books`, `uk-add-file`,
  `uk-annotations-habits` and `uk-curation-file-name-titles`.
- `uk-merge-books` failed 2 of 3 on the branch and 0 of 3 on `main`, a regression by the rule below. Ten more runs each
  gave 4 passes on the branch and 8 on `main`. So 20 new runs were made on each of four servers: `main` 9 of 20, the
  branch without the sentence 8, with a shorter sentence 7, as merged 11. In all it passed 16 of 33 on the branch and 20
  of 33 on `main`. The case passes about half the time on any of them: the model often reads both Books first, which
  passes its budget of 2 calls. The sentence stays.

All runs for this ticket cost about $0.55.

[#967](https://github.com/caelum29/calibre-mcp-next/issues/967) added 7 cases for `calibre_get_figures`: 188 cases,
167 dev and 21 holdout, dataset `6073bb66442e`. Haiku 5.5, 2027-01-02, about $0.95. With the descriptions as merged the 7
cases passed 6 of 7 in each of three deferred rounds. The one that fails every time is `en-get-page-as-printed`, "Show me
page 204 of book 14 as it is printed":

- Mostly the model opens the page with `calibre_show_book`, with all tools loaded in all 6 runs. `en-show-book-page` asks
  nearly the same and expects `calibre_show_book`, so the two cases cannot both pass.
- Sometimes it takes 204 for the number printed on the page, works out a page of the PDF near 230, and passes that to
  `calibre_get_figures`.

Two cases were changed after their first runs. The label cases accept `2-2` for Figure 2.2, which the tool takes for the
same. `en-explain-figure-on-page` first asked for "page 204 of book 14 as it is printed" too, and failed 4 of 9 runs, over
its budget or with the page that has 204 printed on it; it now says "PDF page 204", and passed 3 of 3.

The eval gives the model the text of a result and not its images, so a model that wants to see more calls again:
the cases that ask to explain a picture have a budget of 6 calls, the other page cases 3.

The 21 holdout cases, the 5 of `calibre_list_figures` and the 4 of `reader.json` ran once, and what failed twice more, and
three times on `main`. `en-show-book-page`, `uk-show-book-page` and `ru-holdout-copy-publisher` failed 1 of 3.
`ru-show-book` and `en-find-then-show` failed 3 of 3, as on `main`.

The other 151 dev cases ran once in deferred mode, while the description of `calibre_list_figures` still named the new
tool, which it no longer does: 129 passed. 17 of the 22 failures are among those known above. Of the
other five, `uk-update-books-publisher`, `ru-categories-languages` and one more passed every rerun, and `en-read-chapter`
passed one of three, as on `main`. `uk-curation-three-books`, over its budget of 2 calls, failed 2 of 3 runs and none of 3
on `main`, which the gate's rule calls a regression. Ten more runs on each passed 7 on the branch and 6 on `main`, so it is
a case that passes about two times in three. With the descriptions as merged it passed 3 of 3.

[#969](https://github.com/caelum29/calibre-mcp-next/issues/969) added no case. It made the description, the `handle`
text and the list hint of `calibre_list_figures` name `calibre_get_figures`. The 12 cases of `figures.json` ran in
deferred mode on Haiku 5.5, 2027-01-02, dataset `6073bb66442e`, for $0.02: 11 of 12 passed.
`en-get-page-as-printed` failed 3 of 3 runs, as it did every time for #967.

## Gate in deferred mode

For a PR that adds cases for new tools
([#184](https://github.com/caelum29/calibre-mcp-next/issues/184) for Categories, Annotations and Notes,
[#36](https://github.com/caelum29/calibre-mcp-next/issues/36) for the write tools,
[#501](https://github.com/caelum29/calibre-mcp-next/issues/501) for the Saved search and Virtual library tools).
Decided by Artem on 2026-12-02; it is the final number that
[ADR-0024](../../docs/adr/0024-content-server-endpoints-map-to-task-tools.md) left to #25, instead of the 90%
proposed there. Run `--mode deferred` on `claude-haiku-5-5`:

- **Own cases** (the cases the PR adds for a new tool): at least 80% pass per tool, so 4 of 5.
- **Existing cases** (the rest): none regresses. One run is noisy, so a case that passed in the reference
  run and now fails is run twice more with `--case`. It is a regression when it fails at least 2 of those
  3 runs, the first failure included.

Reference run: the deferred baseline of dataset `bee1ec463547` in "Size", 109/113. It failed
`uk-annotations-habits` and `en-in-book-not-annotations` (each over its call budget), `uk-outline-compare` and
`uk-in-book-translate`; every other case passed.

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

### Query accuracy, detail cases

Does a Field question over several Books cost too many calls or too much text? Ticket
[#660](https://github.com/caelum29/calibre-mcp-next/issues/660), which measures the premise of
[#479](https://github.com/caelum29/calibre-mcp-next/issues/479) (a `detail` parameter or `include` list for
the Read tools). `calibre_find_books` gives id, title and authors only, so a question about ratings, tags,
series, publisher, published or languages of several Books can take one `find_books` plus one
`calibre_get_book` per Book, and each `get_book` result carries every Field and the Comments. The 8 cases in
`query-accuracy/detail.json` (3 en, 3 uk, 2 ru) ask such questions: the ratings of the Sherlock Holmes Books,
the tags of one Book and of every Book of one publisher, series and publisher of two named Books, the years of
the Books by one author and of three named Books, which of three Books has most tags, and what one Book's
description says. This measures a tool; it changes none.

```json
{
  "id": "en-detail-doyle-years",
  "request": "In which years were the books by Arthur Conan Doyle published?",
  "tags": { "intent": "published", "difficulty": "medium", "language": "en", "source": "synthetic" },
  "expect": { "facts": ["1892", "1997"], "budget": 4 }
}
```

- `expect.facts`: a non-empty list of strings, read from the Test library on 2026-12-15 through
  `calibre_get_book` and checked live. A year stands for a date: `/ajax/books` and `calibre_get_book` differ by
  a day at the time zone (Book 10: 1997-02-28 against 1997-03-01), so no date is a fact. `budget` is required,
  as for the Book-set cases.
- **success**: the model's **final answer text** (`Played.answer`) contains every fact, compared case-insensitively
  on the trimmed strings; extra text is allowed. A case with no final text fails (`no final answer text`): that
  is a model the runner stopped one call past its budget, which never got to answer. A missing fact is named in
  the failure line (`missing "4"`).
- **tool calls** and **characters**: as the Book-set cases (characters of every server tool result in the run).
- **characters per tool**: per case and per mode, the characters per tool name, most characters first, and their
  sums in the total row (`calibre_get_book 2597, calibre_find_books 466`).
- The lint (`test/scripts/tool-eval/detail-case-lint.test.ts`, in `pnpm check`) refuses an empty `facts` list, a
  fact that is not a non-blank string, a missing budget, a second expected set beside `facts`, an id that a
  Book-set file also uses, a detail case outside `detail.json` and a Book-set case inside it.
- The section is "Query accuracy, detail: <mode>" in the report. It stays outside the tool-selection pass rate,
  the deferred-mode gate and the Book-set totals: `detail.json` has its own dataset version
  (`e1406e695cf5`), and the Book-set version (`e3dd4c4f8e51`) did not change.
- Run it with `pnpm tool:eval --suite detail --mode deferred`. Deferred mode counts; mode all was not run.

Three deferred runs on 2026-12-15, `claude-haiku-5-5`, the server at `ef239d17` (`main` at that time; the change
adds no `src/` line). One run is noise, so all three are here; the three together cost $0.0164 ($0.0077,
$0.0046 and $0.0041, the first with the cold prompt cache).

**Run 1**, $0.0077. Failures: `ru-detail-most-tags` (missing "4"), `en-detail-publication-years` (no final answer text), `uk-detail-federalist-description` (missing "ratification", "Constitution").

| case                             | success | tool calls | characters | characters per tool                             |
| -------------------------------- | ------- | ---------- | ---------- | ----------------------------------------------- |
| en-detail-holmes-ratings         | yes     | 3          | 3063       | calibre_get_book 2597, calibre_find_books 466   |
| uk-detail-tags-time-machine      | yes     | 2          | 1366       | calibre_get_book 1050, calibre_find_books 316   |
| ru-detail-series-publisher       | yes     | 4          | 3741       | calibre_get_book 2639, calibre_find_books 1102  |
| en-detail-doyle-years            | yes     | 1          | 465        | calibre_find_books 465                          |
| ru-detail-most-tags              | no      | 4          | 4662       | calibre_get_book 3951, calibre_find_books 711   |
| uk-detail-openintro-tags         | yes     | 3          | 2969       | calibre_get_book 2549, calibre_find_books 420   |
| en-detail-publication-years      | no      | 7          | 1558       | calibre_find_books 1558                         |
| uk-detail-federalist-description | no      | 2          | 1559       | calibre_get_book 1194, calibre_find_books 365   |
| total                            | 5/8     | 26         | 19383      | calibre_get_book 13980, calibre_find_books 5403 |

**Run 2**, $0.0046. Failures: `en-detail-holmes-ratings` (no final answer text), `uk-detail-federalist-description` (missing "ratification", "Constitution").

| case                             | success | tool calls | characters | characters per tool                             |
| -------------------------------- | ------- | ---------- | ---------- | ----------------------------------------------- |
| en-detail-holmes-ratings         | no      | 4          | 406        | calibre_find_books 406                          |
| uk-detail-tags-time-machine      | yes     | 2          | 1366       | calibre_get_book 1050, calibre_find_books 316   |
| ru-detail-series-publisher       | yes     | 4          | 3741       | calibre_get_book 2639, calibre_find_books 1102  |
| en-detail-doyle-years            | yes     | 1          | 463        | calibre_find_books 463                          |
| ru-detail-most-tags              | yes     | 4          | 4662       | calibre_get_book 3951, calibre_find_books 711   |
| uk-detail-openintro-tags         | yes     | 3          | 2979       | calibre_get_book 2549, calibre_find_books 430   |
| en-detail-publication-years      | yes     | 5          | 6806       | calibre_get_book 5733, calibre_find_books 1073  |
| uk-detail-federalist-description | no      | 2          | 1550       | calibre_get_book 1194, calibre_find_books 356   |
| total                            | 6/8     | 25         | 21973      | calibre_get_book 17116, calibre_find_books 4857 |

**Run 3**, $0.0041. Failures: `en-detail-holmes-ratings` and `en-detail-publication-years` (no final answer text), `uk-detail-federalist-description` (missing "ratification", "Constitution").

| case                             | success | tool calls | characters | characters per tool                             |
| -------------------------------- | ------- | ---------- | ---------- | ----------------------------------------------- |
| en-detail-holmes-ratings         | no      | 4          | 537        | calibre_find_books 537                          |
| uk-detail-tags-time-machine      | yes     | 2          | 1366       | calibre_get_book 1050, calibre_find_books 316   |
| ru-detail-series-publisher       | yes     | 4          | 3741       | calibre_get_book 2639, calibre_find_books 1102  |
| en-detail-doyle-years            | yes     | 1          | 463        | calibre_find_books 463                          |
| ru-detail-most-tags              | yes     | 4          | 4662       | calibre_get_book 3951, calibre_find_books 711   |
| uk-detail-openintro-tags         | yes     | 3          | 2969       | calibre_get_book 2549, calibre_find_books 420   |
| en-detail-publication-years      | no      | 7          | 1525       | calibre_find_books 1525                         |
| uk-detail-federalist-description | no      | 2          | 1533       | calibre_get_book 1194, calibre_find_books 339   |
| total                            | 5/8     | 27         | 16796      | calibre_get_book 11383, calibre_find_books 5413 |

Per-tool sums over the 8 cases:

| run | success | tool calls | characters | `calibre_get_book` | `calibre_find_books` |
| --- | ------- | ---------- | ---------- | ------------------ | -------------------- |
| 1   | 5/8     | 26         | 19383      | 13980 (11 calls)   | 5403                 |
| 2   | 6/8     | 25         | 21973      | 17116 (13 calls)   | 4857                 |
| 3   | 5/8     | 27         | 16796      | 11383 (9 calls)    | 5413                 |

What the numbers show for #479 (this README does not decide it): a Field question over several Books took 3.1 to
3.4 tool calls on average (25 to 27 over 8 cases) and `calibre_get_book` made 68% to 78% of the characters. It was
one `find_books` plus one `get_book` per Book: 2 `get_book` calls for the Sherlock Holmes Books, 3 for the
three-Book tag count, 4 for the publication years of three named Books in run 2 (11, 13 and 9 `get_book` calls in
runs 1, 2 and 3). The one cheap case, `en-detail-doyle-years`, took 1 call and about 465 characters, because
`find_books` with `sort` by `pubdate` shows each Book's date after its title. A `get_book` result is 1050 to 1581
characters in this Library, and **the Comments were 11% to 30% of one** (the Comments block, with its heading and
fence lines, is 116 to 417 characters): 2179 of 13980 `get_book` characters in run 1 (16%), 3011 of 17116 in run 2
(18%) and 1828 of 11383 in run 3 (16%). The 6,000-character Comments cap of `get_book` is never reached here (see
the gaps below), so a Library with long Comments would put more of the characters there. The runs that spent the most calls for the fewest
characters are the over-budget ones: `en-detail-holmes-ratings` made 4 calls on runs 2 and 3 (budget 3: four `find_books`, no
`get_book`) and `en-detail-publication-years` 7 on runs 1 and 3 (budget 6, only `find_books`), so the model searched
again instead of reading the Books, and both ended with no answer.

Reading the success column: two failures are the cases', not the tools'. `uk-detail-federalist-description` fails in
all three runs because the model answers in Ukrainian ("ратифікації Конституції США") while the facts
`ratification` and `Constitution` are English: a description is translated, a tag or a year is not.
`ru-detail-most-tags` failed once, missing `4`; the digit facts `5` and `4` are weak, as a digit can also be written
as a word or appear by chance. The series of `ru-detail-series-publisher` is not a fact either, because its only
value, `Sherlock Holmes`, is already in the request. So the success column says little about the tools; the calls
and characters columns are the measurement.

Gaps in the Test library for [#352](https://github.com/caelum29/calibre-mcp-next/issues/352) (the Library is
not changed here):

- **No long Comments**: the longest Comments is Book 21's, 339 characters, so no `get_book` result comes near the
  6,000-character cap and the cost of Comments is a floor.
- **No Book with more than 4 tags**, and one series with two Books (Sherlock Holmes): "the tags of every Book of
  an author" and "the whole series" questions stay small.
- **Ratings and languages vary little**: almost every rated Book has 5 stars (Book 11 has 4) and every Book but
  Books 5 (`rus`) and 19 (`fra`) is `eng`, so a ratings or languages question cannot tell a right answer from a
  copied one, and no language fact is scored (a model may write `English` for `eng`).
- **Publishers**: 4 values on 7 Books, none on the rest.

#### The `include` checkpoint (#678)

Ticket [#678](https://github.com/caelum29/calibre-mcp-next/issues/678), the proof of
[ADR-0050](../../docs/adr/0050-a-book-line-shows-the-fields-the-agent-asks-for-through-include.md): the 7 detail
cases whose Fields a Book line shows (all but `uk-detail-federalist-description`, which asks for the Comments).
2026-12-17, `claude-haiku-5-5`, deferred, dataset `e1406e695cf5`, the four runs $0.0138 together. Each is

```bash
CALIBRE_MCP_SERVER_URL=<the URL serve printed> pnpm tool:eval --suite detail --mode deferred --case <id>…
```

**Baseline**, $0.0058 (cold prompt cache): the server at `045e89d7`, `main` with `include`
([#677](https://github.com/caelum29/calibre-mcp-next/issues/677)) and without the line that names it. No failures.

| case                        | success | tool calls | characters | characters per tool     |
| --------------------------- | ------- | ---------- | ---------- | ----------------------- |
| en-detail-holmes-ratings    | yes     | 2          | 1061       | calibre_find_books 1061 |
| uk-detail-tags-time-machine | yes     | 1          | 374        | calibre_find_books 374  |
| ru-detail-series-publisher  | yes     | 2          | 1278       | calibre_find_books 1278 |
| en-detail-doyle-years       | yes     | 1          | 460        | calibre_find_books 460  |
| ru-detail-most-tags         | yes     | 1          | 831        | calibre_find_books 831  |
| uk-detail-openintro-tags    | yes     | 1          | 535        | calibre_find_books 535  |
| en-detail-publication-years | yes     | 3          | 1651       | calibre_find_books 1651 |
| total                       | 7/7     | 11         | 6190       | calibre_find_books 6190 |

The three runs below are the server at `45291682`, the same with the line.

**Run 1**, $0.0027. Failure: `ru-detail-most-tags` (missing "4").

| case                        | success | tool calls | characters | characters per tool     |
| --------------------------- | ------- | ---------- | ---------- | ----------------------- |
| en-detail-holmes-ratings    | yes     | 2          | 902        | calibre_find_books 902  |
| uk-detail-tags-time-machine | yes     | 1          | 374        | calibre_find_books 374  |
| ru-detail-series-publisher  | yes     | 2          | 1278       | calibre_find_books 1278 |
| en-detail-doyle-years       | yes     | 1          | 479        | calibre_find_books 479  |
| ru-detail-most-tags         | no      | 1          | 831        | calibre_find_books 831  |
| uk-detail-openintro-tags    | yes     | 1          | 535        | calibre_find_books 535  |
| en-detail-publication-years | yes     | 3          | 1651       | calibre_find_books 1651 |
| total                       | 6/7     | 11         | 6050       | calibre_find_books 6050 |

**Run 2**, $0.0027. No failures.

| case                        | success | tool calls | characters | characters per tool     |
| --------------------------- | ------- | ---------- | ---------- | ----------------------- |
| en-detail-holmes-ratings    | yes     | 2          | 858        | calibre_find_books 858  |
| uk-detail-tags-time-machine | yes     | 1          | 374        | calibre_find_books 374  |
| ru-detail-series-publisher  | yes     | 2          | 1278       | calibre_find_books 1278 |
| en-detail-doyle-years       | yes     | 1          | 460        | calibre_find_books 460  |
| ru-detail-most-tags         | yes     | 1          | 831        | calibre_find_books 831  |
| uk-detail-openintro-tags    | yes     | 1          | 535        | calibre_find_books 535  |
| en-detail-publication-years | yes     | 3          | 1651       | calibre_find_books 1651 |
| total                       | 7/7     | 11         | 5987       | calibre_find_books 5987 |

**Run 3**, $0.0026. No failures.

| case                        | success | tool calls | characters | characters per tool     |
| --------------------------- | ------- | ---------- | ---------- | ----------------------- |
| en-detail-holmes-ratings    | yes     | 2          | 1026       | calibre_find_books 1026 |
| uk-detail-tags-time-machine | yes     | 1          | 374        | calibre_find_books 374  |
| ru-detail-series-publisher  | yes     | 2          | 1278       | calibre_find_books 1278 |
| en-detail-doyle-years       | yes     | 1          | 479        | calibre_find_books 479  |
| ru-detail-most-tags         | yes     | 1          | 831        | calibre_find_books 831  |
| uk-detail-openintro-tags    | yes     | 1          | 535        | calibre_find_books 535  |
| en-detail-publication-years | yes     | 1          | 1199       | calibre_find_books 1199 |
| total                       | 7/7     | 9          | 5722       | calibre_find_books 5722 |

The gate, per case: at most 2 calls on average, no more characters than the baseline (averages of the three
runs), no lower accuracy.

| case                        | calls, average (baseline) | characters, average (baseline) | success (baseline) | gate                 |
| --------------------------- | ------------------------- | ------------------------------ | ------------------ | -------------------- |
| en-detail-holmes-ratings    | 2.0 (2)                   | 929 (1061)                     | 3/3 (1/1)          | passed               |
| uk-detail-tags-time-machine | 1.0 (1)                   | 374 (374)                      | 3/3 (1/1)          | passed               |
| ru-detail-series-publisher  | 2.0 (2)                   | 1278 (1278)                    | 3/3 (1/1)          | passed               |
| en-detail-doyle-years       | 1.0 (1)                   | 473 (460)                      | 3/3 (1/1)          | missed on characters |
| ru-detail-most-tags         | 1.0 (1)                   | 831 (831)                      | 2/3 (1/1)          | missed on accuracy   |
| uk-detail-openintro-tags    | 1.0 (1)                   | 535 (535)                      | 3/3 (1/1)          | passed               |
| en-detail-publication-years | 2.3 (3)                   | 1500 (1651)                    | 3/3 (1/1)          | missed on calls      |

Reading. **"One call instead of three" holds for `include`.** These 7 cases took 9 to 11 calls (1.3 to 1.6 per
case) and about 6,000 characters, with no `calibre_get_book` call in any of the four runs; in the three runs of
2026-12-15 above, before `include`, the same cases took 23 to 25 calls and 15,263 to 20,423 characters. **The line
that names `include` shows no effect of its own here**: the baseline has `include` without it and already made no
`calibre_get_book` call. The tables hold no call arguments, so they do not show which calls passed `include` or saw
the line. The three misses are small and none
points at the line: `en-detail-doyle-years` differs by 19 characters in two runs (a page with the line would be
about 160 longer), `ru-detail-most-tags` failed on a result of the same 831 characters as its passing runs (the
weak digit fact noted above), and `en-detail-publication-years` took 3 calls on the baseline too (three Books named
by title, searched apart). One baseline run against three is thin: it says nothing about a difference this size.

#### The Comments case (#681)

Ticket [#681](https://github.com/caelum29/calibre-mcp-next/issues/681), `comments_chars`: the case that asks for the
Comments, `uk-detail-federalist-description`, which the #678 checkpoint left out. 2026-12-17, `claude-haiku-5-5`,
deferred, dataset `e1406e695cf5`, the four runs $0.0025 together. Each is

```bash
CALIBRE_MCP_SERVER_URL=<the URL serve printed> pnpm tool:eval --suite detail --mode deferred --case uk-detail-federalist-description
```

The baseline is the server at `332e75e0`, `main` with `comments` in `include` and without `comments_chars`
($0.0009, cold prompt cache); the three runs are the server at `2bae86bf`, with it ($0.0008, $0.0005, $0.0003).
All four fail the same way, missing `ratification` and `Constitution` (the Ukrainian answer, see above).

| run      | success | tool calls | characters | characters per tool                           |
| -------- | ------- | ---------- | ---------- | --------------------------------------------- |
| baseline | no      | 2          | 1559       | calibre_get_book 1194, calibre_find_books 365 |
| 1        | no      | 1          | 636        | calibre_find_books 636                        |
| 2        | no      | 2          | 810        | calibre_find_books 810                        |
| 3        | no      | 1          | 636        | calibre_find_books 636                        |

The gate:

| case                             | calls, average (baseline) | characters, average (baseline) | success (baseline) | gate   |
| -------------------------------- | ------------------------- | ------------------------------ | ------------------ | ------ |
| uk-detail-federalist-description | 1.3 (2)                   | 694 (1559)                     | 0/3 (0/1)          | passed |

No run called `calibre_get_book`, where the baseline did. Accuracy is equal only because the case cannot pass on a
Ukrainian answer, so the gate says nothing about the answers; the calls and characters are the measurement.

### Query accuracy, journey cases

Does an agent really get what it was asked for, and in how many calls? The cases stand for the journeys of
the [resolution of #855](https://github.com/caelum29/calibre-mcp-next/issues/855). They live in
`query-accuracy/journeys.json`; cases 25 to 30, the Figure ones, are there
([#975](https://github.com/caelum29/calibre-mcp-next/issues/975)). Cases 23 and 24 ask by topic and wait for
`calibre_find_figures`.

```json
{
  "id": "en-journey-figure-on-page",
  "request": "I'm reading PDF page 39 of book 13. Show me the figure there.",
  "tags": { "intent": "figure", "difficulty": "medium", "language": "en", "source": "synthetic" },
  "expect": { "figure": { "book": 13, "labels": ["2.5"], "pages": [39] }, "budget": 1 }
}
```

- `expect.figure`: a `book` and `labels`, `pages` or both. A run passes when a `calibre_get_figures` result of it
  holds one of the labelled Figures of that Book ("2.2" and "2-2" are one number) or one of the pages shown
  whole. The final answer does not count.
- `budget` is required. Going over it does not fail a run. The runner stops a run at its budget plus 3 calls,
  and that call does not run.
- Every case runs 3 times in each mode. The report gives the runs that passed, the median calls and characters,
  the cases whose median is over budget and what each failed run did. A case counts in the total when most of
  its runs pass. A report, never a gate.
- The lint (`test/scripts/tool-eval/journey-case-lint.test.ts`, in `pnpm check`) refuses a figure case outside
  `journeys.json`, another case inside it, a missing budget and a second expected set.
- The section is "Query accuracy, journeys: <mode>", with a dataset version of its own: it stays outside every
  other score.
- Run it with `pnpm tool:eval --suite journeys --mode deferred`.

One run on 2027-01-02, `claude-haiku-5-5`, deferred, dataset `973b8f6d74b6`, $0.0204: the 6 cases passed all
3 runs, none over budget.

| case                           | passes | calls | budget | characters |
| ------------------------------ | ------ | ----- | ------ | ---------- |
| en-journey-figure-label        | 3/3    | 1     | 1      | 738        |
| uk-journey-figure-title        | 3/3    | 2     | 2      | 1598       |
| en-journey-figure-on-page      | 3/3    | 1     | 1      | 264        |
| uk-journey-figure-on-page      | 3/3    | 1     | 1      | 266        |
| en-journey-table-as-printed    | 3/3    | 1     | 1      | 264        |
| uk-journey-uncaptioned-picture | 3/3    | 1     | 1      | 266        |
