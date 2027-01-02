// In-memory OutlineSourceReader for use-case tests (ADR-0014): the PDF outline or EPUB table of
// contents each Format gives, set by the test; a Format not named gives none, as a Book without
// bookmarks does. It records every file, text and signal it was given, and can report the next read
// as aborted, as a cancelled pdftohtml run does (#151).
import type { FormatFile, OutlineSourceReader, OutlineStop } from "../../src/app/ports/converters.js";
import { conversionAborted } from "../../src/domain/book-text/extraction-error.js";
import { err, ok } from "../../src/domain/kernel/result.js";
import type { OutlineSources } from "../../src/domain/outline/outline-sources.js";

export class FakeOutlineSourceReader implements OutlineSourceReader {
  /** Every `read` call, in order: the file, the Book text and what may stop the run (the call's signal, #151). */
  readonly reads: { file: FormatFile; text: string; signal: OutlineStop | undefined }[] = [];
  readonly #byFormat: Map<string, OutlineSources>;
  #abortNext = false;

  constructor(byFormat: Record<string, OutlineSources> = {}) {
    this.#byFormat = new Map(Object.entries(byFormat));
  }

  /** The next read fails as aborted; the reads after it answer as usual. */
  abortNext(): void {
    this.#abortNext = true;
  }

  read(file: FormatFile, text: string, signal?: OutlineStop) {
    this.reads.push({ file, text, signal });
    if (this.#abortNext) {
      this.#abortNext = false;
      return Promise.resolve(err(conversionAborted(file.format)));
    }
    return Promise.resolve(ok(structuredClone(this.#byFormat.get(file.format) ?? {})));
  }
}
