// EPUB package parsing never throws on what real files hold (#22 review): a malformed percent
// escape in a manifest href is kept as written, and a single-quoted full-path is read.
import { describe, expect, it } from "vitest";
import { parseContainerRootfile, parseOpfSpine } from "../../../src/domain/outline/epub-package.js";

describe("EPUB package parsing, real-world quirks", () => {
  it("keeps a manifest href with a malformed percent escape as written", () => {
    const opf = '<manifest><item id="a" href="a%zz.xhtml"/></manifest><spine><itemref idref="a"/></spine>';
    expect(parseOpfSpine(opf, "OEBPS/content.opf")).toEqual(["OEBPS/a%zz.xhtml"]);
  });

  it("reads a single-quoted full-path", () => {
    expect(parseContainerRootfile("<rootfile full-path='OPS/book.opf' media-type='x'/>")).toBe("OPS/book.opf");
  });
});
