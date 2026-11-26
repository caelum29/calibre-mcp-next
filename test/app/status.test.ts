import { describe, expect, it } from "vitest";
import { getStatus } from "../../src/app/status.js";
import type { Settings } from "../../src/app/ports.js";
import { formatStatus } from "../../src/domain/status.js";
import { aLibrary, aLibraryInfo } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { fakeRuntime } from "../helpers.js";

function settings(over: Partial<Settings> = {}): Settings {
  return {
    serverUrl: "http://localhost:8080",
    writeEnabled: false,
    requestTimeoutMs: 1000,
    maxRetries: 0,
    retryBaseDelayMs: 1,
    totalDeadlineMs: 5000,
    ...over,
  };
}

const main = aLibrary({ id: "Main_Books", name: "Main Books" });
const comics = aLibrary({ id: "Comics", name: "Comics" });

describe("status use-case", () => {
  it("reports the Libraries, Calibre version, full-text search, login and Write gate", async () => {
    const server = new FakeContentServer({
      info: { libraries: [main, comics], defaultLibraryId: main.id },
      ftsLibraryIds: [main.id],
    });
    const report = await getStatus(
      { server, settings: settings({ writeEnabled: true }), runtime: fakeRuntime },
      "modern",
    );
    expect(report).toMatchObject({
      contentServer: { url: "http://localhost:8080", reachable: true },
      calibreVersion: "9.19.0",
      libraries: [
        { id: "Main_Books", name: "Main Books", isDefault: true, fullTextSearch: "enabled" },
        { id: "Comics", name: "Comics", isDefault: false, fullTextSearch: "disabled" },
      ],
      login: "none",
      writeGate: "on",
      protocolEra: "modern",
      warnings: [],
    });
  });

  it("answers normally when nothing listens: unreachable, with unknown version and Libraries", async () => {
    const server = new FakeContentServer({ url: "http://localhost:8080" });
    server.failWith({ code: "unreachable", retryable: true, url: "http://localhost:8080" });
    const report = await getStatus({ server, settings: settings(), runtime: fakeRuntime }, "legacy");
    expect(report.contentServer).toMatchObject({ reachable: false, problem: { code: "unreachable", retryable: true } });
    expect(report.calibreVersion).toBe("unknown");
    expect(report.libraries).toBe("unknown");
    const text = formatStatus(report);
    expect(text).toContain("http://localhost:8080");
    expect(text).toMatch(/unreachable/i);
    expect(text).toMatch(/start calibre|content server/i);
  });

  it("names the two login settings when the server asks for a login and none is set", async () => {
    const server = new FakeContentServer();
    server.failWith({ code: "login_required", retryable: false, url: "http://localhost:8080" });
    const report = await getStatus({ server, settings: settings(), runtime: fakeRuntime }, "modern");
    const text = formatStatus(report);
    expect(text).toContain("CALIBRE_MCP_USERNAME");
    expect(text).toContain("CALIBRE_MCP_PASSWORD");
  });

  it("says the login was refused without echoing the password", async () => {
    const server = new FakeContentServer();
    server.failWith({ code: "login_refused", retryable: false, url: "http://localhost:8080", username: "reader" });
    const text = formatStatus(
      await getStatus(
        { server, settings: settings({ username: "reader", password: "hunter2" }), runtime: fakeRuntime },
        "modern",
      ),
    );
    expect(text).toContain("reader");
    expect(text).not.toContain("hunter2");
  });

  it.each([
    ["http://calibre.example.com:8080", "basic", true],
    ["http://localhost:8080", "basic", false],
    ["http://127.0.0.1:8080", "basic", false],
    ["https://calibre.example.com", "basic", false],
    ["http://calibre.example.com:8080", "digest", false],
  ] as const)(
    "warns about basic auth over plain http to a remote host: %s with %s -> %s",
    async (url, scheme, warns) => {
      const server = new FakeContentServer({ info: aLibraryInfo({ authScheme: scheme }) });
      const report = await getStatus(
        { server, settings: settings({ serverUrl: url }), runtime: fakeRuntime },
        "modern",
      );
      expect(report.warnings.length > 0).toBe(warns);
      if (warns) expect(formatStatus(report)).toMatch(/clear text/i);
    },
  );

  it("reports full-text search as unknown when that one call fails", async () => {
    const server = new FakeContentServer({ info: { libraries: [main], defaultLibraryId: main.id } });
    server.failFtsWith({ code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 1 });
    const report = await getStatus({ server, settings: settings(), runtime: fakeRuntime }, "modern");
    expect(report.libraries).toMatchObject([{ id: "Main_Books", fullTextSearch: "unknown" }]);
  });
});
