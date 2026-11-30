// Tool seam for #71: calibre_status shows the Server log's Recent errors, the Content Server retry
// counter, today's log file, the process id and uptime, in the text and in structuredContent.
import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createContentServer } from "../../src/adapters/content-server/content-server.js";
import { BOOK_TEXT_SOURCE } from "../../src/app/ports/book-text.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { startReplayServer, type ReplayServer } from "../fakes/replay-server.js";
import { connectStdio, fakeSettings, LOG_NOW, type Connected, type PortOverrides } from "../helpers.js";

const open: Connected[] = [];
const replays: ReplayServer[] = [];
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
  await Promise.all(replays.splice(0).map((r) => r.close()));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

function shelf(): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [aBook({ id: 42, title: "Dune" })] },
  });
}

@Injectable()
class KaboomTool {
  @Tool({ name: "test_kaboom", description: "Throws, for the status tests." })
  kaboom(): never {
    throw new Error("kaboom");
  }
}

async function connect(
  ports: PortOverrides,
  extra: Parameters<typeof connectStdio>[1] = [],
): Promise<Connected["client"]> {
  const connected = await connectStdio({ pin: "2026-07-28" }, extra, ports);
  open.push(connected);
  return connected.client;
}

interface Status {
  text: string;
  serverLog: unknown;
}

async function status(client: Connected["client"]): Promise<Status> {
  const result = await client.callTool({ name: "calibre_status", arguments: {} });
  const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
  return { text, serverLog: withServerLog.parse(result.structuredContent ?? {}).server_log };
}

const TS = LOG_NOW.toISOString();
const withServerLog = z.object({ server_log: z.unknown() });

describe("calibre_status, Recent errors", () => {
  it("groups two unreachable calibre_find_books calls into one group with count 2, in both channels", async () => {
    const server = shelf();
    server.failWith({ code: "unreachable", retryable: true, url: "http://localhost:8080" });
    const client = await connect({ server });
    for (const query of ["a", "b"]) {
      await client.callTool({ name: "calibre_find_books", arguments: { query } });
    }
    const { text, serverLog } = await status(client);
    expect(serverLog).toMatchObject({
      recent_errors: [
        {
          tool: "calibre_find_books",
          error_code: "unreachable",
          library_id: null,
          count: 2,
          first_at: TS,
          last_at: TS,
        },
      ],
    });
    expect(text).toContain(`- calibre_find_books · unreachable · no Library · count 2, first ${TS}, last ${TS}`);
  });

  it("records no Library for a fault before the Library was resolved, whatever the call named (#120)", async () => {
    const server = shelf();
    server.failWith({ code: "unreachable", retryable: true, url: "http://localhost:8080" });
    const client = await connect({ server });
    await client.callTool({ name: "calibre_find_books", arguments: { library_id: "My Books" } });
    expect((await status(client)).serverLog).toMatchObject({
      recent_errors: [{ tool: "calibre_find_books", error_code: "unreachable", library_id: null, count: 1 }],
    });
  });

  it("puts one Library's faults in one group, named by display name or by Library ID (#120)", async () => {
    // Full-text search is off in My_Books: a Server fault whose error carries the resolved Library ID.
    const client = await connect({ server: shelf() });
    for (const library of ["My Books", "My_Books"]) {
      await client.callTool({ name: "calibre_search_full_text", arguments: { query: "dune", library } });
    }
    expect((await status(client)).serverLog).toMatchObject({
      recent_errors: [
        { tool: "calibre_search_full_text", error_code: "fts_disabled", library_id: "My_Books", count: 2 },
      ],
    });
  });

  it("puts a converter fault after the Library is resolved under its Library ID, by name or ID (#138)", async () => {
    const texts = new FakeBookTextSource({});
    texts.failWith({ code: "converter_missing", retryable: false, format: "pdf", converter: "pdftotext" });
    const client = await connect({ server: shelf(), providerOverrides: [{ token: BOOK_TEXT_SOURCE, value: texts }] });
    for (const library of ["My Books", "My_Books"]) {
      await client.callTool({ name: "calibre_read_book", arguments: { book_id: 42, library_id: library } });
    }
    expect((await status(client)).serverLog).toMatchObject({
      recent_errors: [{ tool: "calibre_read_book", error_code: "converter_missing", library_id: "My_Books", count: 2 }],
    });
  });

  it("says No server errors since start, with the pid and uptime, after a normal call", async () => {
    const client = await connect({ server: shelf() });
    await client.callTool({ name: "calibre_get_book", arguments: { book_id: 42 } });
    const { text, serverLog } = await status(client);
    expect(serverLog).toMatchObject({ pid: 4242, uptime_ms: 0, recent_errors: [] });
    expect(text).toContain("No server errors since start.");
    expect(text).toContain("Process 4242, up 0 s.");
  });

  it("leaves Recent errors empty after an invalid_query", async () => {
    const server = shelf();
    server.failSearchWith({
      code: "invalid_query",
      retryable: false,
      url: "http://localhost:8080",
      query: 'tags:"x',
      reason: "Unmatched quote",
    });
    const client = await connect({ server });
    await client.callTool({ name: "calibre_find_books", arguments: { query: 'tags:"x' } });
    expect((await status(client)).serverLog).toMatchObject({ recent_errors: [] });
  });

  it("adds an internal group for a throwing tool", async () => {
    const client = await connect({ server: shelf() }, [KaboomTool]);
    await client.callTool({ name: "test_kaboom", arguments: {} });
    const { text, serverLog } = await status(client);
    expect(serverLog).toMatchObject({
      recent_errors: [{ tool: "test_kaboom", error_code: "internal", library_id: null, count: 1 }],
    });
    expect(text).toContain(`- test_kaboom · internal · no Library · count 1, first ${TS}, last ${TS}`);
  });

  it("shows the Content Server retry counter and today's log file", async () => {
    const replay = await startReplayServer({
      intercept: (target, attempt) => (target === "/ajax/library-info" && attempt === 1 ? { status: 503 } : undefined),
    });
    replays.push(replay);
    const logDir = mkdtempSync(path.join(tmpdir(), "cmcp-status-"));
    dirs.push(logDir);
    const settings = { ...fakeSettings, serverUrl: replay.url, maxRetries: 2 };
    const client = await connect({ logDir, serverWith: (log) => createContentServer(settings, log) });
    const { text, serverLog } = await status(client);
    const logFile = path.join(logDir, "calibre-mcp-2026-11-26.jsonl");
    expect(serverLog).toMatchObject({
      log_file: logFile,
      content_server_retries: { retries: 1, gave_ups: 0, last_at: TS },
    });
    expect(text).toContain(`Log file: ${logFile}.`);
    expect(text).toContain(`Content Server retries: 1, give-ups: 0, last at ${TS}.`);
  });
});
