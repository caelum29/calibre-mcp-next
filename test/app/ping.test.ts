import { describe, expect, it } from "vitest";
import { ping } from "../../src/app/ping.js";
import { formatPing } from "../../src/domain/ping.js";
import { fakeRuntime } from "../helpers.js";

describe("ping use-case", () => {
  it("reports runtime facts and the connection's protocol era", () => {
    expect(ping(fakeRuntime, "modern")).toEqual({
      ok: true,
      server: "calibre-mcp-next",
      version: "1.2.3",
      protocolEra: "modern",
      node: "v24.0.0",
      uptimeMs: 42,
    });
  });

  it("renders every reported fact in the text, since clients may drop structuredContent", () => {
    const report = ping(fakeRuntime, "legacy");
    const text = formatPing(report);
    for (const value of Object.values(report)) {
      if (value !== true) expect(text).toContain(String(value));
    }
  });
});
