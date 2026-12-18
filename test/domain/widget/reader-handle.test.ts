// Domain seam (#713, ADR-0051): a Reader's Handle and a Widget handle are signed by one Signer, so each
// reader refuses the other's token, and a Reader's Handle comes back as it was issued.
import { describe, expect, it } from "vitest";
import { issueReaderHandle, readReaderHandle } from "../../../src/domain/widget/reader-handle.js";
import { issueWidgetHandle, readWidgetHandle } from "../../../src/domain/widget/widget-handle.js";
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
