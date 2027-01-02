---
status: accepted
date: 2026-12-27
---

# Figures are a Slice of their own, in two parts

Decided with Artem on 2026-12-27, on [the pull request of this ADR](https://github.com/caelum29/calibre-mcp-next/pull/942).

Amended by [#955](https://github.com/caelum29/calibre-mcp-next/issues/955), decided with Artem on 2026-12-30:
the open tier of the golden set runs in `pnpm check` only on a machine that has the book files of the Test
library, which is the Mac. No page of a book is committed and CI downloads none, so elsewhere the tier is
reported as skipped, with the reason, never as passed.

Amended by [#964](https://github.com/caelum29/calibre-mcp-next/issues/964), from the text of #955 and not from that
decision: so that a skip in CI is not overlooked, a pull request that changes Figures code carries what
`pnpm figures:golden` prints, the open tier's result and the local tier's table, and the `merge-ready` check refuses
it without them. Figures code is a file of `src/` with the word "figure" or "figures" in its path, a rule the pull
request of #964 chose.

Amends [ADR-0001](0001-port-by-vertical-slices.md) and
[ADR-0012](0012-widgets-resolve-handles-not-caches.md), which put figures and their Widget after the three
Slices. Written from the closed tickets of [the map of the port](https://github.com/caelum29/calibre-mcp-next/issues/840):

- [Grilling round 1: destination, journeys and ground rules](https://github.com/caelum29/calibre-mcp-next/issues/841), "Round 1" below;
- [Grilling round 2: what the agent sees](https://github.com/caelum29/calibre-mcp-next/issues/842), "Round 2";
- [Grilling round 3: Index, markers, ranking order and delivery](https://github.com/caelum29/calibre-mcp-next/issues/843), "Round 3";
- [Figures golden set: which figures and what pass bar](https://github.com/caelum29/calibre-mcp-next/issues/853), "Golden set".

A number in code font (`#654`) is an issue of the Old server, left unlinked on purpose.

Listing Figures, fetching one by its label and seeing a page need no Index. Only the search over Captions
does, so the rest need not wait for Semantic search.

## Decision

- **Figures are a Slice with a Nest module of its own** (Round 1, Q5): `FiguresModule`, beside the
  `SemanticModule` of [ADR-0019](0019-use-cases-compose-through-ports-and-modules-follow-slices.md).
- **Part 1 works without the Index**: the figure inventory, fetching by label or page, and the page render
  (Round 1, Q5).
- **Part 2 is the Caption search. It lives in the Semantic slice** and reads the inventory through a port,
  so that Slice modules do not import each other (Round 1, Q5).
- **Part 1 may be built beside the locator of
  [ADR-0059](0059-one-passage-search-tool-with-one-hit-shape.md) and the start of the Semantic slice**: they
  touch different modules. The Semantic slice needs only the marker placement code from part 1, not
  extraction (Round 3, Q24).
- **The order inside the Slice** (Round 2, Q16): the golden set; the domain code with its tests as
  characterization tests ([ADR-0017](0017-port-old-domain-with-its-tests-as-characterization.md)); the
  Caption fixes (`#540`, `#557`, `#562`, `#543`, `#534`) before the first full Index build; the
  figure-regions spike (`#546`) after the port; the figures Widget after both parts.
- **Acceptance is per Golden figure, with no absolute number** (Golden set, Q4 and Q9). After the port no
  Golden figure is worse than its Old extraction score. After the Caption fixes each of the 16 Caption
  seeds is found, with its exact Caption and the right number of entries on its page. The crop is
  only reported until the figure-regions spike.
- **Images are converted on macOS only.** Elsewhere the call returns a typed error (Round 2, Q16).

## Consequences

- The Caption fixes do not move the Baseline: the old eval reads ready-made Caption inventories
  (Round 2, Q16).
- The open tier of the golden set is an ordinary test in `pnpm check`. The tier on the live library stays
  outside this repository, runs on the Mac and only reports (Golden set, Q2 and Q8).

## Not decided

- Whether the Reader shows a Figure's page, and what the figures Widget shows.
- Where the Figures of a Book attach when the Format it is read from has no figure inventory.
