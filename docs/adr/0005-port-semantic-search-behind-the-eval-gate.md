---
status: accepted
date: 2026-11-25
---

# Port semantic search behind the old retrieval eval gate, then improve

Amended by [ADR-0057](0057-parity-is-the-old-servers-three-tiers-checked-on-ranked-lists.md) (proposed): the
Baseline is the Old server at `dfe9a8e5`, which already holds the fixes of old #654 and old #634.

The Semantic slice ports the old retrieval eval first, before any search code: its fixture corpus, the
113 Golden queries, the metrics (Hit@1, Recall@5, MRR, nDCG@10), the top-10 list diff and the hash-tier
gate that runs in `pnpm test`. Then it ports the pipeline (chunking, `multilingual-e5-small` embeddings,
the `node:sqlite` Index, Hybrid ranking with RRF, the optional `bge-reranker-v2-m3` stage, the `en`,
`ru` and `uk` Language packs) behind ports such as `Embedder`, `VectorStore` and `Reranker`. The slice is
done when the gate passes against the old server's Baseline, meaning the rewrite ranks exactly as the
old server does. The model and Index choices stay as the old server's decisions D-001, D-010 and D-011
locked them.

Known ranking bugs (old #654: Ukrainian words stemmed as Russian; old #634: identifiers such as `c++`
never match the keyword half) are fixed only after parity, each as a re-frozen Baseline with its reason.
Fixing them during the port would make a porting mistake indistinguishable from an intended change.
The old research tooling (`judged-*`, `pool-analysis`) stays in the old repository until needed.
