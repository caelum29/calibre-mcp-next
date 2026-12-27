---
status: accepted
date: 2026-12-27
---

# Parity is the Old server's three tiers, checked on ranked lists

Decided with Artem on 2026-12-27, on [the pull request of this ADR](https://github.com/caelum29/calibre-mcp-next/pull/942).

Amends [ADR-0005](0005-port-semantic-search-behind-the-eval-gate.md): what the Baseline holds, what is
compared with it, and where each tier runs. Written from the closed tickets of [the map of the port](https://github.com/caelum29/calibre-mcp-next/issues/840):

- [Grilling round 1: destination, journeys and ground rules](https://github.com/caelum29/calibre-mcp-next/issues/841), "Round 1" below;
- [Grilling round 3: Index, markers, ranking order and delivery](https://github.com/caelum29/calibre-mcp-next/issues/843), "Round 3";
- [Old Baseline reproduces today on this Mac with the pinned runtime](https://github.com/caelum29/calibre-mcp-next/issues/849), "Baseline run".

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
  figure markers through the real path (Round 1, Q4).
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
     journey of a Ukrainian or Russian question answered only in English Books.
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

- Which result moves cross-lingual centring up: the open ticket [Do `variants[]` recover the cross-lingual misses?](https://github.com/caelum29/calibre-mcp-next/issues/850)
  and Round 3, Q23 name different ones.
- When the stems are rebuilt for stress marks in Cyrillic words (`#741`). Round 3 says both that it changes
  stems against the Baseline and so comes after parity (Q19), and that it may come at any time because it does
  not change ranking (Q23).
