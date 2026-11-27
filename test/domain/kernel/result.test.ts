import { describe, expect, it } from "vitest";
import { err, ok, type Result } from "../../../src/domain/kernel/result.js";

describe("Result", () => {
  it("wraps a value and an error as tagged variants a caller can narrow", () => {
    const success: Result<number, { code: "boom" }> = ok(3);
    const failure: Result<number, { code: "boom" }> = err({ code: "boom" });
    expect(success).toEqual({ ok: true, value: 3 });
    expect(failure).toEqual({ ok: false, error: { code: "boom" } });
    if (success.ok) expect(success.value + 1).toBe(4);
    if (!failure.ok) expect(failure.error.code).toBe("boom");
  });
});
