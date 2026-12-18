import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadSettings } from "../../../src/adapters/runtime/env-settings.js";

describe("loadSettings", () => {
  it("defaults to a local anonymous Content Server with the Write gate off", () => {
    expect(loadSettings({})).toEqual({
      serverUrl: "http://localhost:8080",
      writeEnabled: false,
      requestTimeoutMs: 10_000,
      maxRetries: 2,
      retryBaseDelayMs: 250,
      totalDeadlineMs: 25_000,
      addRoots: [join(homedir(), "Documents"), join(homedir(), "Downloads")],
      toolsets: ["core", "reading", "reader", "browse", "annotations", "curation", "trash", "write"],
    });
  });

  it("reads the add roots from CALIBRE_MCP_ADD_ROOTS, split on the path delimiter and made absolute (#33)", () => {
    const roots = ["/books", "", " relative/dir ", "/more/"].join(delimiter);
    expect(loadSettings({ CALIBRE_MCP_ADD_ROOTS: roots }).addRoots).toEqual([
      "/books",
      resolve("relative/dir"),
      "/more",
    ]);
  });

  it("keeps the default add roots for a blank CALIBRE_MCP_ADD_ROOTS", () => {
    expect(loadSettings({ CALIBRE_MCP_ADD_ROOTS: "  " }).addRoots).toEqual([
      join(homedir(), "Documents"),
      join(homedir(), "Downloads"),
    ]);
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

  // #73: the URL is printed in calibre_status and every Content Server error, so a login in it would leak.
  describe("a login in CALIBRE_MCP_SERVER_URL", () => {
    const PASSWORD = "p@ss:w%40rd";
    const refusal =
      "CALIBRE_MCP_SERVER_URL must not carry a login (user:password@host). Set CALIBRE_MCP_USERNAME and " +
      "CALIBRE_MCP_PASSWORD instead, and remove the login from the URL.";
    // Every way the password can sit in a URL: as typed, percent-encoded, and a user name alone.
    it.each([
      `http://reader:${encodeURIComponent(PASSWORD)}@localhost:8080`,
      `http://reader:${PASSWORD}@localhost:8080`,
      `ftp://reader:${encodeURIComponent(PASSWORD)}@localhost:8080`,
      "http://reader@localhost:8080",
    ])("is refused without echoing it: %s", (url) => {
      expect(() => loadSettings({ CALIBRE_MCP_SERVER_URL: url })).toThrow(new Error(refusal));
    });

    it("never echoes a URL that cannot be parsed, which may hide a password", () => {
      const url = `http//reader:${PASSWORD}@localhost`;
      expect(() => loadSettings({ CALIBRE_MCP_SERVER_URL: url })).toThrow(
        new Error(
          "CALIBRE_MCP_SERVER_URL must be an http:// or https:// URL; the value given is not one (not shown, as it may hold a password).",
        ),
      );
    });
  });

  // #178: CALIBRE_MCP_TOOLSETS, read once at startup like the other settings
  describe("CALIBRE_MCP_TOOLSETS", () => {
    const ALL = ["core", "reading", "reader", "browse", "annotations", "curation", "trash", "write"];

    it.each([[""], ["  "], [" , ,"]])("turns every Toolset on for %j", (value) => {
      expect(loadSettings({ CALIBRE_MCP_TOOLSETS: value }).toolsets).toEqual(ALL);
    });

    it("keeps core on when the list leaves it out", () => {
      expect(loadSettings({ CALIBRE_MCP_TOOLSETS: "reading" }).toolsets).toEqual(["core", "reading"]);
    });

    it("takes core alone as core alone", () => {
      expect(loadSettings({ CALIBRE_MCP_TOOLSETS: "core" }).toolsets).toEqual(["core"]);
    });

    it("trims each name, ignores case, drops empty entries and repeats, in Toolset order", () => {
      expect(loadSettings({ CALIBRE_MCP_TOOLSETS: " Browse ,, READING,core,reading " }).toolsets).toEqual([
        "core",
        "reading",
        "browse",
      ]);
    });

    it("refuses an unknown name at startup, naming it and every valid name", () => {
      expect(() => loadSettings({ CALIBRE_MCP_TOOLSETS: "core,raeding" })).toThrow(
        new Error(
          'CALIBRE_MCP_TOOLSETS names an unknown Toolset: "raeding". Valid names: core, reading, reader, browse, annotations, curation, trash, write.',
        ),
      );
    });

    it("names every unknown name in one refusal", () => {
      expect(() => loadSettings({ CALIBRE_MCP_TOOLSETS: "raeding,Brwose" })).toThrow(
        /unknown Toolsets: "raeding", "Brwose"\./,
      );
    });
  });
});
