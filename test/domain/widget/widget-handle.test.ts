// Domain seam (#24, ADR-0012): the Handle a Widget resolves. It names the Library and the ranked
// Book ids the model saw, signed through the Signer port, and reads back exactly that; a garbage,
// foreign or tampered Handle is refused as invalid_handle, never read as another search's Books.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { toBase64Url } from "../../../src/domain/kernel/base64url.js";
import {
  issueWidgetHandle,
  MAX_LABEL_CHARS,
  readWidgetHandle,
  widgetHandleLine,
  widgetHandleOfText,
} from "../../../src/domain/widget/widget-handle.js";
import { FakeSigner } from "../../fakes/fake-signer.js";

const signer = new FakeSigner();

describe("Widget handle", () => {
  it("reads back the Library, the Book ids in their order, and the label", () => {
    const handle = issueWidgetHandle(signer, { libraryId: "My_Books", bookIds: [7, 3, 9], label: "tags:python" });
    expect(readWidgetHandle(signer, handle)).toEqual({
      ok: true,
      value: { libraryId: "My_Books", bookIds: [7, 3, 9], label: "tags:python" },
    });
  });

  it("reads back a Handle issued without a label with a null label", () => {
    const handle = issueWidgetHandle(signer, { libraryId: "My_Books", bookIds: [42] });
    expect(readWidgetHandle(signer, handle)).toEqual({
      ok: true,
      value: { libraryId: "My_Books", bookIds: [42], label: null },
    });
  });

  it("round-trips any Library and ids, in order", async () => {
    await fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 40 }),
        fc.array(fc.integer({ min: 1, max: 2 ** 31 }), { minLength: 1, maxLength: 50 }),
        fc.option(fc.string({ maxLength: 80 }), { nil: undefined }),
        (libraryId, bookIds, label) => {
          const handle = issueWidgetHandle(signer, { libraryId, bookIds, label });
          expect(readWidgetHandle(signer, handle)).toEqual({
            ok: true,
            value: { libraryId, bookIds, label: label ?? null },
          });
        },
      ),
    );
  });

  it.each([
    ["garbage", "not a handle"],
    ["an empty string", ""],
    ["a payload without a signature", toBase64Url(JSON.stringify({ v: 1, l: "My_Books", ids: [7] }))],
  ])("refuses %s as invalid_handle", (_name, token) => {
    expect(readWidgetHandle(signer, token)).toEqual({ ok: false, error: { code: "invalid_handle" } });
  });

  it("refuses a Handle another key signed", () => {
    const foreign = issueWidgetHandle(new FakeSigner("other-key"), { libraryId: "My_Books", bookIds: [7] });
    expect(readWidgetHandle(signer, foreign)).toEqual({ ok: false, error: { code: "invalid_handle" } });
  });

  it("refuses a signed payload that is not a Handle this version wrote", () => {
    const payload = toBase64Url(JSON.stringify({ v: 99, l: "My_Books", ids: [7] }));
    expect(readWidgetHandle(signer, `${payload}.${signer.sign(payload)}`)).toEqual({
      ok: false,
      error: { code: "invalid_handle" },
    });
  });

  it("refuses a signed payload with a Book id that is not a positive integer", () => {
    const payload = toBase64Url(JSON.stringify({ v: 1, l: "My_Books", ids: [7, -1] }));
    expect(readWidgetHandle(signer, `${payload}.${signer.sign(payload)}`)).toEqual({
      ok: false,
      error: { code: "invalid_handle" },
    });
  });
});

/** `claims` as a payload the test's Signer signed, whatever its shape. */
const signedClaims = (claims: unknown): string => {
  const payload = toBase64Url(JSON.stringify(claims));
  return `${payload}.${signer.sign(payload)}`;
};

describe("Widget handle payloads that are not a Handle's (#24 survivors)", () => {
  it.each([
    ["null", null],
    ["a Book id of 0", { v: 1, l: "My_Books", ids: [0] }],
    ["a Library that is not text", { v: 1, l: 5, ids: [7] }],
    ["a label that is not text", { v: 1, l: "My_Books", ids: [7], q: 5 }],
  ])("refuses a signed payload holding %s", (_name, claims) => {
    expect(readWidgetHandle(signer, signedClaims(claims))).toEqual({ ok: false, error: { code: "invalid_handle" } });
  });

  it("refuses a signed payload that is not base64url JSON", () => {
    expect(readWidgetHandle(signer, `%%%.${signer.sign("%%%")}`)).toEqual({
      ok: false,
      error: { code: "invalid_handle" },
    });
  });
});

describe("Widget handle in the text", () => {
  it("is one labelled line the Widget finds again in a longer text", () => {
    const handle = issueWidgetHandle(signer, { libraryId: "My_Books", bookIds: [7, 3, 9] });
    const text = `Found 3 Books.\nBook 7: Emma — Jane Austen\n${widgetHandleLine(handle)}\nThis tool call rendered a widget.`;
    expect(widgetHandleLine(handle)).toBe(`Widget handle: ${handle}`);
    expect(widgetHandleOfText(text)).toBe(handle);
  });

  it("is not found in a text without one", () => {
    expect(widgetHandleOfText("Found 3 Books.")).toBeUndefined();
  });
});

describe("Widget handle label", () => {
  it("is cut to MAX_LABEL_CHARS, so a long search expression keeps the handle short", () => {
    const handle = issueWidgetHandle(signer, { libraryId: "My_Books", bookIds: [7], label: "x".repeat(300) });
    const read = readWidgetHandle(signer, handle);
    expect(read.ok && read.value.label).toBe("x".repeat(MAX_LABEL_CHARS));
  });
});
