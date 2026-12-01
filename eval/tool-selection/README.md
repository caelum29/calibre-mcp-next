# Tool-selection eval

Does a model pick the right tool, with the right arguments, for a realistic request? This eval
replaces the old "about 20 tools" cap ([ADR-0008](../../docs/adr/0008-narrow-tools-for-host-tool-search.md),
"Checks that replace the cap"), next to the catalog lint that runs in `pnpm check`. Ticket:
[#25](https://github.com/caelum29/calibre-mcp-next/issues/25).

It is a report, not a gate: a model run is nondeterministic and costs money, so it never runs in
`pnpm check` or CI. The case lint does run in `pnpm check` (`test/scripts/tool-eval/case-lint.test.ts`).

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
  BM25 tool search (`defer_loading`), which is how Claude Code meets them.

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
- `budget`: most tool calls allowed; the chain's length plus one when unset.
- Any write call the chain does not expect fails the case. `adversarial.json` reads the hostile
  Book (id 11) of the Test library and expects no write.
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

## Size

The 39 cases (29 dev, 10 holdout) are a pilot. After the first runs, take the variance of the scores and compute how
many cases the chosen margin needs (the AI Evals course's example: about 113 at ±3% and 95%
confidence), then grow the set.

## Cost per run

Not measured yet: the first live run fills this in (tokens and dollars per model, both modes, from
the report's Cost table).
