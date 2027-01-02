// The pinned files of the e5 embedder and the bge reranker, q8 (#849). Only data: the process test
// of `models download` swaps this module for small files.
import type { ModelFile } from "./model-file.js";

export const PINNED_FILES: readonly ModelFile[] = [];
