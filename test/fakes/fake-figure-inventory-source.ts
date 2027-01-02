// An in-memory FigureInventorySource for use-case tests: the Figure inventories a test sets per Library and Book,
// beside the texts of a FakeBookTextSource, whose Format choice and errors it passes on as the real source does.
// A test can make the next call fail, or have the Book's file replaced before the inventory is read.
import type { BookTextError } from "../../src/app/ports/book-text.js";
import type {
  FigureInventoryRequest,
  FigureInventorySource,
  FormatFigures,
} from "../../src/app/ports/figure-inventory.js";
import { carriesFigures, FIGURE_RULES_VERSION, type Figure } from "../../src/domain/figures/book-figures.js";
import { err, ok, type Result } from "../../src/domain/kernel/result.js";
import type { FakeBookTextSource } from "./fake-book-text-source.js";

/** The Figures of one PDF, and how many images have no Caption. */
export interface FakeInventory {
  figures: Figure[];
  uncaptioned?: number;
}

export class FakeFigureInventorySource implements FigureInventorySource {
  readonly #texts: FakeBookTextSource;
  readonly #inventories: Record<string, FakeInventory>;
  #failure: BookTextError | undefined;
  #fingerprint: string | undefined;
  /** Every request, in order. */
  readonly requests: FigureInventoryRequest[] = [];

  /** `inventories` per `"<libraryId>/<bookId>"`, as the texts are; a PDF without one has no Figures. */
  constructor(texts: FakeBookTextSource, inventories: Record<string, FakeInventory> = {}) {
    this.#texts = texts;
    this.#inventories = inventories;
  }

  /** Make every call for a Book text that reads fail with this error. */
  failWith(error: BookTextError): void {
    this.#failure = error;
  }

  /** The next inventories are of another Book text than the one the FakeBookTextSource gives. */
  ofAnotherText(): void {
    this.#fingerprint = "f".repeat(64);
  }

  async figures(request: FigureInventoryRequest): Promise<Result<FormatFigures, BookTextError>> {
    this.requests.push({ ...request });
    // the time for a read of the file is nothing the Book text is asked for
    const { figuresMs: _, ...asked } = request;
    const text = await this.#texts.bookText(asked);
    if (!text.ok) return text;
    const { format, textFingerprint } = text.value;
    if (this.#failure) return err(this.#failure);
    const { figures, uncaptioned = 0 } = this.#inventories[`${request.libraryId}/${request.bookId}`] ?? { figures: [] };
    return ok({
      format,
      textFingerprint: this.#fingerprint ?? textFingerprint,
      inventory: carriesFigures(format)
        ? { rulesVersion: FIGURE_RULES_VERSION, figures: structuredClone(figures), uncaptioned }
        : undefined,
    });
  }
}
