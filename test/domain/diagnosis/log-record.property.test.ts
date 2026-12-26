// A Server log record stays one line for any string, and a capped string stays within its cap.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { boundValue, formatRecord } from "../../../src/domain/diagnosis/log-record.js";

const CAP = 512;

describe("Server log record", () => {
  it("serialises any string value to one line with no unescaped newline", async () => {
    await fc.assert(
      fc.property(fc.string({ unit: "grapheme", maxLength: 700 }), (s) => {
        const line = formatRecord({ ts: "2026-11-26T00:00:00.000Z", lvl: "info", msg: s, pid: 1, meta: { s } }, "");
        expect(line).not.toMatch(/[\n\r\u2028\u2029]/);
      }),
    );
  });

  it("never caps a string to more than 512 characters plus its marker", async () => {
    await fc.assert(
      fc.property(fc.string({ unit: "binary", maxLength: 2000 }), (s) => {
        const bounded = boundValue(s, "");
        const marker = s.length > CAP ? `…(+${s.length - CAP} chars)` : "";
        expect(typeof bounded === "string" && bounded.length <= CAP + marker.length && bounded.endsWith(marker)).toBe(
          true,
        );
      }),
    );
  });
});
