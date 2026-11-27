import { describe, expect, it } from "vitest";
import { createNodeRuntime } from "../../../src/adapters/runtime/node-runtime.js";

describe("node runtime adapter", () => {
  it("reads name and version from package.json and facts from the process", () => {
    const runtime = createNodeRuntime();
    expect(runtime.serverName()).toBe("calibre-mcp-next");
    expect(runtime.serverVersion()).toMatch(/^\d+\.\d+\.\d+/);
    expect(runtime.nodeVersion()).toBe(process.version);
    expect(runtime.uptimeMs()).toBeGreaterThan(0);
  });
});
