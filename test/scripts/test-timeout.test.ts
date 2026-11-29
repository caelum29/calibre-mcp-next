// Tests survive a loaded machine through one variable, CALIBRE_MCP_TEST_TIMEOUT_MS, read by
// vitest.config.ts (#212): unset keeps Vitest's own defaults, so CI is unchanged.
import { describe, expect, it } from "vitest";
import { testTimeouts } from "../../scripts/lib/test-timeout.mjs";

describe("testTimeouts", () => {
  it("sets no timeout when the variable is unset, leaving Vitest's 5 s test and 10 s hook defaults", () => {
    expect(testTimeouts(undefined)).toEqual({});
  });

  it("gives the test and the hook timeout the value of a positive whole number", () => {
    expect(testTimeouts("60000")).toEqual({ testTimeout: 60_000, hookTimeout: 60_000 });
    expect(testTimeouts("1")).toEqual({ testTimeout: 1, hookTimeout: 1 });
  });

  it.each(["", "abc", "0", "-1", "1.5", " 600", "600ms", "1e4"])(
    "fails at config load on %j, naming the variable and the value",
    (value) => {
      expect(() => testTimeouts(value)).toThrow(`CALIBRE_MCP_TEST_TIMEOUT_MS`);
      expect(() => testTimeouts(value)).toThrow(`got ${JSON.stringify(value)}`);
    },
  );
});
