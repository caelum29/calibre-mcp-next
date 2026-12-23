// Tests survive a loaded machine through one variable, CALIBRE_MCP_TEST_TIMEOUT_MS, read by
// vitest.config.ts (#212): unset keeps Vitest's own defaults; `pnpm test` sets it on every run
// outside CI, whatever the load (#774).
import { describe, expect, it } from "vitest";
import { e2eTestTimeout, localTestTimeout, testTimeouts } from "../../scripts/lib/test-timeout.mjs";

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

describe("testTimeouts edge cases (review of #212)", () => {
  it("takes Node's largest timer delay", () => {
    expect(testTimeouts("2147483647")).toEqual({ testTimeout: 2_147_483_647, hookTimeout: 2_147_483_647 });
  });

  it("refuses a delay past it, which Node would fire after 1 ms", () => {
    expect(() => testTimeouts("2147483648")).toThrow('from 1 to 2147483647, got "2147483648"');
  });
});

describe("e2eTestTimeout (#281)", () => {
  it("keeps 30 s when the variable is unset", () => {
    expect(e2eTestTimeout(undefined)).toBe(30_000);
  });

  it("takes the variable's test timeout when it is longer", () => {
    expect(e2eTestTimeout("60000")).toBe(60_000);
  });

  it("never goes below 30 s, so a short value does not shorten the e2e tests", () => {
    expect(e2eTestTimeout("10000")).toBe(30_000);
  });
});

describe("localTestTimeout (#774)", () => {
  const SIXTY_SECONDS = { CALIBRE_MCP_TEST_TIMEOUT_MS: "60000" };

  it.each([
    ["an idle machine", { load: 0.4, cpus: 10, env: {} }],
    ["a loaded machine", { load: 84.13, cpus: 10, env: {} }],
    ["an unknown CPU count", { load: 50, cpus: Number.NaN, env: {} }],
  ])("sets the 60 s test timeout on %s, since runs started together load it only later", (_name, context) => {
    expect(localTestTimeout(context)).toEqual(SIXTY_SECONDS);
  });

  it("leaves CI on Vitest's defaults, so a slow test still fails there", () => {
    expect(localTestTimeout({ env: { CI: "true" } })).toEqual({});
  });

  it("sets it when CI is set but empty, as on a machine that is not CI", () => {
    expect(localTestTimeout({ env: { CI: "" } })).toEqual(SIXTY_SECONDS);
  });

  it("keeps a test timeout the caller exported", () => {
    expect(localTestTimeout({ env: { CALIBRE_MCP_TEST_TIMEOUT_MS: "1000" } })).toEqual({});
  });
});
