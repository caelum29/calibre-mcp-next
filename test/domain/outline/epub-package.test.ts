// EPUB package paths (#22): container.xml to the OPF, the OPF's spine to zip-internal hrefs, and
// href resolution, the three helpers the EPUB outline reads a book with.
import { describe, expect, it } from "vitest";
import { parseContainerRootfile, parseOpfSpine, resolveHref } from "../../../src/domain/outline/epub-package.js";

describe("parseContainerRootfile", () => {
  it("gives the OPF path, or null without a rootfile", () => {
    const container = '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>';
    expect([parseContainerRootfile(container), parseContainerRootfile("<container/>")]).toEqual([
      "OEBPS/content.opf",
      null,
    ]);
  });
});

describe("parseOpfSpine", () => {
  it("lists spine documents in spine order, resolved against the OPF's directory and decoded", () => {
    const opf = `<package><manifest>
      <item id="b" href="Text/ch%202.xhtml"/><item id="a" href="Text/ch1.xhtml"/><item href="no-id.xhtml"/>
    </manifest><spine><itemref idref="a"/><itemref idref="b"/><itemref idref="missing"/></spine></package>`;
    expect(parseOpfSpine(opf, "OEBPS/content.opf")).toEqual(["OEBPS/Text/ch1.xhtml", "OEBPS/Text/ch 2.xhtml"]);
  });

  it("resolves against the zip root for an OPF at the top level", () => {
    const opf = '<manifest><item id="a" href="ch1.xhtml"/></manifest><spine><itemref idref="a"/></spine>';
    expect(parseOpfSpine(opf, "content.opf")).toEqual(["ch1.xhtml"]);
  });
});

describe("resolveHref", () => {
  it("follows . and .. without leaving the zip root", () => {
    expect([
      resolveHref("OEBPS/Text", "../Images/./a.png"),
      resolveHref("", "a//b.xhtml"),
      resolveHref("OEBPS", "../../x.xhtml"),
    ]).toEqual(["OEBPS/Images/a.png", "a/b.xhtml", "x.xhtml"]);
  });
});
