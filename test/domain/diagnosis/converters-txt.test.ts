// What calibre_status says a missing ebook-convert costs, for a TXT (#869).
import { expect, it } from "vitest";
import { converterWarnings } from "../../../src/domain/diagnosis/converters.js";

it("names a TXT that is neither UTF-8 nor UTF-16 among the Books that cannot be read", () => {
  expect(converterWarnings([{ name: "ebook-convert", found: false }])).toEqual([
    "ebook-convert is missing: Books in formats other than PDF and TXT cannot be read, nor a TXT that is neither UTF-8 nor UTF-16, and a PDF too when poppler is missing. Install Calibre or add its folder to PATH, then restart this server.",
  ]);
});
