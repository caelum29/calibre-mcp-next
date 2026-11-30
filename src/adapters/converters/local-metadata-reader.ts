// MetadataReader adapter (#33): an EPUB's OPF read from its zip in process, a PDF's document info
// through poppler's pdfinfo. Best effort, never throws: anything it cannot read gives `{}`.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FormatFile, MetadataReader } from "../../app/ports/converters.js";
import { parseOpfMetadata, parsePdfInfo } from "../../domain/book/embedded-metadata.js";
import type { EmbeddedMetadata } from "../../domain/book/file-probe.js";
import { parseContainerRootfile } from "../../domain/outline/epub-package.js";
import { runConverter } from "./run-converter.js";
import { openZip } from "./zip-entries.js";

/** Where pdfinfo is, and how long it may take. */
export interface LocalMetadataReaderOptions {
  /** Path of pdfinfo; undefined when poppler is not installed. */
  pdfinfo: string | undefined;
  /** Per run; default 10 s (pdfinfo reads only the document's trailer and info). */
  timeoutMs?: number;
}

// container.xml and an OPF are a few kilobytes; a bigger one is not read.
const MAX_ENTRY_BYTES = 4 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 10_000;

/** The title and authors of an EPUB's OPF; `{}` when the zip or the package cannot be read. */
function epubMetadata(bytes: Uint8Array): EmbeddedMetadata {
  const zip = openZip(bytes, MAX_ENTRY_BYTES);
  const container = zip?.("META-INF/container.xml")?.toString("utf8");
  const opfPath = container === undefined ? undefined : parseContainerRootfile(container);
  const opf = opfPath ? zip?.(opfPath)?.toString("utf8") : undefined;
  return opf === undefined ? {} : parseOpfMetadata(opf);
}

/** pdfinfo's report of a PDF, from a temporary copy; `{}` when it fails. */
async function pdfMetadata(pdfinfo: string, file: FormatFile, timeoutMs: number): Promise<EmbeddedMetadata> {
  const dir = await mkdtemp(join(tmpdir(), "calibre-mcp-next-"));
  try {
    const input = join(dir, "book.pdf");
    await writeFile(input, file.bytes, { mode: 0o600 });
    // oxlint-disable-next-line unicorn/text-encoding-identifier-case -- poppler's name for the encoding
    const run = await runConverter(pdfinfo, ["-enc", "UTF-8", input], { timeoutMs, captureStdout: true });
    return run.kind === "exited" && run.exitCode === 0 ? parsePdfInfo(run.stdout ?? "") : {};
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** The MetadataReader over local files and pdfinfo. */
export function createLocalMetadataReader(options: LocalMetadataReaderOptions): MetadataReader {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return {
    async read(file) {
      try {
        if (file.format === "epub") return epubMetadata(file.bytes);
        if (file.format === "pdf" && options.pdfinfo) return await pdfMetadata(options.pdfinfo, file, timeoutMs);
      } catch {
        // best effort: a file that cannot be read has no embedded metadata
      }
      return {};
    },
  };
}
