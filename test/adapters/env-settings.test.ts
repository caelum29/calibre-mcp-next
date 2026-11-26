import { describe, expect, it } from "vitest";
import { loadSettings } from "../../src/adapters/env-settings.js";

describe("loadSettings", () => {
  it("defaults to a local anonymous Content Server with the Write gate off", () => {
    expect(loadSettings({})).toEqual({
      serverUrl: "http://localhost:8080",
      writeEnabled: false,
      requestTimeoutMs: 10_000,
      maxRetries: 2,
      retryBaseDelayMs: 250,
      totalDeadlineMs: 25_000,
    });
  });

  it("reads the URL, login and Write gate, trimming blanks and the trailing slash", () => {
    const settings = loadSettings({
      CALIBRE_MCP_SERVER_URL: " https://calibre.example.com/ ",
      CALIBRE_MCP_USERNAME: "reader",
      CALIBRE_MCP_PASSWORD: "pw",
      CALIBRE_MCP_ENABLE_WRITE: "true",
    });
    expect(settings).toMatchObject({
      serverUrl: "https://calibre.example.com",
      username: "reader",
      password: "pw",
      writeEnabled: true,
    });
  });

  it("treats empty credentials as unset, so the login stays anonymous (ADR-0007)", () => {
    const settings = loadSettings({ CALIBRE_MCP_USERNAME: "", CALIBRE_MCP_PASSWORD: "  " });
    expect(settings).not.toHaveProperty("username");
    expect(settings).not.toHaveProperty("password");
  });

  it.each([["1"], ["true"], ["TRUE"], ["yes"], ["on"]])("turns the Write gate on for %j", (value) => {
    expect(loadSettings({ CALIBRE_MCP_ENABLE_WRITE: value }).writeEnabled).toBe(true);
  });

  it.each([[""], ["0"], ["false"], ["no"], ["off"], ["maybe"]])("leaves the Write gate off for %j", (value) => {
    expect(loadSettings({ CALIBRE_MCP_ENABLE_WRITE: value }).writeEnabled).toBe(false);
  });

  it.each([["not a url"], ["ftp://calibre.example.com"], ["localhost:8080"]])(
    "refuses %j at startup, naming the setting",
    (url) => {
      expect(() => loadSettings({ CALIBRE_MCP_SERVER_URL: url })).toThrow(/CALIBRE_MCP_SERVER_URL/);
    },
  );
});
