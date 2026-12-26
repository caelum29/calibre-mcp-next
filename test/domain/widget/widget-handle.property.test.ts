// ADR-0018 property (#24): with the real HMAC Signer, a Widget handle with any one character changed
// is refused, whichever part (payload, dot or signature) the change hits.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { createHmacSigner } from "../../../src/adapters/runtime/hmac-signer.js";
import { issueWidgetHandle, readWidgetHandle } from "../../../src/domain/widget/widget-handle.js";

const root = mkdtempSync(join(tmpdir(), "widget-handle-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const signer = createHmacSigner({ env: {}, dataDir: { root: () => root } });

describe("Widget handle with the HMAC Signer", () => {
  it("is refused when any one character is changed", async () => {
    await fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 1, max: 100_000 }), { minLength: 1, maxLength: 20 }),
        fc.nat(),
        fc.integer({ min: 32, max: 126 }),
        (bookIds, at, code) => {
          const handle = issueWidgetHandle(signer, { libraryId: "My_Books", bookIds });
          const index = at % handle.length;
          fc.pre(handle.charCodeAt(index) !== code);
          const changed = `${handle.slice(0, index)}${String.fromCodePoint(code)}${handle.slice(index + 1)}`;
          expect(readWidgetHandle(signer, changed)).toEqual({ ok: false, error: { code: "invalid_handle" } });
        },
      ),
    );
  });
});
