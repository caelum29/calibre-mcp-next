// In-memory ConverterLookup for use-case and tool tests (#111): every converter found under
// /opt/homebrew/bin, except the ones a test says are missing.
import type { ConverterLookup } from "../../src/app/ports/converters.js";
import type { ConverterStatus, LocalConverter } from "../../src/domain/diagnosis/converters.js";

const ALL: LocalConverter[] = ["pdftotext", "pdftohtml", "pdfimages", "pdftoppm", "sips", "ebook-convert"];

export class FakeConverterLookup implements ConverterLookup {
  readonly #missing: readonly LocalConverter[];

  constructor(missing: readonly LocalConverter[] = []) {
    this.#missing = missing;
  }

  converters(): ConverterStatus[] {
    return ALL.map((name) =>
      this.#missing.includes(name) ? { name, found: false } : { name, found: true, path: `/opt/homebrew/bin/${name}` },
    );
  }
}
