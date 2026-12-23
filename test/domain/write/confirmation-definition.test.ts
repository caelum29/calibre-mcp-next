// Domain seam (#499, ADR-0044): the definition shape of a Confirmation. It binds a named definition by its
// name and one digest of its expression as the Preview showed it, so a definition replaced or removed
// since ends the human's yes; the digest keeps it short for an expression of any length.
import { describe, expect, it } from "vitest";
import { fromBase64Url, toBase64Url } from "../../../src/domain/kernel/base64url.js";
import {
  definitionCallDigest,
  definitionHeld,
  issueBinding,
  readBinding,
} from "../../../src/domain/write/confirmation.js";
import { describeConfirmationRefused } from "../../../src/domain/write/confirmation-text.js";
import { FakeSigner } from "../../fakes/fake-signer.js";

const NOW = Date.parse("2026-12-23T18:00:00Z");
const signer = new FakeSigner();
const RUST = { name: "Rust", expression: 'tags:"=Rust"' };
const call = definitionCallDigest(signer, RUST.name);

const shown = { purpose: "remove_saved_search", shape: "definition", libraryId: "test-library", call } as const;
const read = (token: string, name = RUST.name) =>
  readBinding(signer, token, {
    purpose: "remove_saved_search",
    call: definitionCallDigest(signer, name),
    now: NOW,
  });

const binding = () => {
  const held = read(issueBinding(signer, { ...shown, ...RUST }, NOW).token);
  if (!held.ok) throw new Error(`unreadable: ${JSON.stringify(held)}`);
  return held.value;
};

describe("a definition Confirmation", () => {
  it("reads back with the name and one digest of the expression", () => {
    expect(binding()).toEqual({
      ...shown,
      name: "Rust",
      digest: expect.any(String) as unknown,
      expiresAt: NOW + 10 * 60_000,
    });
  });

  it("holds no expression, so it is as short for a long one", () => {
    const expression = Array.from({ length: 2000 }, (_, id) => `id:${id}`).join(" or ");
    const { token } = issueBinding(signer, { ...shown, name: "Rust", expression }, NOW);
    expect(token.length).toBeLessThan(600);
    expect(JSON.parse(fromBase64Url(token.split(".")[0] ?? ""))).not.toHaveProperty("expression");
  });

  it("is another call's for another name", () => {
    expect(read(issueBinding(signer, { ...shown, ...RUST }, NOW).token, "Fresh")).toEqual({
      ok: false,
      error: { code: "confirmation_invalid", reason: "other_call" },
    });
  });

  it.each([
    ["no name", { digest: "x" }],
    ["a name that is no text", { name: 7, digest: "x" }],
    ["no digest", { name: "Rust" }],
  ])("reads a well-signed payload with %s as unreadable", (_, claims) => {
    const payload = toBase64Url(JSON.stringify({ v: 3, ...shown, expiresAt: NOW + 1, ...claims }));
    expect(read(`${payload}.${signer.sign(payload)}`)).toEqual({
      ok: false,
      error: { code: "confirmation_invalid", reason: "unreadable" },
    });
  });
});

describe("definitionHeld", () => {
  it("holds while the Library has the name with the expression the Preview showed", () => {
    expect(definitionHeld(signer, binding(), RUST)).toBe("held");
  });

  it("does not hold once the expression is another", () => {
    expect(definitionHeld(signer, binding(), { ...RUST, expression: 'tags:"=Rustlang"' })).toEqual({
      code: "confirmation_invalid",
      reason: "definition_changed",
      name: "Rust",
      now: "replaced",
    });
  });

  it("does not hold once the name is gone", () => {
    expect(definitionHeld(signer, binding(), undefined)).toEqual({
      code: "confirmation_invalid",
      reason: "definition_changed",
      name: "Rust",
      now: "gone",
    });
  });
});

describe("the refusal's text", () => {
  const toolCall = { tool: "calibre_manage_saved_searches", undone: "removed", callParams: "another name or Library" };
  const NEXT =
    "Nothing was removed. Call calibre_manage_saved_searches without confirmation for a new Preview, and show it to the user again.";

  it.each([
    ["replaced", '"Rust" was given another expression since the Preview.'],
    ["gone", '"Rust" is no longer in the Library.'],
  ] as const)("says what happened to a definition that is %s", (now, cause) => {
    const refused = { code: "confirmation_invalid", reason: "definition_changed", name: "Rust", now } as const;
    expect(describeConfirmationRefused(refused, toolCall)).toBe(`${cause} ${NEXT}`);
  });
});
