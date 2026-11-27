// Where the Data directory is on each platform (ADR-0019), and the CALIBRE_MCP_DATA_DIR override.
import { describe, expect, it } from "vitest";
import { dataDirPath } from "../../../src/adapters/storage/data-dir.js";

describe("dataDirPath", () => {
  it("uses Application Support on macOS", () => {
    expect(dataDirPath({ env: {}, platform: "darwin", home: "/Users/ann" })).toBe(
      "/Users/ann/Library/Application Support/calibre-mcp-next",
    );
  });

  it("uses %APPDATA% on Windows", () => {
    const env = { APPDATA: String.raw`C:\Users\ann\AppData\Roaming` };
    expect(dataDirPath({ env, platform: "win32", home: String.raw`C:\Users\ann` })).toBe(
      String.raw`C:\Users\ann\AppData\Roaming\calibre-mcp-next`,
    );
  });

  it(String.raw`falls back to AppData\Roaming under the home directory when %APPDATA% is unset`, () => {
    expect(dataDirPath({ env: {}, platform: "win32", home: String.raw`C:\Users\ann` })).toBe(
      String.raw`C:\Users\ann\AppData\Roaming\calibre-mcp-next`,
    );
  });

  it("uses $XDG_DATA_HOME elsewhere", () => {
    const env = { XDG_DATA_HOME: "/data/ann" };
    expect(dataDirPath({ env, platform: "linux", home: "/home/ann" })).toBe("/data/ann/calibre-mcp-next");
  });

  it("defaults to ~/.local/share elsewhere", () => {
    expect(dataDirPath({ env: {}, platform: "linux", home: "/home/ann" })).toBe(
      "/home/ann/.local/share/calibre-mcp-next",
    );
  });

  it("lets CALIBRE_MCP_DATA_DIR override every platform, trimmed", () => {
    const env = { CALIBRE_MCP_DATA_DIR: "  /srv/calibre-mcp  ", XDG_DATA_HOME: "/data/ann" };
    expect(dataDirPath({ env, platform: "linux", home: "/home/ann" })).toBe("/srv/calibre-mcp");
  });

  it("ignores a blank CALIBRE_MCP_DATA_DIR", () => {
    expect(dataDirPath({ env: { CALIBRE_MCP_DATA_DIR: " " }, platform: "darwin", home: "/Users/ann" })).toBe(
      "/Users/ann/Library/Application Support/calibre-mcp-next",
    );
  });
});
