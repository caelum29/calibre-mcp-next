# One shared send-then-read-back step for Write use-cases

Each Write use-case that can get `write_unconfirmed` keeps its own few lines of "send once; on
`write_unconfirmed`, make one read and ask a domain function whether the write held"
([ADR-0027](../docs/adr/0027-an-unconfirmed-write-is-checked-by-one-read.md)). The project does not
pull that glue into one shared port or function.

## Why this is out of scope

Four use-cases do it on main @ `3f9cb4c`: `fieldsAfterWrite` in `src/app/update-book.ts`,
`writeOne` in `src/app/update-books.ts`, `removedAfterWrite` in `src/app/remove-books.ts`, and
`apply`/`isApplied` in `src/app/change-category-item.ts`. They share two lines (return on success;
pass on any other error) and the rule that a failed read stays unconfirmed. Everything else differs:

- **The read:** `server.book`; `server.bookSummaries` for one Book; `server.bookSummaries` for many
  Books; `items.lookup` for a case-only rename, else a one-row `server.search` for carriers left.
- **What "held" means:** already a domain function next to each write (`changesHeld`, `writeHeld`,
  presence in the read, `isItemChanged`), as ADR-0027 asks.
- **What an unconfirmed write becomes:** the call's error as it is; a per-Book `unconfirmed`
  outcome that stops the bulk loop; an error naming the Books gone and still there
  (`RemovalUnconfirmed`); an error naming the change and its Book count (`ItemChangeUnconfirmed`).

A shared function would take the write, the read, the comparator and both result builders as
arguments: its interface is as large as the 6 to 10 lines it replaces, and each caller still owns
its rule. A port (ADR-0019 bars a shared `src/app/` helper) would need one method per write kind and
move the read-back into an adapter, while ADR-0027 puts it in the use-case. Each copy has its own
tests in `test/app/` for a lost answer confirmed by the read, kept unconfirmed, and a failed read.

## Reopen if

- A fifth write kind gets a read-back whose read and result shape match one of the four, so two
  copies are the same code and not only the same idea.
- A bug shows a copy broke ADR-0027 (wrote twice, retried, or reported a failed read as success)
  that a shared step would have prevented.
- `add-book` gets a read-back (ADR-0027 leaves it unconfirmed until #33 decides).

## Prior requests

- #293: "Grill: send once, then one read-back, in three Write use-cases" (arch review 2026-11-30,
  candidate 8)
