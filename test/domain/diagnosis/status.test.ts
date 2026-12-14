// formatStatus: the Converters block names each converter with its path or "missing" (#111, ADR-0010).
import { describe, expect, it } from "vitest";
import { formatStatus, type StatusReport } from "../../../src/domain/diagnosis/status.js";

const report: StatusReport = {
  server: { name: "calibre-mcp-next", version: "1.2.3" },
  protocolEra: "modern",
  contentServer: { url: "http://localhost:8080", reachable: true, problem: null },
  calibreVersion: "9.19.0",
  libraries: [{ id: "Main_Books", name: "Main Books", isDefault: true, fullTextSearch: "enabled" }],
  login: "none",
  writeGate: "off",
  toolsets: ["core"],
  emptyToolsets: [],
  writeAccess: { access: "allowed" },
  clientCapabilities: "unknown",
  confirmationPath: "in_band",
  converters: [
    { name: "pdftotext", found: true, path: "/opt/homebrew/bin/pdftotext" },
    { name: "pdftohtml", found: false },
    { name: "ebook-convert", found: true, path: "/Applications/calibre.app/Contents/MacOS/ebook-convert" },
  ],
  warnings: [],
  serverLog: {
    pid: 77,
    uptimeMs: 1000,
    logFile: null,
    contentServerRetries: { retries: 0, gaveUps: 0 },
    recentErrors: [],
  },
};

describe("formatStatus, converters", () => {
  it("lists each converter with its path or missing under one Converters line", () => {
    const lines = formatStatus(report).split("\n");
    const start = lines.indexOf("Converters:");
    expect(lines.slice(start, start + 4)).toEqual([
      "Converters:",
      "- pdftotext: /opt/homebrew/bin/pdftotext",
      "- pdftohtml: missing",
      "- ebook-convert: /Applications/calibre.app/Contents/MacOS/ebook-convert",
    ]);
  });
});

describe("formatStatus, the Write gate", () => {
  it("names the variable that turns writes on when the gate is off (#36)", () => {
    expect(formatStatus(report).split("\n")).toContain(
      "Write gate: off (write tools are not listed; the user can set CALIBRE_MCP_ENABLE_WRITE=1 and restart this server to list them).",
    );
  });
});
