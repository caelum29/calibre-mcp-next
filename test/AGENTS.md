# test/ — tests

`test/` mirrors `src/` group by group (`test/domain/book/` tests `src/domain/book/`). Shared
folders next to it include `fakes/` (in-memory ports and builders), `contracts/` (suites the real
adapter and its fake both pass), `catalog/` (checks over every listed tool) and `fixtures/`
(recorded responses, book variants). `eval/` mirrors nothing: the retrieval eval's corpus, Baselines and
gate ([its README](eval/retrieval/README.md)), and the Figures golden set ([its README](eval/figures/README.md)).

- **The main seam is the use-case** in `src/app/`, driven with the in-memory port fakes from
  `fakes/` through its public interface; no `vi.mock` of our own modules
  ([ADR-0014](../docs/adr/0014-test-first-at-seams-agreed-in-the-ticket.md)).
- **A RED commit** (`test(<scope>): failing test for #<n>`,
  [ADR-0014](../docs/adr/0014-test-first-at-seams-agreed-in-the-ticket.md)) is the failing tests
  plus the smallest `src/` change that lets lint and typecheck pass: a typed stub that throws
  `not implemented` for each new export or method the tests call, or the new signature of an
  existing function with its old body. A stub defined inside a factory function captures one of
  its closure variables (name it in the error message); a stub that captures nothing fails
  `unicorn/consistent-function-scoping`. Behaviour waits for the GREEN commit, so only the tests
  fail. The pre-commit hook formats the staged files, so the commit needs no formatter run first.
  The pre-commit hook refuses a staged edit to a RED line and names the fix.
- **Check each expected value the ticket gives before the RED commit**, since its lines freeze
  ([ADR-0014](../docs/adr/0014-test-first-at-seams-agreed-in-the-ticket.md)). For a value the
  ticket keeps (an escaping rule, a query form, a line format), check it against an existing test,
  a recording or the output of code the ticket does not change, and write the checked literal into
  the test: #395 gave `tags:"~^\.net$"`, while the `.NET` test in
  `domain/library/category-item.test.ts` pins `tags:"~^\\.NET$"`. For the behaviour the ticket
  changes, check it against a recording or the fact the ticket rests on: #431 gave
  `- #read: 2026-02-28 → 2026-03-01` for Book 12, whose recorded `2026-02-28T22:00:00+00:00` is
  already 2026-03-01 at UTC+2. When a check disagrees with the ticket, the RED test uses the
  checked value, and the PR lists it under `## Deviations` with the ticket's value and where the
  checked one came from.
- **Content Server adapter tests replay recorded responses** from the Test library, committed
  under `fixtures/content-server/`
  ([ADR-0015](../docs/adr/0015-content-server-tests-replay-recorded-responses.md)).
- **Fakes keep a contract:** each `*.contract.ts` suite in `contracts/` runs against the fake and
  the real adapter alike, so a use-case test cannot pass on behaviour Calibre does not have.
  The Index store is the one port with no hand-written fake: use-case tests run on its real
  `node:sqlite` adapter with a database in memory
  ([ADR-0062](../docs/adr/0062-ordering-rules-are-pure-and-the-index-store-has-no-fake.md)).
  The ContentServer contract lies in one `content-server-<capability>.contract.ts` file per capability
  (ADR-0046; Metadata lookup stays in `metadata-lookup.contract.ts`), composed by
  `content-server.contract.ts`; its recording targets lie in `fakes/record-targets/<capability>.ts`,
  assembled by `fakes/record-targets.ts`. A new capability adds files.
- **A test that needs a real binary** (`pdftotext`, `ebook-convert`) skips with the need in its
  name (`describe.skipIf(PDFTOTEXT === undefined)("… (needs poppler)")`).
- **The Test library** (`assets/test-library/`, gitignored) is for re-recording fixtures with
  `pnpm record:fixtures` and, as a disposable copy, for live checks (`pnpm test-library:serve`, `pnpm test-library:call`); what it holds and how to rebuild it is in
  [docs/test-library.md](../docs/test-library.md).
- **Test timeouts:** run tests as `pnpm test <files>`, not `pnpm exec vitest`: outside CI, with
  `CALIBRE_MCP_TEST_TIMEOUT_MS` unset, it sets a 60 s test and hook timeout on every run, whatever
  the load, as `pnpm check` does through it (#774); CI keeps Vitest's defaults. `pnpm mutate` raises
  it only when the load per core is above 1. Set the variable only to force a value. It covers the
  e2e stdio tests too, which keep at least 30 s (#281). Never edit `vitest.config.ts` for a timeout
  (#212).
