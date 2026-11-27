// CI installs poppler (.github/workflows/ci.yml), so there the real-pdftotext tests must run, not
// skip quietly because the binary went missing from the runner.
import { describe, expect, it } from "vitest";
import { findConverters } from "../src/adapters/converters/local-text-extractor.js";

describe.runIf(process.env["CI"])("converters in CI", () => {
  it("finds pdftotext", () => {
    expect(findConverters(process.env).pdftotext).toMatch(/pdftotext$/);
  });
});
