// In-memory OutlineSourceReader for use-case tests (ADR-0014): the PDF outline or EPUB table of
// contents each Format gives, set by the test; a Format not named gives none, as a Book without
// bookmarks does. It records every file and text it was given.
import type { FormatFile, OutlineSourceReader } from "../../src/app/ports/converters.js";
import type { OutlineSources } from "../../src/domain/outline/outline-sources.js";

export class FakeOutlineSourceReader implements OutlineSourceReader {
  /** Every `read` call, in order: the file and the Book text it was given. */
  readonly reads: { file: FormatFile; text: string }[] = [];
  readonly #byFormat: Map<string, OutlineSources>;

  constructor(byFormat: Record<string, OutlineSources> = {}) {
    this.#byFormat = new Map(Object.entries(byFormat));
  }

  read(file: FormatFile, text: string) {
    this.reads.push({ file, text });
    return Promise.resolve(structuredClone(this.#byFormat.get(file.format) ?? {}));
  }
}
