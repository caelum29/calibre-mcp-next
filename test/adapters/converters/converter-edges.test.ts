// Edges of running a converter that the synthetic books never reach: a path that vanished after
// discovery, one that cannot be executed, a converter that succeeds without writing its output, and one that is
// killed (#962).
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createLocalTextExtractor } from "../../../src/adapters/converters/local-text-extractor.js";

const root = mkdtempSync(join(tmpdir(), "converter-edges-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const pdf = { format: "pdf", bytes: new TextEncoder().encode("%PDF") };

describe.skipIf(process.platform === "win32")("a converter run", () => {
  it("names pdftotext missing when its path vanished after discovery", async () => {
    const extractor = createLocalTextExtractor({ converters: { pdftotext: join(root, "gone", "pdftotext") } });
    expect(await extractor.extract(pdf)).toEqual({
      ok: false,
      error: { code: "converter_missing", retryable: false, format: "pdf", converter: "pdftotext" },
    });
  });

  it("fails the extraction when the converter cannot be executed", async () => {
    const pdftotext = join(root, "not-executable");
    writeFileSync(pdftotext, "#!/bin/sh\nexit 0\n");
    chmodSync(pdftotext, 0o644);
    const result = await createLocalTextExtractor({ converters: { pdftotext } }).extract(pdf);
    expect(result).toMatchObject({ ok: false, error: { code: "extraction_failed", retryable: true, format: "pdf" } });
  });

  it("fails the extraction when the converter exits 0 without writing text", async () => {
    const pdftotext = join(root, "silent");
    writeFileSync(pdftotext, "#!/bin/sh\nexit 0\n");
    chmodSync(pdftotext, 0o755);
    expect(await createLocalTextExtractor({ converters: { pdftotext } }).extract(pdf)).toEqual({
      ok: false,
      error: { code: "extraction_failed", retryable: false, format: "pdf", detail: "pdftotext wrote no text" },
    });
  });
});

/** An executable stand-in converter that runs `body`. */
function standIn(name: string, body: string): string {
  const path = join(root, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

const KILLED = "kill -9 $$";
const epub = { format: "epub", bytes: new TextEncoder().encode("PK") };

describe.skipIf(process.platform === "win32")("a converter that is killed (#962)", () => {
  it("fails the extraction as one to try again", async () => {
    const pdftotext = standIn("killed", KILLED);
    expect(await createLocalTextExtractor({ converters: { pdftotext } }).extract(pdf)).toEqual({
      ok: false,
      error: {
        code: "extraction_failed",
        retryable: true,
        format: "pdf",
        detail: "pdftotext exited with code none (killed)",
      },
    });
  });

  it("is tried once more as plain text when its Markdown run was the one killed", async () => {
    const ebookConvert = standIn(
      "killed-markdown",
      `case "$3" in *markdown*) ${KILLED};; esac\nprintf 'plain words' > "$2"`,
    );
    expect(await createLocalTextExtractor({ converters: { ebookConvert } }).extract(epub)).toMatchObject({
      ok: true,
      value: { text: "plain words", converter: "ebook-convert:plain" },
    });
  });

  it("fails the extraction as one to try again when both its runs were killed", async () => {
    const ebookConvert = standIn("killed-twice", KILLED);
    const result = await createLocalTextExtractor({ converters: { ebookConvert } }).extract(epub);
    expect(result).toMatchObject({ ok: false, error: { code: "extraction_failed", retryable: true, format: "epub" } });
  });
});
