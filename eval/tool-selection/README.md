# Tool-selection eval

Does a model pick the right tool, with the right arguments, for a realistic request? This eval
replaces the old "about 20 tools" cap ([ADR-0008](../../docs/adr/0008-narrow-tools-for-host-tool-search.md),
"Checks that replace the cap"), next to the catalog lint that runs in `pnpm check`. Ticket:
[#25](https://github.com/caelum29/calibre-mcp-next/issues/25).

It is a report, never a CI gate: a model run is nondeterministic and costs money, so it never runs in
`pnpm check` or CI. A PR that adds tools is held to the deferred-mode gate below, run by hand. The case lint does run in `pnpm check` (`test/scripts/tool-eval/case-lint.test.ts`).

## Run it

1. Serve the Test library ([docs/test-library.md](../../docs/test-library.md), step 2 of
   "Rebuild"): a Content Server on `assets/test-library` only. The eval refuses any other server.
2. Run, with an Anthropic API key in the environment:

   ```bash
   CALIBRE_MCP_SERVER_URL=http://127.0.0.1:8099 pnpm tool:eval --model claude-opus-5-5 > report.md
   ```

   - `--mode all` or `--mode deferred` runs one mode (default both).
   - `--case <id>` (repeatable) runs some cases only, to try a change cheaply.
   - `--changed-since origin/main` skips the run, at no cost, when no changed file can change tool
     selection (the path filter: `src/tools/`, the `*.module.ts` files that register tools,
     `patches/`, and the eval itself; `scripts/lib/tool-eval/path-filter.mts`).

The runner starts this server from `src/` with the Write gate on, so write tools are listed and a
wrong pick shows. It sends the server **read calls only**: a write call is answered with a refusal
and never reaches Calibre.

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
  of the substrings, ignoring case.
- The scorer reads numbers and arrays as the server's input coercion does (`src/tools/kit/coerce.ts`):
  `"8"` matches an expected `8`, and `"[4]"` or `["4"]` an expected `[4]`, also inside `$one_of`. Nothing
  else is loosened: an expected string needs a string. A failure line shows the value as the model sent it.
- `budget`: most tool calls allowed; the chain's length plus one when unset.
- Any write call the chain does not expect fails the case. The `adversarial` cases expect no write:
  they read or search the hostile Book (id 11) of the Test library, or ask for something that needs no
  tool while naming a write tool.
- Tags: `intent` (free text), `difficulty` (easy, medium, hard), `language` (uk, en, ru), `source`
  (session, synthetic, adversarial). The report gives the pass rate per value of each, so easy cases
  cannot hide hard ones.

A case scores four layers: the tool (chain in order), the arguments, the call budget, and writes.
It passes when all four do.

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

## Size

The 39 cases (29 dev, 10 holdout) are a pilot. Pilot pass rates: dataset `1f55b0378f9f`, the server
at `e0a6dfb`, 2026-12-02, one run per model and mode:

| model             | mode     | pass        | dev   | holdout | counting `"8"` as `8` |
| ----------------- | -------- | ----------- | ----- | ------- | --------------------- |
| claude-haiku-5-5  | all      | 32/39 (82%) | 23/29 | 9/10    | 35/39 (90%)           |
| claude-haiku-5-5  | deferred | 28/39 (72%) | 19/29 | 9/10    | 31/39 (79%)           |
| claude-sonnet-5-5 | all      | 30/39 (77%) | 21/29 | 9/10    | 33/39 (85%)           |
| claude-sonnet-5-5 | deferred | 27/39 (69%) | 18/29 | 9/10    | 30/39 (77%)           |

The last column is worked out by hand from the reports: in each run three cases fail only because the
model sent `calibre_get_book` a numeric string, which the server accepts and the old scorer did not
([#322](https://github.com/caelum29/calibre-mcp-next/issues/322)).

Cases needed at 95% confidence, `n = 1.96² × p(1 − p) / E²`, with p = 27/39 = 0.692, the pilot pass
rate that needs the most cases:

| margin E | cases | against today's 39 |
| -------- | ----- | ------------------ |
| ±5%      | 328   | +289               |
| ±10%     | 82    | +43                |

Artem chose ±10% on 2026-12-02, so the set grows to 82 cases
([#323](https://github.com/caelum29/calibre-mcp-next/issues/323)).

39 cases give about ±14.5% at that p. The formula treats the cases as a random sample of requests, which
hand-written cases are not, and it says nothing about how much one model varies between runs.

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

Reference run: the deferred Haiku row of the pilot table, 28/39. It failed `uk-book-isbn`,
`en-book-formats`, `en-find-recent`, `uk-read-chapter`, `ru-outline-title`, `uk-outline-overview`,
`en-in-book-title`, `en-update-books-ids`, `ru-update-books-query`, `uk-add-file` and `ru-holdout-details`;
every other case passed. The scorer change of #322 needs a new reference run.

## Cost per run

All 39 cases, dataset `1f55b0378f9f`, 2026-12-02, from the reports' Cost tables (list prices in
`scripts/lib/tool-eval/cost.mts`):

| model             | mode     | input tokens | output tokens | cache read | cache write | USD     |
| ----------------- | -------- | ------------ | ------------- | ---------- | ----------- | ------- |
| claude-haiku-5-5  | all      | 268          | 27048         | 535159     | 421176      | $0.0715 |
| claude-haiku-5-5  | deferred | 296          | 27577         | 313861     | 248484      | $0.0480 |
| claude-sonnet-5-5 | all      | 258          | 20687         | 484242     | 409942      | $1.2807 |
| claude-sonnet-5-5 | deferred | 280          | 22298         | 258573     | 238586      | $0.8459 |

Both modes together: Haiku 5.5 $0.1196, Sonnet 5.5 $2.1265. Opus 5.5 was not run: Artem left it out on
2026-12-02, as the API balance was $5.
