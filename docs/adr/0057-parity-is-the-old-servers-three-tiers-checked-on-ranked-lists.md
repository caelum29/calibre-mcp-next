---
status: accepted
date: 2026-12-27
---

# Parity is the Old server's three tiers, checked on ranked lists

Decided with Artem on 2026-12-27, on [the pull request of this ADR](https://github.com/caelum29/calibre-mcp-next/pull/942).

Amends [ADR-0005](0005-port-semantic-search-behind-the-eval-gate.md): what the Baseline holds, what is
compared with it, and where each tier runs. Amends
[ADR-0014](0014-test-first-at-seams-agreed-in-the-ticket.md): `pnpm frozen:check` guards the Baseline files
too (Round 9, Q6). Written from the closed tickets of [the map of the port](https://github.com/caelum29/calibre-mcp-next/issues/840):

- [Grilling round 1: destination, journeys and ground rules](https://github.com/caelum29/calibre-mcp-next/issues/841), "Round 1" below;
- [Grilling round 3: Index, markers, ranking order and delivery](https://github.com/caelum29/calibre-mcp-next/issues/843), "Round 3";
- [Old Baseline reproduces today on this Mac with the pinned runtime](https://github.com/caelum29/calibre-mcp-next/issues/849), "Baseline run".

One record was decided with Artem on 2026-12-27 after this ADR was written. Every sentence that cites it was
added later, on [the pull request that brought it](https://github.com/caelum29/calibre-mcp-next/pull/948):

- [Grilling round 9: the shape of the Semantic slice's code](https://github.com/caelum29/calibre-mcp-next/issues/946), "Round 9".

Another was decided with Artem on 2026-12-29. Every sentence that cites it was added later, on [the pull request that brought it](https://github.com/caelum29/calibre-mcp-next/pull/954):

- [Do `variants[]` recover the cross-lingual misses?](https://github.com/caelum29/calibre-mcp-next/issues/850), "Variants measurement".

A third was decided with Artem on 2027-01-02, on [the pull request that brought it](https://github.com/caelum29/calibre-mcp-next/pull/1009): in which
two steps the 339 lists are reproduced.

A number in code font (`#654`) is an issue of the Old server, left unlinked on purpose.

ADR-0005 says the Semantic slice is done when it ranks exactly as the Old server does. Since then the
Old server fixed the two bugs that ADR-0005 postpones, and locked more of its ranking. This ADR says
which Old server is meant and what "exactly" covers.

## Decision

- **The Baseline is the three tiers of the Old server's `main` at `dfe9a8e5`**: hash, rerank on, rerank
  off (Round 1, Q4).
- **It includes the two fixes ADR-0005 postpones**, `#654` (Ukrainian stemmed as Russian) and `#634`
  (identifiers such as `c++`). It also includes the RRF weights 1.0/1.0, the rerank floor 0.3, the text
  normalisation of index version 5, the matter kinds and the keyword planner (Round 1, Q4).
- **The runtime is pinned**: ONNX Runtime 1.30.0 and transformers.js 4.3.2 (Round 1, Q4). Each model
  repository is pinned at a commit with a sha256 per file, and loaded offline without the `revision`
  option, which breaks offline loads (Baseline run).
- **Parity is checked on the ranking use-case, by its top-10 lists.** Tool shape, hit contents and hints
  are free from day one (Round 1, Q4).
- **Figure indexing is inside parity**: the golden set holds 9 figure-caption queries, and the eval runs
  figure markers through the real path (Round 1, Q4). Note of 2027-01-02: `queries.json` of the Old server at
  `dfe9a8e5` has 12 queries for Figures, which make the 36 lists of the next point.
- **The 339 lists are reproduced in two steps** (2027-01-02). 303 of them are lists of Books or Passages: the ranking
  use-case passes them first in the hash tier, then also in both model tiers. The other 36 are lists of Figures, and
  join when Figures can be searched: the ticket of `calibre_find_figures` passes all 339 in all three tiers. Until then
  the gate names the 36 as not reproduced yet, and never counts them as passed.
- **The eval compares a hit with the Baseline by its span in the text that holds figure markers**
  (Round 9, Q5 as amended on 2026-12-28). The offsets of a Passage point into the clean Book text
  ([ADR-0061](0061-figures-are-pointers-and-markers-live-only-in-the-indexs-view.md)), so beside the Passage
  the ranking use-case answers per hit what only the eval reads: that span, the scores and whether the rerank
  ran. None of the three goes on the wire. The matter kind is part of the hit, as
  [ADR-0059](0059-one-passage-search-tool-with-one-hit-shape.md) says.
- **`pnpm frozen:check` guards the Baseline files** (Round 9, Q6). A pull request that changes one fails in
  CI unless its body has a `## Baseline re-freeze` section with the reason; without the guard a Baseline can
  be frozen again in silence, and the gate sees nothing. This widens the check of
  [ADR-0014](0014-test-first-at-seams-agreed-in-the-ticket.md), which guards test lines only. The change of
  the check is a Deviation of the pull request that makes it.
- **The hash gate stays out of mutation runs** (Round 9, Q7). Stryker mutates the ranking code against its
  characterization tests only: the gate covers nearly all of ranking, so each mutant would run the whole
  corpus, and [ADR-0036](0036-mutation-testing-is-a-signal-never-a-gate.md) already makes mutation a signal
  and not a gate.
- **The hash tier runs in `pnpm test` on every pull request. The model tiers run on the Mac** with
  `pnpm eval --gate`, and a pull request that touches the pipeline pastes the result. There is no nightly
  Linux gate, and the Linux tolerance rule is not carried (Round 3, Q22).
- **Every ranking change comes after parity**, as an issue of its own with a re-frozen Baseline
  (Round 1, Q4), in this order (Round 3, Q23):
  1. duplicates collapse in results (`#607`);
  2. `low_confidence` calibrated per scope (`#606`);
  3. one pre-registered known-item measurement with three arms: the metadata row as a rerank candidate, a
     term-coverage bonus, a Book-level vector;
  4. long-book bias (`#633`);
  5. cross-lingual centring (`#609`), only if the agent eval shows that `variants[]` does not close the
     journey of a Ukrainian or Russian question answered only in English Books. The hit@5 of the judged
     queries does not decide this (Variants measurement).
- **The float16 vector cache may come at any time**, since it does not change ranking (Round 3, Q23).
- **The judged pipeline (`judged-*`) is ported with the first ranking change**, not before (Round 3, Q23).

## Considered options

- **A nightly Linux gate for the model tiers.** Rejected: in the Old server it failed unseen behind
  `continue-on-error` for ten nights and never became blocking (`#364`) (Round 3, Q22).

## Consequences

- The target is reachable today: on 2026-12-25 all three tiers passed on the Mac, with 0 of 339 lists
  changed and a score delta of 0.0000 in both model tiers (Baseline run). That is one passing run on one
  machine.
- About 11 s per warm hybrid search is accepted for the first version: rerank is on by default, with no
  fast mode and no speed parameter (Round 1, Q3).

## Not decided

- When the stems are rebuilt for stress marks in Cyrillic words (`#741`). Round 3 says both that it changes
  stems against the Baseline and so comes after parity (Q19), and that it may come at any time because it does
  not change ranking (Q23).
