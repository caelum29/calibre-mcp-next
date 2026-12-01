// Tests survive a loaded machine through one variable, CALIBRE_MCP_TEST_TIMEOUT_MS, read by
// vitest.config.ts (#212): unset keeps Vitest's own defaults; `pnpm test` sets it on a loaded
// machine, never in CI (#281).
import { describe, expect, it } from "vitest";
import { e2eTestTimeout, testLoadAware, testTimeouts } from "../../scripts/lib/test-timeout.mjs";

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

describe("testLoadAware (#281)", () => {
  it("raises the test timeout when the load per core is above 1, and says so in one line", () => {
    expect(testLoadAware({ load: 84.13, cpus: 10, env: {} })).toEqual({
      env: { CALIBRE_MCP_TEST_TIMEOUT_MS: "60000" },
      line: "test: load 84.1 on 10 cores, running with a 60 s test timeout\n",
    });
  });

  it("changes nothing at or below one runnable process per core", () => {
    expect(testLoadAware({ load: 10, cpus: 10, env: {} })).toBeNull();
    expect(testLoadAware({ load: 3.2, cpus: 10, env: {} })).toBeNull();
  });

  it("reads an unknown CPU count as an idle machine, not a loaded one", () => {
    expect(testLoadAware({ load: 50, cpus: Number.NaN, env: {} })).toBeNull();
  });

  it("leaves CI on Vitest's defaults whatever the load, so a slow test fails there the same on every runner", () => {
    expect(testLoadAware({ load: 4.8, cpus: 4, env: { CI: "true" } })).toBeNull();
  });

  it("raises it when CI is set but empty, as on a machine that is not CI", () => {
    expect(testLoadAware({ load: 4.8, cpus: 4, env: { CI: "" } })?.env).toEqual({
      CALIBRE_MCP_TEST_TIMEOUT_MS: "60000",
    });
  });

  it("keeps a test timeout the caller exported, and prints nothing", () => {
    expect(testLoadAware({ load: 50, cpus: 10, env: { CALIBRE_MCP_TEST_TIMEOUT_MS: "1000" } })).toBeNull();
  });
});
