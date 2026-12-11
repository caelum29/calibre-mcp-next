# One port and one DI token per Content Server capability

The `ContentServer` port stays one interface bound to one `CONTENT_SERVER` token, split by capability
only behind it (the fake, the contract, the recording targets and the adapter). The project does not
give each capability (Library, Book records, Book files, Full text, Annotations, Notes, Categories,
Metadata lookup) its own port and token, as `ContentServerWrites` has
([ADR-0046](../docs/adr/0046-content-server-port-stays-one-and-its-parts-split-by-capability.md),
option C of #542).

## Why this is out of scope

Measured on main @ `48e321a` on 2026-12-11, after #549, #550 and #551 had merged:

- **The port file did not collide.** 20 first-parent PRs since 2026-11-25 touched
  `src/app/ports/content-server.ts`; none of them was open at the same time as another of the 20
  (`created_at` to `merged_at` compared pairwise). The working rule against parallel tickets that
  share a `src/` module already covers it. Since the split the port file, `calibre-core.module.ts`,
  `write.module.ts` and `curation.module.ts` had no change in the next 1.5 days, through #578, #580, #582 and #584.
- **C moves churn, it does not remove it.** 15 of the 20 port PRs added or changed a method of an
  existing capability; under C they edit a per-capability port file instead of this one. Only a new
  capability (lookup, Notes, Annotations, Categories, write access) would add a token to
  `src/calibre-core.module.ts` (19 PRs in the same period) and a binding to a Slice module (27 PRs
  together): two files that already churn.
- **The honest dependency view is available without tokens.** A use-case names the methods it calls
  with `Pick<ContentServer, …>`, and an architecture test keeps it so (#591, #592, PR #593,
  [ADR-0048](../docs/adr/0048-use-cases-name-the-content-server-methods-they-call.md)). No use-case
  calls more than four methods; `get-book` would need three tokens under C.
- **The fake stays one class** over one shared state (ADR-0046, Q4): `new FakeContentServer(options)`
  appears in 189 places in 107 files, and separate fake classes would need a composing factory.

## Reopen if

- Two PRs that change `src/app/ports/content-server.ts` are open at once and conflict in that file,
  twice within one month.
- A capability needs a different lifetime, transport or Slice gate than the other seven (as
  `ContentServerWrites` does for the write gate), so one token cannot bind it.

## Prior requests

- #547: "Grill: one port and token per Content Server capability (option C of #542)"
