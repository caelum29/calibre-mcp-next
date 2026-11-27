// The Format name comes from the Content Server and becomes a temp file's extension (PR #89
// review): only a plain extension may reach the filesystem, so `x/../y` cannot leave the temp dir.
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createLocalTextExtractor } from "../../../src/adapters/converters/local-text-extractor.js";

const root = mkdtempSync(join(tmpdir(), "extractor-format-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const bytes = new TextEncoder().encode("text");

describe("createLocalTextExtractor, Format names", () => {
  it.each(["x/../y", "../../etc/passwd", String.raw`a\b`, "", "toolongformat", "ep ub"])(
    "refuses %j as no extractable Format, without converting",
    async (format) => {
      const ebookConvert = join(root, "must-not-run");
      const extractor = createLocalTextExtractor({ converters: { ebookConvert } });
      expect(await extractor.extract({ format, bytes })).toEqual({
        ok: false,
        error: { code: "no_extractable_format", retryable: false, formats: [format] },
      });
    },
  );

  it("writes nothing outside the temp directory for a traversal Format", async () => {
    const extractor = createLocalTextExtractor({ converters: {} });
    await extractor.extract({ format: `x/../../${root.split("/").at(-1)}/escaped`, bytes });
    expect(readdirSync(root)).toEqual([]);
  });

  it("accepts an upper-case Format as its lower-case name", async () => {
    const extractor = createLocalTextExtractor({ converters: {} });
    expect(await extractor.extract({ format: "TXT", bytes })).toEqual({
      ok: true,
      value: { text: "text", converter: "raw" },
    });
  });
});
