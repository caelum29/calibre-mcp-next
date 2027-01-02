// Stands in for src/domain/models/model-pins.ts in the process test: small files, given by the test.
export const PINNED_FILES = JSON.parse(process.env.CMCP_TEST_PINS ?? "[]");
