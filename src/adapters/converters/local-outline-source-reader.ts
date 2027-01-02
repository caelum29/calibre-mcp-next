// OutlineSourceReader adapter (#22, ADR-0004, ADR-0023): a PDF's outline (bookmarks) through
// poppler's pdftohtml, an EPUB's table of contents read from its zip in process and anchored in the
// Book text. Best effort, never throws: a missing pdftohtml, a damaged file, a timeout or no outline
// gives `{}`; only a pdftohtml run stopped by a signal (shutdown, a cancelled call) fails (#151).
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FormatFile, OutlineSourceReader } from "../../app/ports/converters.js";
import { conversionAborted, type ConversionAborted } from "../../domain/book-text/extraction-error.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import { parseContainerRootfile, parseOpfSpine } from "../../domain/outline/epub-package.js";
import {
  anchorSpineDocs,
  parseNavToc,
  parseNcxToc,
  parseOpfTocRefs,
  pickToc,
  type SpineHtml,
} from "../../domain/outline/epub-toc.js";
import type { OutlineSources } from "../../domain/outline/outline-sources.js";
import { parsePdfOutlineXml } from "../../domain/outline/pdf-outline.js";
import { openZip, type ZipReader } from "./zip-entries.js";
import { anySignal, runConverter, type RunLimits } from "./run-converter.js";

/** Where pdftohtml is and how long it may take. */
export interface LocalOutlineSourceReaderOptions {
  /** Path of pdftohtml; undefined when poppler is not installed. */
  pdftohtml: string | undefined;
  /** Per run; default 20 s (the outline is global, so one page is converted). */
  timeoutMs?: number;
  /** The shutdown signal (#150); each call can add its own (#151). */
  signal?: RunLimits["signal"];
  /** Inflated bytes of all spine documents of one EPUB together; default 128 MB. */
  spineBudgetBytes?: number;
}

// One spine document or TOC file of an EPUB never comes near this; a bigger one is not read.
const MAX_ENTRY_BYTES = 32 * 1024 * 1024;
// All spine documents of one EPUB together; a real book's XHTML is a few megabytes.
const DEFAULT_SPINE_BYTES = 128 * 1024 * 1024;

/** The EPUB's table of contents with its spine documents anchored in `text`, or none. */
function epubToc(bytes: Uint8Array, text: string, spineBudget: number): OutlineSources {
  const zip = openZip(bytes, MAX_ENTRY_BYTES);
  if (!zip) return {};
  const read = (name: string | undefined): string | undefined => (name ? zip(name)?.toString("utf8") : undefined);
  const container = read("META-INF/container.xml");
  const opfPath = container === undefined ? undefined : (parseContainerRootfile(container) ?? undefined);
  const opf = read(opfPath);
  if (opfPath === undefined || opf === undefined) return {};
  const refs = parseOpfTocRefs(opf, opfPath);
  const nav = read(refs.nav);
  const ncx = read(refs.ncx);
  const entries = pickToc(
    nav !== undefined && refs.nav ? parseNavToc(nav, refs.nav) : [],
    ncx !== undefined && refs.ncx ? parseNcxToc(ncx, refs.ncx) : [],
  );
  if (entries.length === 0) return {};
  return { epubToc: { entries, anchors: anchorSpineDocs(text, spineDocs(zip, { opf, opfPath }, spineBudget)) } };
}

/**
 * The spine's (X)HTML documents, in reading order, each read once and all within `budget`
 * inflated bytes: a spine can repeat a small zip entry that inflates to the per-entry cap. Each
 * read gets the budget left as its cap, so the total never overshoots it, and the first document
 * that does not fit ends the read.
 */
function spineDocs(zip: ZipReader, { opf, opfPath }: { opf: string; opfPath: string }, budget: number): SpineHtml[] {
  let left = budget;
  return [...new Set(parseOpfSpine(opf, opfPath))].flatMap((href) => {
    if (left <= 0 || !/\.(?:x?html?|xml)$/i.test(href)) return [];
    const bytes = zip(href, left);
    if (bytes === undefined) {
      // the budget, not the per-entry cap, may have refused it: stop, so the anchors stay a prefix
      if (left < MAX_ENTRY_BYTES) left = 0;
      return [];
    }
    left -= bytes.length;
    return [{ href, html: bytes.toString("utf8") }];
  });
}

type OutlineReadResult = Result<OutlineSources, ConversionAborted>;

/** An {@link OutlineSourceReader} over the local pdftohtml and an in-process EPUB reader. */
export function createLocalOutlineSourceReader(options: LocalOutlineSourceReaderOptions): OutlineSourceReader {
  const timeoutMs = options.timeoutMs ?? 20_000;

  async function pdfOutline(
    bin: string,
    bytes: Uint8Array,
    signal: AbortSignal | undefined,
  ): Promise<OutlineReadResult> {
    const dir = await mkdtemp(join(tmpdir(), "calibre-mcp-next-outline-"));
    try {
      const input = join(dir, "book.pdf");
      await writeFile(input, bytes, { mode: 0o600 });
      // -xml writes <base>.xml; the outline covers the whole document, so page 1 is enough
      const run = await runConverter(bin, ["-q", "-i", "-xml", "-f", "1", "-l", "1", input, join(dir, "out")], {
        timeoutMs,
        signal,
      });
      if (run.kind === "aborted") return err(conversionAborted("pdf"));
      // a timeout or a failed run is "no outline": ADR-0023 caches `{}` and does not retry it
      if (run.kind !== "exited") return ok({});
      const xml = await readFile(join(dir, "out.xml"), "utf8").catch(() => "");
      const outline = parsePdfOutlineXml(xml);
      return ok(outline.length > 0 ? { pdfOutline: outline } : {});
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  async function sourcesOf(
    file: FormatFile,
    text: string,
    signal: AbortSignal | undefined,
  ): Promise<OutlineReadResult> {
    if (file.format === "epub") return ok(epubToc(file.bytes, text, options.spineBudgetBytes ?? DEFAULT_SPINE_BYTES));
    if (file.format === "pdf" && options.pdftohtml) return pdfOutline(options.pdftohtml, file.bytes, signal);
    return ok({});
  }

  return {
    // the read runs on every Book text conversion (ADR-0023): only a stopped run costs the text (#151)
    read: (file, text, stop) => {
      const signal = stop !== undefined && "pageLeftMs" in stop ? stop.signal : stop;
      return sourcesOf(file, text, anySignal(options.signal, signal)).catch((): OutlineReadResult => ok({}));
    },
  };
}
