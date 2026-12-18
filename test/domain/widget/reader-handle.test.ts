// Domain seam (#713, ADR-0051): a Reader's Handle and a Widget handle are signed by one Signer, so each
// reader refuses the other's token, and a Reader's Handle comes back as it was issued.
import { describe, expect, it } from "vitest";
import { issueReaderHandle, readReaderHandle } from "../../../src/domain/widget/reader-handle.js";
import { issueWidgetHandle, readWidgetHandle, signClaims } from "../../../src/domain/widget/widget-handle.js";
import { FakeSigner } from "../../fakes/fake-signer.js";

const signer = new FakeSigner();
const pdf = { libraryId: "My_Books", bookId: 42, format: "PDF", version: '"81bedb50"' };

describe("Reader's Handle", () => {
  it("names the Library, the Book, the Format and the version it was issued for", () => {
    expect(readReaderHandle(signer, issueReaderHandle(signer, pdf))).toEqual({ ok: true, value: pdf });
  });

  it("is refused as a Widget handle", () => {
    expect(readWidgetHandle(signer, issueReaderHandle(signer, pdf))).toEqual({
      ok: false,
      error: { code: "invalid_handle" },
    });
  });

  it("refuses a Widget handle", () => {
    const widget = issueWidgetHandle(signer, { libraryId: "My_Books", bookIds: [42] });
    expect(readReaderHandle(signer, widget)).toEqual({ ok: false, error: { code: "invalid_handle" } });
  });

  it("refuses a Handle another key signed", () => {
    expect(readReaderHandle(new FakeSigner("other-key"), issueReaderHandle(signer, pdf))).toEqual({
      ok: false,
      error: { code: "invalid_handle" },
    });
  });
});

describe("Reader's Handle claims (#713 survivors)", () => {
  const good = { v: 1, k: "reader", l: "My_Books", b: 42, f: "PDF", e: '"81bedb50"' };

  it.each([
    ["an older payload version", { ...good, v: 2 }],
    ["another kind", { ...good, k: "widget" }],
    ["a Library that is not text", { ...good, l: 7 }],
    ["a book id that is not a whole number", { ...good, b: 4.5 }],
    ["a Format that is not text", { ...good, f: null }],
    ["a version that is not text", { ...good, e: 1 }],
  ])("refuses a signed payload with %s", (_name, claims) => {
    expect(readReaderHandle(signer, signClaims(signer, claims))).toEqual({
      ok: false,
      error: { code: "invalid_handle" },
    });
  });

  it("reads the signed payload of a well-formed Handle", () => {
    expect(readReaderHandle(signer, signClaims(signer, good))).toMatchObject({ ok: true, value: { bookId: 42 } });
  });
});
