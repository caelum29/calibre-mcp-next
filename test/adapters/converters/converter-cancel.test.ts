// The converter adapters stop a run on the call's own signal (#151), combined with the shutdown
// signal they were built with (#150): either one kills the converter's process group, and an
// aborted Outline read is a `conversion_aborted` failure, not `{}`. Real processes.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createLocalOutlineSourceReader } from "../../../src/adapters/converters/local-outline-source-reader.js";
import { createLocalTextExtractor } from "../../../src/adapters/converters/local-text-extractor.js";
import { allGone, killStartedConverters, slowConverter } from "../../fakes/slow-converter.js";

const root = mkdtempSync(join(tmpdir(), "converter-cancel-"));
afterAll(() => {
  killStartedConverters();
  rmSync(root, { recursive: true, force: true });
});

const bytes = new TextEncoder().encode("PK");
const aborted = (format: string) => ({ ok: false, error: { code: "conversion_aborted", retryable: true, format } });

/** A slow ebook-convert behind an extractor built with a shutdown signal, as CalibreCoreModule builds it. */
function extractorOver(name: string) {
  const slow = slowConverter(join(root, name), "ebook-convert");
  const shutdown = new AbortController();
  const extractor = createLocalTextExtractor({ converters: { ebookConvert: slow.bin }, signal: shutdown.signal });
  return { slow, shutdown, extractor };
}

/** A slow pdftohtml behind an Outline source reader built with a shutdown signal. */
function readerOver(name: string) {
  const slow = slowConverter(join(root, name), "pdftohtml");
  const shutdown = new AbortController();
  const reader = createLocalOutlineSourceReader({ pdftohtml: slow.bin, signal: shutdown.signal });
  return { slow, shutdown, reader };
}

describe.skipIf(process.platform === "win32")("the converter adapters on a cancelled call", () => {
  it("fail the extraction as aborted when the call's signal aborts", async () => {
    const { slow, extractor } = extractorOver("extract-call");
    const call = new AbortController();
    const result = extractor.extract({ format: "epub", bytes }, call.signal);
    await slow.started();
    call.abort();
    expect(await result).toEqual(aborted("epub"));
  });

  it("leave neither the converter nor its worker alive after the call's signal aborts", async () => {
    const { slow, extractor } = extractorOver("extract-call-gone");
    const call = new AbortController();
    const result = extractor.extract({ format: "epub", bytes }, call.signal);
    const pids = await slow.started();
    call.abort();
    await result;
    expect(await allGone([pids.converter, pids.worker])).toBe(true);
  });

  it("still fail the extraction as aborted on shutdown when the call has a signal of its own", async () => {
    const { slow, shutdown, extractor } = extractorOver("extract-shutdown");
    const result = extractor.extract({ format: "epub", bytes }, new AbortController().signal);
    await slow.started();
    shutdown.abort();
    expect(await result).toEqual(aborted("epub"));
  });

  it("stop the run on the call's signal when the adapter was built without a shutdown signal", async () => {
    const slow = slowConverter(join(root, "extract-no-shutdown"), "ebook-convert");
    const extractor = createLocalTextExtractor({ converters: { ebookConvert: slow.bin } });
    const call = new AbortController();
    const result = extractor.extract({ format: "epub", bytes }, call.signal);
    await slow.started();
    call.abort();
    expect(await result).toEqual(aborted("epub"));
  });

  it("fail the Outline read as aborted when the call's signal aborts", async () => {
    const { slow, reader } = readerOver("outline-call");
    const call = new AbortController();
    const read = reader.read({ format: "pdf", bytes }, "", call.signal);
    await slow.started();
    call.abort();
    expect(await read).toEqual(aborted("pdf"));
  });

  it("leave no pdftohtml alive after the call's signal aborts", async () => {
    const { slow, reader } = readerOver("outline-call-gone");
    const call = new AbortController();
    const read = reader.read({ format: "pdf", bytes }, "", call.signal);
    const pids = await slow.started();
    call.abort();
    await read;
    expect(await allGone([pids.converter, pids.worker])).toBe(true);
  });

  it("still fail the Outline read as aborted on shutdown when the call has a signal of its own", async () => {
    const { slow, shutdown, reader } = readerOver("outline-shutdown");
    const read = reader.read({ format: "pdf", bytes }, "", new AbortController().signal);
    await slow.started();
    shutdown.abort();
    expect(await read).toEqual(aborted("pdf"));
  });
});
