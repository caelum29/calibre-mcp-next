// OutlineSources adapter (#22, ADR-0004): a PDF's outline (bookmarks) through poppler's pdftohtml,
// an EPUB's table of contents read from its zip in process and anchored in the Book text. Best
// effort: a missing pdftohtml, a damaged file or no outline gives no outline source.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FormatFile, OutlineSources } from "../app/ports.js";
import { parseContainerRootfile, parseOpfSpine } from "../domain/epub-package.js";
import type { DetectOptions } from "../domain/structure/chapters.js";
import {
  anchorSpineDocs,
  parseNavToc,
  parseNcxToc,
  parseOpfTocRefs,
  pickToc,
  type SpineHtml,
} from "../domain/structure/epub-toc.js";
import { parsePdfOutlineXml } from "../domain/structure/pdf-outline.js";
import { openZip } from "./zip-entries.js";
import { runConverter } from "./run-converter.js";

/** Where pdftohtml is and how long it may take. */
export interface LocalOutlineSourcesOptions {
  /** Path of pdftohtml; undefined when poppler is not installed. */
  pdftohtml: string | undefined;
  /** Per run; default 20 s (the outline is global, so one page is converted). */
  timeoutMs?: number;
}

// One spine document or TOC file of an EPUB never comes near this; a bigger one is not read.
const MAX_ENTRY_BYTES = 32 * 1024 * 1024;
// All spine documents of one EPUB together; a real book's XHTML is a few megabytes.
const MAX_SPINE_BYTES = 128 * 1024 * 1024;

/** The EPUB's table of contents with its spine documents anchored in `text`, or none. */
function epubToc(bytes: Uint8Array, text: string): DetectOptions {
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
  return { epubToc: { entries, anchors: anchorSpineDocs(text, spineDocs(read, { opf, opfPath })) } };
}

/** The spine's (X)HTML documents, in reading order. */
function spineDocs(
  read: (name: string) => string | undefined,
  { opf, opfPath }: { opf: string; opfPath: string },
): SpineHtml[] {
  // each document once, and all of them within one budget: a spine can repeat a small zip entry
  // that inflates to the per-entry cap thousands of times
  let budget = MAX_SPINE_BYTES;
  return [...new Set(parseOpfSpine(opf, opfPath))].flatMap((href) => {
    const html = budget > 0 && /\.(?:x?html?|xml)$/i.test(href) ? read(href) : undefined;
    if (html === undefined) return [];
    budget -= html.length;
    return [{ href, html }];
  });
}

/** {@link OutlineSources} over the local pdftohtml and an in-process EPUB reader. */
export function createLocalOutlineSources(options: LocalOutlineSourcesOptions): OutlineSources {
  const timeoutMs = options.timeoutMs ?? 20_000;

  async function pdfOutline(bin: string, bytes: Uint8Array): Promise<DetectOptions> {
    const dir = await mkdtemp(join(tmpdir(), "calibre-mcp-next-outline-"));
    try {
      const input = join(dir, "book.pdf");
      await writeFile(input, bytes, { mode: 0o600 });
      // -xml writes <base>.xml; the outline covers the whole document, so page 1 is enough
      const run = await runConverter(
        bin,
        ["-q", "-i", "-xml", "-f", "1", "-l", "1", input, join(dir, "out")],
        timeoutMs,
      );
      if (run.kind !== "exited") return {};
      const xml = await readFile(join(dir, "out.xml"), "utf8").catch(() => "");
      const outline = parsePdfOutlineXml(xml);
      return outline.length > 0 ? { outline } : {};
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  return {
    async read(file: FormatFile, text: string) {
      if (file.format === "epub") return epubToc(file.bytes, text);
      if (file.format === "pdf" && options.pdftohtml) return pdfOutline(options.pdftohtml, file.bytes);
      return {};
    },
  };
}
