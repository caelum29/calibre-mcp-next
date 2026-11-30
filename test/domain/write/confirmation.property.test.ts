// ADR-0018 property (#34): with the real HMAC Signer, a Confirmation token with any one character
// changed is refused, whichever part of the token (payload, dot or signature) the change hits.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { createHmacSigner } from "../../../src/adapters/runtime/hmac-signer.js";
import { issueConfirmation, readConfirmation } from "../../../src/domain/write/confirmation.js";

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
