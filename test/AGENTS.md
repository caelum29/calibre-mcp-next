# test/ — tests

`test/` mirrors `src/` group by group (`test/domain/book/` tests `src/domain/book/`). Beside the
mirror: `fakes/` (in-memory ports and builders), `contracts/` (suites the real adapter and its
fake both pass), `catalog/` (checks over every listed tool), `e2e/`, `hooks/`, `scripts/`.

- **The main seam is the use-case** in `src/app/`, driven with the in-memory port fakes from
  `fakes/`. Test at the seams the ticket names, through public interfaces; no `vi.mock` of our own
  modules ([ADR-0014](../docs/adr/0014-test-first-at-seams-agreed-in-the-ticket.md)).
- **Fakes keep a contract:** each suite in `contracts/` runs against the fake and the real adapter
  alike, so a use-case test cannot pass on behaviour Calibre does not have.
- **A test that needs a real binary** (`pdftotext`, `ebook-convert`) skips with the need in its
  name (`describe.skipIf(PDFTOTEXT === undefined)("… (needs poppler)")`).
- **The Test library** (`assets/test-library/`, gitignored) is only for re-recording fixtures with
  `pnpm record:fixtures`; what it holds and how to rebuild it is in
  [docs/test-library.md](../docs/test-library.md).
