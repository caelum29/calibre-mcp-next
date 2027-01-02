// The local converter adapter where no real converter is needed: finding the binaries, plain
// text, a missing converter, the time limit and ebook-convert's retry as plain text. Stand-in
// converters are small shell scripts (POSIX only).
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createLocalTextExtractor, findConverters } from "../../../src/adapters/converters/local-text-extractor.js";

const root = mkdtempSync(join(tmpdir(), "converters-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** An executable shell script at `<root>/<dir>/<name>`; returns its path. */
function script(dir: string, name: string, body: string): string {
  mkdirSync(join(root, dir), { recursive: true });
  const path = join(root, dir, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

const bytes = (text: string) => new TextEncoder().encode(text);

describe("findConverters", () => {
  it("finds pdftotext and ebook-convert on PATH", () => {
    const pdftotext = script("bin-a", "pdftotext", "exit 0");
    const ebookConvert = script("bin-b", "ebook-convert", "exit 0");
    const env = { PATH: [join(root, "bin-a"), join(root, "bin-b")].join(":") };
    expect(findConverters(env, { extraDirs: [] })).toEqual({ pdftotext, ebookConvert });
  });

  it("finds nothing where nothing is installed", () => {
    expect(findConverters({ PATH: join(root, "empty") }, { extraDirs: [] })).toEqual({
      pdftotext: undefined,
      ebookConvert: undefined,
    });
  });

  it("looks for sips on macOS only, where a program of that name converts images", () => {
    const sips = script("bin-sips", "sips", "exit 0");
    const found = (["darwin", "linux"] as const).map(
      (platform) => findConverters({ PATH: join(root, "bin-sips") }, { extraDirs: [], platform }).sips,
    );
    expect(found).toEqual([sips, undefined]);
  });

  it("also looks in the install directories an MCP client's short PATH leaves out", () => {
    const pdftotext = script("homebrew", "pdftotext", "exit 0");
    expect(findConverters({ PATH: "" }, { extraDirs: [join(root, "homebrew")] }).pdftotext).toBe(pdftotext);
  });
});

describe.skipIf(process.platform === "win32")("createLocalTextExtractor", () => {
  it("reads a TXT Format as UTF-8 without a converter", async () => {
    const extractor = createLocalTextExtractor({ converters: {} });
    expect(await extractor.extract({ format: "txt", bytes: bytes("Маяк\n") })).toEqual({
      ok: true,
      value: { text: "Маяк\n", converter: "raw" },
    });
  });

  it("names pdftotext when no PDF converter is installed", async () => {
    const extractor = createLocalTextExtractor({ converters: {} });
    expect(await extractor.extract({ format: "pdf", bytes: bytes("%PDF") })).toEqual({
      ok: false,
      error: { code: "converter_missing", retryable: false, format: "pdf", converter: "pdftotext" },
    });
  });

  it("names ebook-convert when an EPUB cannot be converted", async () => {
    const extractor = createLocalTextExtractor({ converters: {} });
    expect(await extractor.extract({ format: "epub", bytes: bytes("PK") })).toEqual({
      ok: false,
      error: { code: "converter_missing", retryable: false, format: "epub", converter: "ebook-convert" },
    });
  });

  it("falls back to ebook-convert for a PDF when pdftotext is missing", async () => {
    const ebookConvert = script("fallback", "ebook-convert", `printf 'from calibre' > "$2"`);
    const extractor = createLocalTextExtractor({ converters: { ebookConvert } });
    expect(await extractor.extract({ format: "pdf", bytes: bytes("%PDF") })).toEqual({
      ok: true,
      value: { text: "from calibre", converter: "ebook-convert" },
    });
  });

  it("stops a converter at the time limit", async () => {
    const pdftotext = script("slow", "pdftotext", "sleep 5");
    const extractor = createLocalTextExtractor({ converters: { pdftotext }, timeoutMs: 200 });
    const started = Date.now();
    const result = await extractor.extract({ format: "pdf", bytes: bytes("%PDF") });
    expect(result).toEqual({
      ok: false,
      error: { code: "conversion_timeout", retryable: true, format: "pdf", seconds: 0.2 },
    });
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it("retries ebook-convert as plain text when the Markdown writer fails", async () => {
    const ebookConvert = script(
      "retry",
      "ebook-convert",
      `case "$3" in *markdown*) echo "ValueError: could not convert string to float" >&2; exit 1;; esac
printf 'plain words' > "$2"`,
    );
    const extractor = createLocalTextExtractor({ converters: { ebookConvert } });
    expect(await extractor.extract({ format: "azw3", bytes: bytes("x") })).toEqual({
      ok: true,
      value: { text: "plain words", converter: "ebook-convert:plain" },
    });
  });

  it("does not retry an encrypted book as plain text", async () => {
    const ebookConvert = script("drm", "ebook-convert", `echo "calibre.ebooks.DRMError: $1" >&2; exit 1`);
    const extractor = createLocalTextExtractor({ converters: { ebookConvert } });
    expect(await extractor.extract({ format: "epub", bytes: bytes("PK") })).toEqual({
      ok: false,
      error: { code: "file_encrypted", retryable: false, format: "epub" },
    });
  });
});
