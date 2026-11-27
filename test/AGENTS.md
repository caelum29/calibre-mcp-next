# test/ — tests

`test/` mirrors `src/` group by group (`test/domain/book/` tests `src/domain/book/`). Shared
folders next to it include `fakes/` (in-memory ports and builders), `contracts/` (suites the real
adapter and its fake both pass), `catalog/` (checks over every listed tool) and `fixtures/`
(recorded responses, book variants).

- **The main seam is the use-case** in `src/app/`, driven with the in-memory port fakes from
  `fakes/` through its public interface; no `vi.mock` of our own modules
  ([ADR-0014](../docs/adr/0014-test-first-at-seams-agreed-in-the-ticket.md)).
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
