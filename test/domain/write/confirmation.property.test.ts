// ADR-0018 property (#34): with the real HMAC Signer, a Confirmation token with any one character
// changed is refused, whichever part of the token (payload, dot or signature) the change hits.
// The search shape of #244 is held to the same property.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { createHmacSigner } from "../../../src/adapters/runtime/hmac-signer.js";
import {
  issueConfirmation,
  issueSearchConfirmation,
  readConfirmation,
  readSelectionConfirmation,
} from "../../../src/domain/write/confirmation.js";

const root = mkdtempSync(join(tmpdir(), "confirmation-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const signer = createHmacSigner({ env: {}, dataDir: { root: () => root } });
const NOW = Date.parse("2026-11-30T12:00:00Z");

describe("Confirmation token with the HMAC Signer", () => {
  it("is refused when any one character is changed", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 1, max: 100_000 }), { minLength: 1, maxLength: 5 }),
        fc.nat(),
        fc.integer({ min: 32, max: 126 }),
        (ids, at, code) => {
          const books = ids.map((id) => ({ id, lastModified: "2026-11-26T07:50:17+00:00" }));
          const { token } = issueConfirmation(signer, { purpose: "remove_books", libraryId: "lib", ids, books }, NOW);
          const index = at % token.length;
          fc.pre(token.charCodeAt(index) !== code);
          const changed = `${token.slice(0, index)}${String.fromCodePoint(code)}${token.slice(index + 1)}`;
          expect(readConfirmation(signer, changed, { purpose: "remove_books", now: NOW })).toMatchObject({
            ok: false,
          });
        },
      ),
    );
  });
});

const changeOneCharacter = (token: string, at: number, code: number): string | undefined => {
  const index = at % token.length;
  if (token.charCodeAt(index) === code) return undefined;
  return `${token.slice(0, index)}${String.fromCodePoint(code)}${token.slice(index + 1)}`;
};

describe("search Confirmation token with the HMAC Signer (#244)", () => {
  it("is refused when any one character is changed", () => {
    fc.assert(
      fc.property(
        fc.record({ query: fc.string({ minLength: 1, maxLength: 60 }), found: fc.integer({ min: 1, max: 500 }) }),
        fc.nat(),
        fc.integer({ min: 32, max: 126 }),
        ({ query, found }, at, code) => {
          const preview = {
            purpose: "update_books" as const,
            libraryId: "lib",
            query,
            found,
            digest: "d",
            change: "c",
          };
          const changed = changeOneCharacter(issueSearchConfirmation(signer, preview, NOW).token, at, code);
          fc.pre(changed !== undefined);
          expect(readSelectionConfirmation(signer, changed ?? "", { purpose: "update_books", now: NOW })).toMatchObject(
            {
              ok: false,
            },
          );
        },
      ),
    );
  });
});
