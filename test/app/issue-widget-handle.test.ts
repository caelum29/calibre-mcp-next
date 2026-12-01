// Use-case seam (#24): issuing a Widget handle answers a Signer that cannot sign with a value that
// says why, so the tool can answer without the handle and the Server log can name the cause.
import { describe, expect, it } from "vitest";
import { issueWidgetHandle } from "../../src/app/issue-widget-handle.js";
import { readWidgetHandle } from "../../src/domain/widget/widget-handle.js";
import { FakeSigner } from "../fakes/fake-signer.js";

const brokenSigner = {
  sign: (): string => {
    throw new Error("EACCES: permission denied, open '/data/signer.key'");
  },
  verify: (): boolean => false,
};

describe("issueWidgetHandle", () => {
  it("gives a handle the same key reads back", () => {
    const signer = new FakeSigner();
    const issued = issueWidgetHandle({ signer }, { libraryId: "My_Books", bookIds: [7] });
    expect(issued.ok && readWidgetHandle(signer, issued.value)).toEqual({
      ok: true,
      value: { libraryId: "My_Books", bookIds: [7], label: null },
    });
  });

  it("answers a Signer that cannot sign with signer_unavailable and the reason", () => {
    expect(issueWidgetHandle({ signer: brokenSigner }, { libraryId: "My_Books", bookIds: [7] })).toEqual({
      ok: false,
      error: { code: "signer_unavailable", reason: "EACCES: permission denied, open '/data/signer.key'" },
    });
  });
});
