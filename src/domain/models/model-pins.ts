// The pinned files of the e5 embedder and the bge reranker, q8 (#849). Only data: the process test
// of `models download` swaps this module for small files.
import type { ModelFile } from "./model-file.js";

/** The id of the model that makes the vectors; the Index compares it with its own. */
export const EMBEDDER_MODEL = "Xenova/multilingual-e5-small";

const E5 = { repository: EMBEDDER_MODEL, commit: "761b726dd34fb83930e26aab4e9ac3899aa1fa78" };

const BGE = {
  repository: "onnx-community/bge-reranker-v2-m3-ONNX",
  commit: "6f5ff65298512715a1e669753bc754d2bc8f367b",
};

/** The files of the `Embedder`. */
export const EMBEDDER_FILES: readonly ModelFile[] = [
  {
    ...E5,
    path: "config.json",
    bytes: 658,
    sha256: "cb99455288675345e1a4f411438d5d0adbba5fbd3a67ea4fb03c015433b996c1",
  },
  {
    ...E5,
    path: "tokenizer.json",
    bytes: 17_082_730,
    sha256: "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39",
  },
  {
    ...E5,
    path: "tokenizer_config.json",
    bytes: 443,
    sha256: "a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b",
  },
  {
    ...E5,
    path: "onnx/model_quantized.onnx",
    bytes: 118_308_185,
    sha256: "f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193",
  },
];

/** The files of the `Reranker`. */
export const RERANKER_FILES: readonly ModelFile[] = [
  {
    ...BGE,
    path: "config.json",
    bytes: 848,
    sha256: "122e922dcfed6503c8721e6fe1daf090340c3d95ca7f3aa3a72730b321a51cfd",
  },
  {
    ...BGE,
    path: "tokenizer.json",
    bytes: 17_082_900,
    sha256: "8bf8afbfd11306bd872018c53bfdf2e160a56f8edbcf49933324404791c148d3",
  },
  {
    ...BGE,
    path: "tokenizer_config.json",
    bytes: 1203,
    sha256: "b87c8703482b0300d3da30e201519aa641f6a450f5eb5bf1e624afbf70c74d80",
  },
  {
    ...BGE,
    path: "onnx/model_quantized.onnx",
    bytes: 570_727_094,
    sha256: "912fc1215c2dbff6499700534bd8d31253af01573861abbfc43afd1fab6cce5d",
  },
];

export const PINNED_FILES: readonly ModelFile[] = [...EMBEDDER_FILES, ...RERANKER_FILES];
