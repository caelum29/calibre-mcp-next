# Retrieval eval

Checks that the ranking answers every list of the Old server's Baseline
([ADR-0057](../../../docs/adr/0057-parity-is-the-old-servers-three-tiers-checked-on-ranked-lists.md)):
`pnpm eval --gate`. Ported from `test/eval/retrieval/` of the Old server at `dfe9a8e5`.

- `corpus.json`, `corpus/`: 34 Books and the figure inventories of six of them. The texts are written for
  this eval, but 133 and 134, which are public-domain stories. No text of a commercial Book goes in.
- `queries.json`: 113 Golden queries.
- `baseline/`: 339 ranked lists per tier, each file a copy of the Old server's (`hash.json` is its
  `hash-baseline.json`, the other two its `2026-11-19-f4e97cc8-654` reports), reformatted. A pull request
  that changes a file here needs a `## Baseline re-freeze` section with the reason.
- `ranking.ts`: the interface a ranking is connected through.
- `gate.ts`: the gate. It compares 303 lists of Books and Passages per tier; the 36 of Figures are named
  as not reproduced yet. It exits 0 only when all three tiers ran, every list is equal and every signal
  of a model tier agrees: the best cosine within 0.01, whether the rerank ran, whether the match is weak
  (`signal-diff.ts`).
- `connected.ts`: the ranking the gate asks, the ranking use-case over an Index in memory (`corpus-ranking.ts`).
  The model tiers take the models from `CALIBRE_MCP_MODELS_DIR`, by default the folder that `models download` fills.
  Without them both tiers are "not run", so the gate passes only on a computer that has them. The rerank takes
  most of the time: run it on an idle Mac.
- `thresholds.json`, `metrics.ts`, `leak-guard.ts`: the guards of the golden set and the metrics, read by
  their tests only.

`pnpm test` runs the hash tier in `gate-process.test.ts`, with a time limit of its own.
`pnpm mutate` leaves the gate's tests out (`vitest.mutation.config.ts`).
