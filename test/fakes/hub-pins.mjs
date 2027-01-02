// Stands in for src/domain/models/model-pins.ts in the process test: small files, given by the test.
export const PINNED_FILES = JSON.parse(process.env.CMCP_TEST_PINS ?? "[]");
// what the build of the Index imports beside them: a process with these pins never loads a model
export const EMBEDDER_FILES = PINNED_FILES;
export const RERANKER_FILES = PINNED_FILES;
export const EMBEDDER_MODEL = "acme/embedder";
