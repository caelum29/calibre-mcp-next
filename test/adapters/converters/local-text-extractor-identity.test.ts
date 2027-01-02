// What the extractor pins for the Text rules version (#914): the arguments of each run that makes a
// Book text, since an option changed there moves every offset, and the decoding of a TXT. It also
// says which version of the converter made the text. Stand-in converters are shell scripts (POSIX).
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { afterAll, describe, expect, it } from "vitest";
import { createLocalTextExtractor } from "../../../src/adapters/converters/local-text-extractor.js";

const root = mkdtempSync(join(tmpdir(), "extractor-identity-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const bytes = new TextEncoder().encode("PK");

let installed = 0;

/** A stand-in that notes every run, answers its version flag with `answer`, then runs `convert`. */
function standIn(flag: string, answer: string, convert: string) {
  installed += 1;
  const bin = join(root, `converter-${installed}`);
  const log = `${bin}.log`;
  writeFileSync(log, "");
  writeFileSync(
    bin,
    `#!/bin/sh
for a; do printf '%s ' "\${a##*/}"; done >> "${log}"; echo >> "${log}"
if [ "$1" = "${flag}" ]; then ${answer}; exit 0; fi
for last; do :; done
${convert}
`,
  );
  chmodSync(bin, 0o755);
  /** Every run's arguments, temp paths cut to their file names. */
  const runs = () =>
    readFileSync(log, "utf8")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => line.trim().split(" "));
  const conversions = () => runs().filter((args) => args[0] !== flag);
  const asked = () => runs().filter((args) => args[0] === flag);
  return { bin, conversions, asked };
}

const pdftotext = (answer = "echo 'pdftotext version 26.11.0' >&2") =>
  standIn("-v", answer, `printf 'page text' > "$last"`);

const ebookConvert = (answer = "echo 'ebook-convert (calibre 9.22.0)'", convert = `printf 'book text' > "$2"`) =>
  standIn("--version", answer, convert);

const FAILING_MARKDOWN = `case "$3" in *markdown*) echo 'ValueError: bad CSS' >&2; exit 1;; esac
printf 'plain text' > "$2"`;

describe.skipIf(process.platform === "win32")("the arguments of a run that makes a Book text", () => {
  it("runs pdftotext over a whole file with UTF-8 output", async () => {
    const { bin, conversions } = pdftotext();
    await createLocalTextExtractor({ converters: { pdftotext: bin } }).extract({ format: "pdf", bytes });
    // oxlint-disable-next-line unicorn/text-encoding-identifier-case -- poppler's name for the encoding
    expect(conversions()).toEqual([["-enc", "UTF-8", "book.pdf", "book.txt"]]);
  });

  it("runs ebook-convert to Markdown, and on a failure once more to plain text", async () => {
    const { bin, conversions } = ebookConvert(undefined, FAILING_MARKDOWN);
    await createLocalTextExtractor({ converters: { ebookConvert: bin } }).extract({ format: "epub", bytes });
    expect(conversions()).toEqual([
      ["book.epub", "book.txt", "--txt-output-formatting=markdown"],
      ["book.epub", "book.txt", "--txt-output-formatting=plain"],
    ]);
  });
});

describe("the decoding of a TXT", () => {
  it("reads UTF-8, drops a byte order mark, replaces a byte that is not UTF-8 and keeps CRLF", async () => {
    const file = { format: "txt", bytes: new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0xe9, 0x62, 0x0d, 0x0a]) };
    const extracted = await createLocalTextExtractor({ converters: {} }).extract(file);
    expect(extracted.ok && extracted.value.text).toBe("a\uFFFDb\r\n");
  });
});

describe.skipIf(process.platform === "win32")("the converter's version", () => {
  it("is pdftotext's own, printed on stderr", async () => {
    const { bin } = pdftotext();
    const extractor = createLocalTextExtractor({ converters: { pdftotext: bin } });
    expect(await extractor.extract({ format: "pdf", bytes })).toEqual({
      ok: true,
      value: { text: "page text", converter: "pdftotext", converterVersion: "26.11.0" },
    });
  });

  it("is Calibre's for ebook-convert, on the plain-text retry too", async () => {
    const { bin } = ebookConvert(undefined, FAILING_MARKDOWN);
    const extractor = createLocalTextExtractor({ converters: { ebookConvert: bin } });
    expect(await extractor.extract({ format: "epub", bytes })).toEqual({
      ok: true,
      value: { text: "plain text", converter: "ebook-convert:plain", converterVersion: "9.22.0" },
    });
  });

  it("is asked once for each binary, however many files it converts", async () => {
    const poppler = pdftotext();
    const calibre = ebookConvert();
    const converters = { pdftotext: poppler.bin, ebookConvert: calibre.bin };
    const extractor = createLocalTextExtractor({ converters });
    const versions: (string | undefined)[] = [];
    for (const format of ["pdf", "epub", "pdf", "epub"]) {
      const extracted = await extractor.extract({ format, bytes });
      versions.push(extracted.ok ? extracted.value.converterVersion : undefined);
    }
    expect(versions).toEqual(["26.11.0", "9.22.0", "26.11.0", "9.22.0"]);
    expect([poppler.asked().length, calibre.asked().length]).toEqual([1, 1]);
  });

  it("is not asked when the conversion fails", async () => {
    const { bin, asked } = ebookConvert(undefined, "echo 'calibre.ebooks.DRMError' >&2; exit 1");
    await createLocalTextExtractor({ converters: { ebookConvert: bin } }).extract({ format: "epub", bytes });
    expect(asked()).toEqual([]);
  });

  it("is not asked for a bounded extraction, which makes no Book text", async () => {
    const { bin, asked } = pdftotext();
    const extractor = createLocalTextExtractor({ converters: { pdftotext: bin } });
    await extractor.extract({ format: "pdf", bytes }, undefined, { pages: { first: 1, last: 1 }, timeoutMs: 30_000 });
    expect(asked()).toEqual([]);
  });

  it("is not asked of ebook-convert for a bounded extraction either", async () => {
    const { bin, asked } = ebookConvert();
    const extractor = createLocalTextExtractor({ converters: { ebookConvert: bin } });
    await extractor.extract({ format: "epub", bytes }, undefined, { pages: { first: 1, last: 1 }, timeoutMs: 30_000 });
    expect(asked()).toEqual([]);
  });

  it("is left out when the binary gives none, and the file still converts", async () => {
    const { bin } = ebookConvert("echo 'no such option' >&2; exit 2");
    const extractor = createLocalTextExtractor({ converters: { ebookConvert: bin } });
    expect(await extractor.extract({ format: "epub", bytes })).toEqual({
      ok: true,
      value: { text: "book text", converter: "ebook-convert" },
    });
  });

  it("is still learned when the call that asked first had no time left to wait", async () => {
    const { bin, asked } = pdftotext("sleep 1; echo 'pdftotext version 26.11.0' >&2");
    // the first call's conversion ends 1 ms before its limit of two minutes
    const ticks = [0, 119_999];
    const extractor = createLocalTextExtractor({ converters: { pdftotext: bin }, now: () => ticks.shift() ?? 0 });
    const versions: (string | undefined)[] = [];
    for (let call = 0; call < 2; call += 1) {
      const extracted = await extractor.extract({ format: "pdf", bytes });
      versions.push(extracted.ok ? extracted.value.converterVersion : "failed");
    }
    expect([versions, asked().length]).toEqual([[undefined, "26.11.0"], 1]);
  });

  it("is not waited for by a cancelled call", async () => {
    const { bin, asked } = pdftotext("exec sleep 20");
    const extractor = createLocalTextExtractor({ converters: { pdftotext: bin }, timeoutMs: 30_000 });
    const call = new AbortController();
    const result = extractor.extract({ format: "pdf", bytes }, call.signal);
    while (asked().length === 0) await setTimeout(20);
    const cancelled = Date.now();
    call.abort();
    await result;
    expect(Date.now() - cancelled).toBeLessThan(10_000);
  }, 60_000);

  it("does not delay the conversion past its limit", async () => {
    const { bin } = pdftotext("exec sleep 5");
    const extractor = createLocalTextExtractor({ converters: { pdftotext: bin }, timeoutMs: 1000 });
    const started = Date.now();
    expect(await extractor.extract({ format: "pdf", bytes })).toEqual({
      ok: true,
      value: { text: "page text", converter: "pdftotext" },
    });
    expect(Date.now() - started).toBeLessThan(3000);
  });
});
