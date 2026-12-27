---
status: accepted
date: 2026-12-28
---

# Ordering rules are pure domain functions, and the Index store is tested on its real adapter

Decided with Artem on 2026-12-28, on [the pull request of this ADR](https://github.com/caelum29/calibre-mcp-next/pull/948).

Its decisions are those of
[Grilling round 9: the shape of the Semantic slice's code](https://github.com/caelum29/calibre-mcp-next/issues/946),
"Round 9" below, where Artem said yes to each answer on 2026-12-27. "Round 7" is
[Grilling round 7: Index coverage, one port for the status and the searches](https://github.com/caelum29/calibre-mcp-next/issues/943).

Amends [ADR-0014](0014-test-first-at-seams-agreed-in-the-ticket.md): the double of the use-case seam is a
hand-written fake for every port but the Index store.

A number in code font (`#692`) is an issue of the Old server, left unlinked on purpose.

Parity is checked on top-10 lists
([ADR-0057](0057-parity-is-the-old-servers-three-tiers-checked-on-ranked-lists.md)), and identical lists hang
on details: a list longer than its pool moves RRF ranks. In the Old server one file of 659 lines held ranking
rules, orchestration and the words of notes together. The rule "the best body chunk of a Book, else its best
other chunk" was written three times (`#692`), and tie orders sat in six files. Its Index store had about 25
methods that only passed a call on; stemming happened inside its writer and keyword planning inside its
searches (Round 9, "What the Old server's code looks like").

## Decision

### Ranking

- **Every rule that decides an order is a pure function in one domain group**, each with characterization
  tests: RRF, the best body chunk per Book with its quota, the tie orders, the admission of 30 pairs to the
  rerank, the floor of 0.3, low confidence and the keyword planner (Round 9, Q1).
- **An adapter may call these functions and holds no rule of its own.** SQL keeps only bm25 and an order
  that a domain constant names. The ranking use-case calls ports and passes lists on (Round 9, Q1).

### Index store

- **The Index store is three ports** (Round 9, Q2):
  - a Book writer: one Book in one transaction, the writer's claim, the record of a failure;
  - a candidate search: both halves for a Selection, with everything a hit needs, so that no hit costs a read
    of its own;
  - the coverage of Round 7.
- **The description of the model comes from the `Embedder`**, not from constants the store imports: id,
  dimension and token counter. The Index stores the description it was built with
  ([ADR-0060](0060-the-index-is-built-fresh-with-vectors-and-only-the-cli-downloads-models.md); Round 9, Q2).
- **The Index store has no hand-written fake** (Round 9, Q3). Its test double is the real `node:sqlite`
  adapter on a database in memory, and use-case tests and the hash gate run on it. Fakes stay for the
  `Embedder` (the hash one), the `Reranker` and Book text.

### Language packs

- **The pure parts of a Language pack live in the domain**: detection, stop words, routing and the stem
  version (Round 9, Q8).
- **The stemming algorithms sit behind the existing `Stemmer` port**, which gains a method that takes a
  language. `en` and `ru` stay with the npm package, and the Ukrainian stemmer is vendored in the adapter.
  The use-case passes stems into the domain as data, so the ranking rules stay pure (Round 9, Q8).
- **Today's `stem(word)`, which repairs full-text highlights, does not change before parity** (Round 9, Q8).

## Considered options

- **A hand-written fake of the Index store with a contract suite**, as `test/AGENTS.md` asks of every port.
  Rejected: bm25 is inside parity, and a fake that imitates it would be a second implementation of ranking
  (Round 9, Q3).
- **Vendoring all three stemmers into the domain.** Rejected: two more generated files of about a thousand
  lines each (Round 9, Q8).

## Consequences

- "Fakes keep a contract" in [test/AGENTS.md](../../test/AGENTS.md) gets this exception written into it
  (Round 9, Q3).
