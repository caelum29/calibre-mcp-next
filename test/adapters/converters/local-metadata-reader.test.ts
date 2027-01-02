// The MetadataReader adapter (#33): an EPUB's OPF read from its zip in process, a PDF's document
// info through poppler's pdfinfo. Best effort: anything it cannot read gives `{}`. A cancelled call
// stops pdfinfo (#978).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { findBinary } from "../../../src/adapters/converters/find-binary.js";
import { createLocalMetadataReader } from "../../../src/adapters/converters/local-metadata-reader.js";
import { buildEpub } from "../../fixtures/books/epub.js";
import { buildPdf } from "../../fixtures/books/pdf.js";
import { allGone, killStartedConverters, slowConverter } from "../../fakes/slow-converter.js";

const PDFINFO = findBinary(process.env, "pdfinfo");
const bytesOf = (data: Uint8Array | string) =>
  typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);

describe("MetadataReader on EPUB", () => {
  const reader = createLocalMetadataReader({ pdfinfo: undefined });

  it("reads the title and author of the OPF", async () => {
    const epub = buildEpub({ id: "go", title: "Learning Go", author: "Jon Bodner" });
    expect(await reader.read({ format: "epub", bytes: bytesOf(epub) })).toEqual({
      title: "Learning Go",
      authors: ["Jon Bodner"],
    });
  });

  it.each([
    ["no zip", "not a zip"],
    ["a zip without a container", new Uint8Array([0x50, 0x4b, 0x05, 0x06, ...Array.from({ length: 18 }, () => 0)])],
  ])("reads nothing from %s", async (_, data) => {
    expect(await reader.read({ format: "epub", bytes: bytesOf(data) })).toEqual({});
  });

  it("reads nothing from an EPUB whose container names an OPF it lacks", async () => {
    const epub = buildEpub({
      entries: (entries) => entries.filter((entry) => !entry.name.endsWith(".opf")),
    });
    expect(await reader.read({ format: "epub", bytes: bytesOf(epub) })).toEqual({});
  });

  it("reads nothing from a format it has no reader for, or a PDF without pdfinfo", async () => {
    expect([
      await reader.read({ format: "mobi", bytes: bytesOf("x") }),
      await reader.read({ format: "pdf", bytes: bytesOf("%PDF-1.4") }),
    ]).toEqual([{}, {}]);
  });
});

describe.skipIf(PDFINFO === undefined)("MetadataReader on PDF (needs poppler)", () => {
  const reader = createLocalMetadataReader({ pdfinfo: PDFINFO });

  it("reads the title of the document info", async () => {
    const pdf = await buildPdf({ title: "Advanced Microservices", pages: [{ lines: ["Chapter 1"] }] });
    expect(await reader.read({ format: "pdf", bytes: bytesOf(pdf) })).toMatchObject({
      title: "Advanced Microservices",
    });
  });

  it("reads no PDF info from a file of another format, even with pdfinfo", async () => {
    const pdf = await buildPdf({ title: "Advanced Microservices", pages: [{ lines: ["x"] }] });
    expect(await reader.read({ format: "mobi", bytes: bytesOf(pdf) })).toEqual({});
  });

  it("reads nothing from a damaged PDF", async () => {
    expect(await reader.read({ format: "pdf", bytes: bytesOf("%PDF-1.4 broken") })).toEqual({});
  });
});

describe.skipIf(process.platform === "win32")("MetadataReader on a cancelled call", () => {
  const root = mkdtempSync(join(tmpdir(), "metadata-cancel-"));
  afterAll(() => {
    killStartedConverters();
    rmSync(root, { recursive: true, force: true });
  });

  // under pdfinfo's own limit of 10 s: only the cancel can stop it in time
  it("stops the pdfinfo it started and reads nothing", { timeout: 8000 }, async () => {
    const slow = slowConverter(root, "pdfinfo");
    const call = new AbortController();
    const read = createLocalMetadataReader({ pdfinfo: slow.bin }).read(
      { format: "pdf", bytes: bytesOf("%PDF-1.4") },
      call.signal,
    );
    const pids = await slow.started();

    call.abort();

    expect(await read).toEqual({});
    expect(await allGone([pids.converter, pids.worker])).toBe(true);
  });
});
