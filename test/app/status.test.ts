import { describe, expect, it } from "vitest";
import { getStatus } from "../../src/app/status.js";
import type { Settings } from "../../src/app/ports/runtime.js";
import { formatStatus } from "../../src/domain/diagnosis/status.js";
import { TOOLSETS } from "../../src/domain/kernel/toolset.js";
import { aCalibreVersion, aLibrary, aLibraryInfo } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeConverterLookup } from "../fakes/fake-converter-lookup.js";
import { FakeServerLog } from "../fakes/fake-server-log.js";
import { fakeRuntime } from "../helpers.js";

function settings(over: Partial<Settings> = {}): Settings {
  return {
    serverUrl: "http://localhost:8080",
    writeEnabled: false,
    requestTimeoutMs: 1000,
    maxRetries: 0,
    retryBaseDelayMs: 1,
    totalDeadlineMs: 5000,
    addRoots: [],
    toolsets: TOOLSETS,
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
      {
        server,
        settings: settings({ writeEnabled: true }),
        runtime: fakeRuntime,
        log: new FakeServerLog(),
        converters: new FakeConverterLookup(),
      },
      { era: "modern", clientCapabilities: "unknown" },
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
    const report = await getStatus(
      {
        server,
        settings: settings(),
        runtime: fakeRuntime,
        log: new FakeServerLog(),
        converters: new FakeConverterLookup(),
      },
      { era: "legacy", clientCapabilities: "unknown" },
    );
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
    const report = await getStatus(
      {
        server,
        settings: settings(),
        runtime: fakeRuntime,
        log: new FakeServerLog(),
        converters: new FakeConverterLookup(),
      },
      { era: "modern", clientCapabilities: "unknown" },
    );
    const text = formatStatus(report);
    expect(text).toContain("CALIBRE_MCP_USERNAME");
    expect(text).toContain("CALIBRE_MCP_PASSWORD");
  });

  it("says the login was refused without echoing the password", async () => {
    const server = new FakeContentServer();
    server.failWith({ code: "login_refused", retryable: false, url: "http://localhost:8080", username: "reader" });
    const text = formatStatus(
      await getStatus(
        {
          server,
          settings: settings({ username: "reader", password: "hunter2" }),
          runtime: fakeRuntime,
          log: new FakeServerLog(),
          converters: new FakeConverterLookup(),
        },
        { era: "modern", clientCapabilities: "unknown" },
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
        {
          server,
          settings: settings({ serverUrl: url }),
          runtime: fakeRuntime,
          log: new FakeServerLog(),
          converters: new FakeConverterLookup(),
        },
        { era: "modern", clientCapabilities: "unknown" },
      );
      expect(report.warnings.length > 0).toBe(warns);
      if (warns) expect(formatStatus(report)).toMatch(/clear text/i);
    },
  );

  // #172: before 9.2.1 Calibre itself runs template searches, which can run code inside it.
  it("warns that Calibre 9.2.0 runs template searches and names 9.2.1", async () => {
    const server = new FakeContentServer({ info: aLibraryInfo({ calibreVersion: aCalibreVersion("9.2.0") }) });
    const report = await getStatus(
      {
        server,
        settings: settings(),
        runtime: fakeRuntime,
        log: new FakeServerLog(),
        converters: new FakeConverterLookup(),
      },
      { era: "modern", clientCapabilities: "unknown" },
    );
    expect(report.warnings).toEqual([expect.stringMatching(/9\.2\.0.*template.*9\.2\.1/i)]);
  });

  it.each([aCalibreVersion("9.2.1"), aCalibreVersion("9.19"), "unknown" as const])(
    "gives no template warning for Calibre %o",
    async (calibreVersion) => {
      const server = new FakeContentServer({ info: aLibraryInfo({ calibreVersion }) });
      const report = await getStatus(
        {
          server,
          settings: settings(),
          runtime: fakeRuntime,
          log: new FakeServerLog(),
          converters: new FakeConverterLookup(),
        },
        { era: "modern", clientCapabilities: "unknown" },
      );
      expect(report.warnings).toEqual([]);
    },
  );

  it("reports full-text search as unknown when that one call fails", async () => {
    const server = new FakeContentServer({ info: { libraries: [main], defaultLibraryId: main.id } });
    server.failFtsWith({ code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 1 });
    const report = await getStatus(
      {
        server,
        settings: settings(),
        runtime: fakeRuntime,
        log: new FakeServerLog(),
        converters: new FakeConverterLookup(),
      },
      { era: "modern", clientCapabilities: "unknown" },
    );
    expect(report.libraries).toMatchObject([{ id: "Main_Books", fullTextSearch: "unknown" }]);
  });
});

// #71: the Server log's snapshot reaches the status as it is; the use-case only reads it.
describe("status use-case, Server log", () => {
  it("copies the ServerLog snapshot: Recent errors, retries, log file, pid and uptime", async () => {
    const now = new Date("2026-11-26T10:00:00.000Z");
    const log = new FakeServerLog(() => now, {
      pid: 77,
      uptimeMs: 1234,
      logFile: "/data/logs/calibre-mcp-2026-11-26.jsonl",
    });
    await log.withCall("calibre_find_books", async () =>
      log.toolCallEnded({ durationMs: 3, isError: true, errorCode: "unreachable", libraryId: "Main_Books" }),
    );
    log.contentServerRetry({ attempt: 1, retryable: true, path: "/ajax/library-info" });
    const server = new FakeContentServer({ info: { libraries: [main], defaultLibraryId: main.id } });
    const report = await getStatus(
      { server, settings: settings(), runtime: fakeRuntime, log, converters: new FakeConverterLookup() },
      { era: "modern", clientCapabilities: "unknown" },
    );
    expect(report.serverLog).toEqual({
      pid: 77,
      uptimeMs: 1234,
      logFile: "/data/logs/calibre-mcp-2026-11-26.jsonl",
      contentServerRetries: { retries: 1, gaveUps: 0, lastAt: now.toISOString() },
      recentErrors: [
        {
          tool: "calibre_find_books",
          errorCode: "unreachable",
          libraryId: "Main_Books",
          count: 1,
          firstAt: now.toISOString(),
          lastAt: now.toISOString(),
        },
      ],
    });
  });
});

// #223: Write access, from a probe that changes nothing, beside the Write gate
const statusOf = (server: FakeContentServer, writeEnabled: boolean) =>
  getStatus(
    {
      server,
      settings: settings({ writeEnabled }),
      runtime: fakeRuntime,
      log: new FakeServerLog(),
      converters: new FakeConverterLookup(),
    },
    { era: "modern", clientCapabilities: "unknown" },
  );

describe("status use-case, Write access", () => {
  const REFUSAL = "Anonymous users are not allowed to make changes";
  const refusing = () =>
    new FakeContentServer({
      info: { libraries: [comics, main], defaultLibraryId: main.id },
      writeAccess: { access: "refused", reason: REFUSAL },
    });

  it("probes the Default Library once and reports what Calibre allows", async () => {
    const server = new FakeContentServer({ info: { libraries: [comics, main], defaultLibraryId: main.id } });
    const report = await statusOf(server, true);
    expect(report.writeAccess).toEqual({ access: "allowed" });
    expect(server.writeAccessProbes).toEqual(["Main_Books"]);
  });

  it("sends no probe when the Content Server is unreachable, and reports Write access unknown", async () => {
    const server = new FakeContentServer();
    server.failWith({ code: "unreachable", retryable: true, url: "http://localhost:8080" });
    const report = await statusOf(server, true);
    expect(report.writeAccess).toEqual({ access: "unknown", reason: "the Content Server is unreachable" });
    expect(server.writeAccessProbes).toEqual([]);
  });

  it("warns once, with the gate on and Calibre refusing, naming the setting, the error code and where to grant it", async () => {
    const report = await statusOf(refusing(), true);
    expect(report.writeAccess).toEqual({ access: "refused", reason: REFUSAL });
    expect(report.warnings).toEqual([
      expect.stringMatching(
        /CALIBRE_MCP_ENABLE_WRITE.*write_access_denied.*Allow un-authenticated local connections to make changes.*Preferences > Sharing over the net > User accounts/,
      ),
    ]);
  });

  it("probes with the gate off too, and reports the refusal without a warning", async () => {
    const server = refusing();
    const report = await statusOf(server, false);
    expect([report.writeAccess, report.warnings, server.writeAccessProbes]).toEqual([
      { access: "refused", reason: REFUSAL },
      [],
      ["Main_Books"],
    ]);
  });

  it("adds no warning when it cannot tell, with the gate on", async () => {
    const server = new FakeContentServer({ writeAccess: { access: "unknown", reason: "HTTP 500" } });
    const report = await statusOf(server, true);
    expect([report.writeAccess, report.warnings]).toEqual([{ access: "unknown", reason: "HTTP 500" }, []]);
  });
});
