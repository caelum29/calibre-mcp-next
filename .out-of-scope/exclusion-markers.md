# Exclusion markers

The server does not subtract any Books from a search on its own: there are no Exclusion markers, the
Old server's Saved searches named with a leading `-` (`-outdated`) whose Books every discovery search
left out unless the caller passed `include_excluded: true` (`caelum29/calibre-mcp` @ `dfe9a8e`,
`src/app/bundles.ts`).

## Why this is out of scope

Decided with Artem on 2026-12-08 in the grilling of #446 (R2-Q1, ADR-0044):

- **Calibre has no such concept.** The `-` prefix was the Old server's own convention. Calibre hides
  Books only through a Virtual library a request names (`vl:"Name"`), or through a per-user library
  restriction on the Content Server, which also refuses that user every `/cdb` write.
- **An unasked subtraction changes every count.** A Book the agent cannot find because of a marker it
  never asked for reads as "the Library has none", the silent zero #452 works to remove.
- **It cost a read per search.** The Old server read the marker list before each discovery search; it
  needed a cache and a 5-second cold timeout after that read held a search for 30 seconds.
- **Nobody uses it.** Artem's five Libraries held no marker on 2026-12-08.

An agent that should leave Books out writes it: `and not search:"=Outdated"`, or works inside a
Virtual library, `vl:"Current"`.

## Reopen if

- A Library owner needs Books hidden from the agent by default while the agent can still write, and a
  Virtual library named in each expression is not enough.

## Prior requests

- #446: "Grill: Bundles and Exclusion markers over Saved searches and Virtual libraries"
