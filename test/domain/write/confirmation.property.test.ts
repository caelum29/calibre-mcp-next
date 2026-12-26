// ADR-0018 property (#34): with the real HMAC Signer, a Confirmation token with any one character
// changed is refused, whichever part of the token (payload, dot or signature) the change hits. Both
// shapes are held to it (#244, #288).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { createHmacSigner } from "../../../src/adapters/runtime/hmac-signer.js";
import { callDigest, issueBinding, readBinding } from "../../../src/domain/write/confirmation.js";

const root = mkdtempSync(join(tmpdir(), "confirmation-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const signer = createHmacSigner({ env: {}, dataDir: { root: () => root } });
const NOW = Date.parse("2026-11-30T12:00:00Z");

describe("Confirmation token with the HMAC Signer", () => {
  it.each(["books", "search"] as const)(
    "of the %s shape is refused when any one character is changed",
    async (shape) => {
      await fc.assert(
        fc.property(
          fc.record({
            ids: fc.uniqueArray(fc.integer({ min: 1, max: 100_000 }), { minLength: 1, maxLength: 5 }),
            query: fc.string({ minLength: 1, maxLength: 60 }),
          }),
          fc.nat(),
          fc.integer({ min: 32, max: 126 }),
          ({ ids, query }, at, code) => {
            const books = ids.map((id) => ({ id, lastModified: "2026-11-26T07:50:17+00:00" }));
            const call = callDigest(signer, shape === "books" ? { ids, change: "c" } : { query, change: "c" });
            const { token } = issueBinding(
              signer,
              { purpose: "update_books", shape, libraryId: "lib", call, books },
              NOW,
            );
            const index = at % token.length;
            fc.pre(token.charCodeAt(index) !== code);
            const changed = `${token.slice(0, index)}${String.fromCodePoint(code)}${token.slice(index + 1)}`;
            expect(readBinding(signer, changed, { purpose: "update_books", call, now: NOW })).toMatchObject({
              ok: false,
            });
          },
        ),
      );
    },
  );
});
