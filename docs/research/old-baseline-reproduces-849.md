# Old Baseline reproduces today

Status: research note, 2026-12-25, for #849. Old code: `caelum29/calibre-mcp` `main` at
[`dfe9a8e5`](https://github.com/caelum29/calibre-mcp/tree/dfe9a8e591bab27fcd695bae54ea7cf9f7774434),
taken as a `git archive` copy with no source, test, threshold or baseline changed. Corpus of every
retrieval number here: the old 34-Book fixture (140 chunks, 9 figure captions, 113 queries), not a
real library.

## Question

1. Do the three frozen retrieval-eval tiers (hash, rerank on, rerank off) still pass unchanged on
   this Mac with Node 24, `onnxruntime-node` 1.30.0 and `@huggingface/transformers` 4.3.2?
2. The old code loads both models with no revision pin. Which revisions are in use, do they equal the
   hub's `main`, and what pin should next's spec name?

## Answer

1. Yes. All three tiers pass. Both model tiers reproduce every top-10 list and every score at the
   reports' 4-decimal precision. The first model-gate run failed on an overloaded machine (a 45 s
   time budget, see [What makes the target unstable](#what-makes-the-target-unstable)).
2. The files in use are byte-identical to the hub's `main` of 2026-12-25. Pin repo id, commit and
   per-file sha256, and do not rely on the `revision` option of transformers.js 4.3.2.

## Environment

| Item                        | Value                                                          |
| --------------------------- | -------------------------------------------------------------- |
| macOS                       | 27.2.1 (26B131)                                                |
| CPU, RAM                    | Apple M1 Max, 10 cores, 32 GB                                  |
| Node                        | 24.15.0                                                        |
| pnpm                        | 12.29.0                                                        |
| `@huggingface/transformers` | 4.3.2                                                          |
| `onnxruntime-node`          | 1.30.0 (with `onnxruntime-common` 1.30.0)                      |
| `onnxruntime-web`           | 1.31.0-dev.20260914-8d85527a0, installed, not the Node backend |
| CPU temperature             | 97-100 °C before the first runs, 93 °C before the passing run  |

`pnpm install --frozen-lockfile` succeeded.

## Results per tier

| Tier       | Baseline it compares with                               | Verdict | List diffs      | Max score delta                     |
| ---------- | ------------------------------------------------------- | ------- | --------------- | ----------------------------------- |
| hash       | `hash-baseline.json` (339 rows of ranks and lists)      | pass    | gate passes     | not compared (ranks and lists only) |
| rerank on  | `reports/2026-11-19-f4e97cc8-654.json` (339 rows)       | pass    | 0 of 339 top-10 | 0.0000 (`maxScore` and `maxRerank`) |
| rerank off | `reports/2026-11-19-f4e97cc8-654-rerankoff.json` (same) | pass    | 0 of 339 top-10 | 0.0000 (`maxScore`)                 |

**Hash tier.** `vitest run test/eval/retrieval`: 40 files, 343 tests passed in 47 s. This includes
`hash-gate.test.ts` (0 broken Hit@1 in hybrid, vector and keyword) and the hash-tier list diff.

**Rerank on.** 226 rows reranked, as in the baseline. Every check `[PASS]`:

- non-regression hybrid, vector, keyword: 0 broken Hit@1; negatives flagged 6/6 (hybrid, vector)
- figure captions: 7 gated queries; hybrid Hit@1 1.000, nDCG@10 1.000
- figure negatives: 3 queries (flagged rate 1.00, inactive check)
- heading front matter: 3/3 in each mode; back-matter trap: 7/7 in each mode
- score drift: 226 rows within ±0.01; golden-set hash matches; list diff 0 changed, 0 allowed

Overall Hit@1 / nDCG@10: hybrid 0.857 / 0.937, vector 0.857 / 0.928, keyword 0.735 / 0.767.

**Rerank off.** Every check `[PASS]`: run is rerank-off (0 reranked rows), 0 broken Hit@1 in each
mode, back-matter trap 7/7 in each mode, golden-set hash matches, list diff 0 changed, 0 allowed.
Overall Hit@1 / nDCG@10: hybrid 0.765 / 0.821, vector 0.796 / 0.900, keyword 0.735 / 0.767.

**Wall time** of `pnpm eval --gate`: 2141 s (rerank on 2130 s, rerank off 11 s). The old docs say
about 8 min. The machine was shared with other heavy processes (1-min load 12 at the start, 15-min
load above 70), so this is not a speed measurement.

The score comparison over all 339 rows of both model tiers was recomputed outside the gate with `jq`
on the report JSONs.

## Model revisions

The old code names `Xenova/multilingual-e5-small` (`src/semantic/model.ts`) and
`onnx-community/bge-reranker-v2-m3-ONNX` (`src/semantic/reranker.ts`), both `dtype: "q8"`, which is
the `onnx/model_quantized.onnx` file (`src/utils/dtypes.js` of transformers.js). The eval ran on a
copy of the model files the installed server uses.

| Repository                               | `main` on 2026-12-25 (commit date)                      |
| ---------------------------------------- | ------------------------------------------------------- |
| `Xenova/multilingual-e5-small`           | `761b726dd34fb83930e26aab4e9ac3899aa1fa78` (2025-07-22) |
| `onnx-community/bge-reranker-v2-m3-ONNX` | `6f5ff65298512715a1e669753bc754d2bc8f367b` (2025-09-01) |

sha256 of the local files. All eight match `main` (LFS files by sha256, the others by git blob id),
and the `resolve/<commit>/<file>` URLs report the same ids.

| Repository | File                        |     Bytes | sha256                                                             |
| ---------- | --------------------------- | --------: | ------------------------------------------------------------------ |
| e5         | `config.json`               |       658 | `cb99455288675345e1a4f411438d5d0adbba5fbd3a67ea4fb03c015433b996c1` |
| e5         | `tokenizer.json`            |  17082730 | `0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39` |
| e5         | `tokenizer_config.json`     |       443 | `a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b` |
| e5         | `onnx/model_quantized.onnx` | 118308185 | `f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193` |
| bge        | `config.json`               |       848 | `122e922dcfed6503c8721e6fe1daf090340c3d95ca7f3aa3a72730b321a51cfd` |
| bge        | `tokenizer.json`            |  17082900 | `8bf8afbfd11306bd872018c53bfdf2e160a56f8edbcf49933324404791c148d3` |
| bge        | `tokenizer_config.json`     |      1203 | `b87c8703482b0300d3da30e201519aa641f6a450f5eb5bf1e624afbf70c74d80` |
| bge        | `onnx/model_quantized.onnx` | 570727094 | `912fc1215c2dbff6499700534bd8d31253af01573861abbfc43afd1fab6cce5d` |

The installed e5 folder also holds the fp32 `onnx/model.onnx` (sha256 `4aa845c2…`, equal to `main`),
which the q8 path does not load. `RERANKER_REVISION` in the old code already names `6f5ff652…`, as
documentation only.

## Is `revision` usable in transformers.js 4.3.2?

`pipeline()` and every `from_pretrained` accept `revision` (`src/pipelines.js`,
`src/tokenization_utils.js`, `src/configs.js`), and a non-`main` revision is cached under
`<cacheDir>/<repo>/<revision>/<file>` (`src/utils/hub.js`). But some helper calls drop it (and
`cache_dir`):

- `get_tokenizer_files` probes `tokenizer_config.json` with empty options
  (`src/utils/model_registry/get_tokenizer_files.js`);
- `get_pipeline_files` reaches `get_model_files`, which reads `config.json` with no revision
  (`src/utils/model_registry/get_model_files.js`).

Probed with a cache holding only the `<revision>/` layout:

| Case                                                                     | e5                                              | bge                                          |
| ------------------------------------------------------------------------ | ----------------------------------------------- | -------------------------------------------- |
| `revision` set, network blocked                                          | fails                                           | fails                                        |
| `revision` set, online                                                   | loads, but asks `main` for `config.json` (kept) | loads, but probes `main` for tokenizer files |
| Default `<repo>/<file>` layout, no `revision`, `allowRemoteModels=false` | loads, no network call                          | loads, no network call                       |

So the old comment (written for 4.2.0) still holds: a `revision` pin breaks offline loads.

## Recommended pin for next

Name in the spec, per model: repository id, commit, and the four files above with their sha256.

- `Xenova/multilingual-e5-small` at `761b726dd34fb83930e26aab4e9ac3899aa1fa78`, q8
- `onnx-community/bge-reranker-v2-m3-ONNX` at `6f5ff65298512715a1e669753bc754d2bc8f367b`, q8

Load them like this: next downloads each file from
`https://huggingface.co/<repo>/resolve/<commit>/<file>`, checks the sha256, stores it as
`<cacheDir>/<repo>/<file>`, then loads with `env.allowRemoteModels = false` and no `revision`
option. This layout is the one the old server already has on disk, so existing installs can be
checked by hash instead of downloading again. The download step was not built or tested here; only
the offline load of that layout was.

## What makes the target unstable

- **45 s soft deadline.** The fixture index is built through `calibre_build_index`, which returns
  "still running" after `TOOL_SOFT_DEADLINE_MS` = 45 000 (`src/shared/deadline.ts`). The harness
  reads that as a failure. First attempt, 1-min load about 180: `indexed 26/34 fixture books`. Second
  attempt, load 12: the index of 140 chunks took 20 s. The failure says nothing about ranking.
- **Exact lists are a macOS rule.** `thresholds.json` `linux` only reports the list diff, because
  ONNX Runtime drifts on Linux runner CPUs (93-108 of 204 lists per nightly, older 17-Book fixture,
  as `thresholds.json` records). Parity has a fixed target on this Mac, not on Linux CI.
- **Hash-tier timeouts.** `thresholds.json` records past timeouts under coverage runners; the limit
  is now 120 s. None timed out here.
- **Slow reranking under load.** Hybrid p95 was 44 s per query in this run.

## Not verified

- One passing run of the model gate on one machine; run-to-run repeatability was not re-measured.
- Intel Macs, other Apple chips and Linux were not run.
- Only `test/eval/retrieval` was run, not the old repository's whole `pnpm test`.
- The model files were copied from the installed server, not downloaded afresh.
- Network traffic during the gate run was not recorded.

## Commands

From a scratch folder, with `<old>` the path of a local clone of `caelum29/calibre-mcp`:

```sh
mkdir -p old models && git -C <old> archive origin/main | tar -x -C old
cp -Rp "$HOME/Library/Application Support/calibre-mcp/index/models/." models/ # only the two repos
cd old && pnpm install --frozen-lockfile
CALIBRE_MCP_INDEX_DIR=$PWD/../idx pnpm vitest run test/eval/retrieval
CALIBRE_MCP_INDEX_DIR=$PWD/../idx \
  CALIBRE_MCP_EVAL_WORK_DIR=$PWD/../work \
  CALIBRE_MCP_EVAL_MODEL_SOURCE=$PWD/../models \
  pnpm eval --gate --out-dir ../reports

find ../models -type f -exec shasum -a 256 {} +
curl -sS https://huggingface.co/api/models/<repo>/revision/main | jq .sha
curl -sS "https://huggingface.co/api/models/<repo>/tree/main?recursive=true"
```
