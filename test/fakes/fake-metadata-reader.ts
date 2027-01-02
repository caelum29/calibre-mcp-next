// In-memory MetadataReader for use-case tests (#33): by default a file carries no embedded title
// or authors; a test answers per file, keyed by its text. Every file read is recorded.
import type { FormatFile, MetadataReader } from "../../src/app/ports/converters.js";
import type { EmbeddedMetadata } from "../../src/domain/book/file-probe.js";

export class FakeMetadataReader implements MetadataReader {
  /** Every file read, in order. */
  readonly calls: FormatFile[] = [];
  /** The signal of every `read` call, in the same order. */
  readonly signals: (AbortSignal | undefined)[] = [];
  readonly #byText: Map<string, EmbeddedMetadata>;

  /** `byText`: the metadata of a file whose bytes are this UTF-8 text. */
  constructor(byText: Record<string, EmbeddedMetadata> = {}) {
    this.#byText = new Map(Object.entries(byText));
  }

  read(file: FormatFile, signal?: AbortSignal): Promise<EmbeddedMetadata> {
    this.calls.push(file);
    this.signals.push(signal);
    return Promise.resolve({ ...this.#byText.get(new TextDecoder().decode(file.bytes)) });
  }
}
