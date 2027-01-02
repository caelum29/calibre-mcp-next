// CALIBRE_MCP_LIBRARY as the settings adapter reads it (#701).
import { describe, expect, it } from "vitest";
import { loadSettings } from "../../../src/adapters/runtime/env-settings.js";

describe("loadSettings, CALIBRE_MCP_LIBRARY", () => {
  it("keeps the Library ID or display name given, trimmed", () => {
    expect(loadSettings({ CALIBRE_MCP_LIBRARY: " Work Books " }).library).toBe("Work Books");
  });

  it("reads a blank value as unset", () => {
    expect(loadSettings({ CALIBRE_MCP_LIBRARY: "  " })).not.toHaveProperty("library");
  });
});
