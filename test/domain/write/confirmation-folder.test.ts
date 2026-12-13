// Domain seam (#574, ADR-0047): the folder shape of a Confirmation. It binds a Folder import by the
// count and total size of its ebook files, with the folder and allow_duplicate in the call's digest;
// a well-signed folder payload whose count or size is not a count reads as no Confirmation.
// Added after the #574 mutation run.
import { describe, expect, it } from "vitest";
import { toBase64Url } from "../../../src/domain/kernel/base64url.js";
import { folderCallDigest, folderHeld, issueBinding, readBinding } from "../../../src/domain/write/confirmation.js";
import { FakeSigner } from "../../fakes/fake-signer.js";

const NOW = Date.parse("2026-12-13T20:00:00Z");
const signer = new FakeSigner();
const call = folderCallDigest(signer, { folder: "/books/Big", allowDuplicate: false });

const read = (token: string) => readBinding(signer, token, { purpose: "add_books", call, now: NOW });

describe("a folder Confirmation", () => {
  it("reads back with the folder's count and size", () => {
    const shown = {
      purpose: "add_books",
      shape: "folder",
      libraryId: "test-library",
      call,
      files: 21,
      bytes: 0,
    } as const;

    expect(read(issueBinding(signer, shown, NOW).token)).toEqual({
      ok: true,
      value: { ...shown, expiresAt: NOW + 10 * 60_000 },
    });
  });

  it("is another call's for another folder or allow_duplicate", () => {
    const shown = { purpose: "add_books", shape: "folder", libraryId: "test-library", files: 21, bytes: 9 } as const;
    const other = (folder: string, allowDuplicate: boolean) =>
      issueBinding(signer, { ...shown, call: folderCallDigest(signer, { folder, allowDuplicate }) }, NOW).token;

    expect([read(other("/books/Other", false)), read(other("/books/Big", true))]).toEqual([
      { ok: false, error: { code: "confirmation_invalid", reason: "other_call" } },
      { ok: false, error: { code: "confirmation_invalid", reason: "other_call" } },
    ]);
  });

  it.each([
    ["a negative count", { files: -1, bytes: 9 }],
    ["a fractional size", { files: 21, bytes: 1.5 }],
    ["a count as text", { files: "21", bytes: 9 }],
    ["no size", { files: 21 }],
  ])("reads a well-signed payload with %s as unreadable", (_, size) => {
    const claims = {
      v: 3,
      purpose: "add_books",
      shape: "folder",
      libraryId: "test-library",
      call,
      expiresAt: NOW + 1,
      ...size,
    };
    const payload = toBase64Url(JSON.stringify(claims));

    expect(read(`${payload}.${signer.sign(payload)}`)).toEqual({
      ok: false,
      error: { code: "confirmation_invalid", reason: "unreadable" },
    });
  });
});

describe("folderHeld", () => {
  const binding = {
    purpose: "add_books",
    shape: "folder",
    libraryId: "test-library",
    call,
    expiresAt: NOW,
    files: 21,
    bytes: 160,
  } as const;

  it.each([
    [{ files: 21, bytes: 160 }, "held"],
    [
      { files: 21, bytes: 161 },
      {
        code: "confirmation_invalid",
        reason: "folder_changed",
        previewed: { files: 21, bytes: 160 },
        now: { files: 21, bytes: 161 },
      },
    ],
    [
      { files: 20, bytes: 160 },
      {
        code: "confirmation_invalid",
        reason: "folder_changed",
        previewed: { files: 21, bytes: 160 },
        now: { files: 20, bytes: 160 },
      },
    ],
  ])("judges a folder of %j", (now, judged) => {
    expect(folderHeld(binding, now)).toEqual(judged);
  });
});
