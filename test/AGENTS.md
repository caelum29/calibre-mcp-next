# test/ — tests

`test/` mirrors `src/` group by group (`test/domain/book/` tests `src/domain/book/`). Shared
folders next to it include `fakes/` (in-memory ports and builders), `contracts/` (suites the real
adapter and its fake both pass), `catalog/` (checks over every listed tool) and `fixtures/`
(recorded responses, book variants).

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
- **Content Server adapter tests replay recorded responses** from the Test library, committed
  under `fixtures/content-server/`
  ([ADR-0015](../docs/adr/0015-content-server-tests-replay-recorded-responses.md)).
- **Fakes keep a contract:** each `*.contract.ts` suite in `contracts/` runs against the fake and
  the real adapter alike, so a use-case test cannot pass on behaviour Calibre does not have.
- **A test that needs a real binary** (`pdftotext`, `ebook-convert`) skips with the need in its
  name (`describe.skipIf(PDFTOTEXT === undefined)("… (needs poppler)")`).
- **The Test library** (`assets/test-library/`, gitignored) is only for re-recording fixtures with
  `pnpm record:fixtures`; what it holds and how to rebuild it is in
  [docs/test-library.md](../docs/test-library.md).
- **Under load** (tests time out at 5 s), run `CALIBRE_MCP_TEST_TIMEOUT_MS=60000 pnpm exec vitest run …`;
  never edit `vitest.config.ts` for a timeout (#212). It covers the e2e stdio tests too, which
  keep at least 30 s (#281). `pnpm test` (so `pnpm check`) and `pnpm mutate` set it themselves when
  the load per core is above 1 and the variable is unset, and print one line saying so; `pnpm test`
  leaves CI on Vitest's defaults.
