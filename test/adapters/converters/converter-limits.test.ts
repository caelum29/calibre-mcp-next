// The converter adapters under the limits of a Book text read (#961, ADR-0063): both runs of ebook-convert share
// one limit, a whole-file conversion ends at the length it was given, and an Outline read cut short by the end of a
// page says so. Stand-in converters; POSIX only, as they are shell scripts.
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createLocalOutlineSourceReader } from "../../../src/adapters/converters/local-outline-source-reader.js";
import { createLocalTextExtractor } from "../../../src/adapters/converters/local-text-extractor.js";
import { ok } from "../../../src/domain/kernel/result.js";
import { allGone, killStartedConverters, slowConverter } from "../../fakes/slow-converter.js";

const root = mkdtempSync(join(tmpdir(), "converter-limits-"));
afterAll(() => {
  killStartedConverters();
  rmSync(root, { recursive: true, force: true });
});

const bytes = new TextEncoder().encode("x");
const epub = { format: "epub", bytes };
const pdf = { format: "pdf", bytes };

const timedOut = (format: string, seconds: number) => ({
  ok: false,
  error: { code: "conversion_timeout", retryable: true, format, seconds },
});

/** An executable shell script at `<root>/<name>`; returns its path. */
function script(name: string, body: string): string {
  const path = join(root, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

/** An ebook-convert whose Markdown run fails after writing `<name>.failed`, and whose plain run does `plain`. */
function twoRuns(name: string, plain: string) {
  const failed = join(root, `${name}.failed`);
  const bin = script(name, `case "$3" in *markdown*) printf x > '${failed}'; exit 1;; esac\n${plain}`);
  return { bin, firstRunEnded: () => existsSync(failed) };
}

describe.skipIf(process.platform === "win32")("the two runs of ebook-convert", () => {
  it("starts no second run once the first one used the limit up", async () => {
    const ran = join(root, "plain-ran");
    const { bin, firstRunEnded } = twoRuns("spent", `printf x > '${ran}'; printf words > "$2"`);
    const extractor = createLocalTextExtractor({
      converters: { ebookConvert: bin },
      timeoutMs: 60_000,
      now: () => (firstRunEnded() ? 60_000 : 0),
    });
    expect(await extractor.extract(epub)).toEqual(timedOut("epub", 60));
    expect(existsSync(ran)).toBe(false);
  });

  it("gives the second run only what the first one left", async () => {
    const { bin, firstRunEnded } = twoRuns("left", "sleep 5");
    const extractor = createLocalTextExtractor({
      converters: { ebookConvert: bin },
      now: () => (firstRunEnded() ? 9800 : 0),
    });
    const started = Date.now();
    expect(await extractor.extract(epub, undefined, { timeoutMs: 10_000 })).toEqual(timedOut("epub", 10));
    expect(Date.now() - started).toBeLessThan(4000);
  });
});

describe.skipIf(process.platform === "win32")("a conversion given its length", () => {
  it("ends a hanging converter there, with every process it started", async () => {
    const slow = slowConverter(join(root, "hang"), "ebook-convert");
    const extractor = createLocalTextExtractor({ converters: { ebookConvert: slow.bin } });
    const extracted = extractor.extract(epub, undefined, { timeoutMs: 2000 });
    const { converter, worker } = await slow.started();
    expect(await extracted).toEqual(timedOut("epub", 2));
    expect(await allGone([converter, worker])).toBe(true);
  });

  it("counts the length from the call, not from the first run", async () => {
    const ebookConvert = script("late-convert", `printf words > "$2"`);
    const ticks = [0];
    const extractor = createLocalTextExtractor({ converters: { ebookConvert }, now: () => ticks.shift() ?? 5000 });
    expect(await extractor.extract(epub, undefined, { timeoutMs: 5000 })).toEqual(timedOut("epub", 5));
  });

  it("converts the whole PDF, not a page range", async () => {
    const pdftotext = script(
      "whole-pdftotext",
      `[ "$1" = -v ] && exit 0\nfor last; do :; done\nprintf '%s' "$*" > "$last"`,
    );
    const pdfinfo = script("long-pdfinfo", String.raw`printf 'Pages: 500\n'`);
    const extractor = createLocalTextExtractor({ converters: { pdftotext, pdfinfo } });
    const extracted = await extractor.extract(pdf, undefined, { timeoutMs: 5000 });
    expect(extracted.ok && extracted.value.text).not.toContain(" -f ");
  });
});

describe.skipIf(process.platform === "win32")("an Outline read in a page", () => {
  it("fails when it used up what was left of the page", async () => {
    const slow = slowConverter(join(root, "outline-cut"), "pdftohtml");
    const reader = createLocalOutlineSourceReader({ pdftohtml: slow.bin });
    expect(await reader.read(pdf, "", { pageLeftMs: 300 })).toEqual(timedOut("pdf", 0.3));
  });

  it("reads the outline when it ends within what is left of the page", async () => {
    const xml = '<pdf2xml><outline><item page="1">One</item></outline></pdf2xml>';
    const pdftohtml = script("quick-pdftohtml", `for last; do :; done\nprintf '%s' '${xml}' > "$last.xml"`);
    const reader = createLocalOutlineSourceReader({ pdftohtml });
    expect(await reader.read(pdf, "", { pageLeftMs: 15_000 })).toEqual(
      ok({ pdfOutline: [{ title: "One", page: 1, level: 1 }] }),
    );
  });

  it("gives no outline source when it used up its own limit first", async () => {
    const slow = slowConverter(join(root, "outline-own"), "pdftohtml");
    const reader = createLocalOutlineSourceReader({ pdftohtml: slow.bin, timeoutMs: 300 });
    expect(await reader.read(pdf, "", { pageLeftMs: 60_000 })).toEqual(ok({}));
  });
});

describe.skipIf(process.platform === "win32")("a whole file converted within a given length", () => {
  it("still says which version of the converter made the text", async () => {
    const ebookConvert = script(
      "versioned-convert",
      `case "$1" in --version) echo 'ebook-convert (calibre 9.22.0)';; *) printf words > "$2";; esac`,
    );
    const extractor = createLocalTextExtractor({ converters: { ebookConvert } });
    const extracted = await extractor.extract(epub, undefined, { timeoutMs: 5000 });
    expect(extracted.ok && extracted.value.converterVersion).toBe("9.22.0");
  });
});
