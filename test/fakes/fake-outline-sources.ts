// In-memory OutlineSources for use-case tests (ADR-0014): the PDF outline or EPUB table of contents
// each Format gives, set by the test; a Format not named gives none, as a Book without bookmarks does.
import type { FormatFile, OutlineSources } from "../../src/app/ports/converters.js";
import type { DetectOptions } from "../../src/domain/outline/chapters.js";

export class FakeOutlineSources implements OutlineSources {
  /** The Format of every `read` call, in order. */
  readonly reads: string[] = [];
  readonly #byFormat: Map<string, DetectOptions>;

  constructor(byFormat: Record<string, DetectOptions> = {}) {
    this.#byFormat = new Map(Object.entries(byFormat));
  }

  read(file: FormatFile, _text: string) {
    this.reads.push(file.format);
    return Promise.resolve(structuredClone(this.#byFormat.get(file.format) ?? {}));
  }
}
