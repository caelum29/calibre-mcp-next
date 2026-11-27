// In-memory OutlineSourceReader for use-case tests (ADR-0014): the PDF outline or EPUB table of
// contents each Format gives, set by the test; a Format not named gives none, as a Book without
// bookmarks does. It records every file, text and signal it was given, and can report the next read
// as aborted, as a cancelled pdftohtml run does (#151).
import type { FormatFile, OutlineSourceReader } from "../../src/app/ports/converters.js";
import { err, ok } from "../../src/domain/kernel/result.js";
import type { OutlineSources } from "../../src/domain/outline/outline-sources.js";

export class FakeOutlineSourceReader implements OutlineSourceReader {
  /** Every `read` call, in order: the file, the Book text and the call's signal it was given. */
  readonly reads: { file: FormatFile; text: string; signal: AbortSignal | undefined }[] = [];
  readonly #byFormat: Map<string, OutlineSources>;
  #abortNext = false;

  constructor(byFormat: Record<string, OutlineSources> = {}) {
    this.#byFormat = new Map(Object.entries(byFormat));
  }

  /** The next read fails with `conversion_aborted`; the reads after it answer as usual. */
  abortNext(): void {
    this.#abortNext = true;
  }

  read(file: FormatFile, text: string, signal?: AbortSignal) {
    this.reads.push({ file, text, signal });
    if (this.#abortNext) {
      this.#abortNext = false;
      return Promise.resolve(
        err({ code: "conversion_aborted" as const, retryable: true as const, format: file.format }),
      );
    }
    return Promise.resolve(ok(structuredClone(this.#byFormat.get(file.format) ?? {})));
  }
}
