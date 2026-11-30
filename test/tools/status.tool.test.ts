// Tool seam: calibre_status through the in-memory MCP client, over a FakeContentServer.
import { afterEach, describe, expect, it } from "vitest";
import { aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function callStatus(server: FakeContentServer, settings = fakeSettings) {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { server, settings });
  open.push(connected);
  return connected.client.callTool({ name: "calibre_status", arguments: {} });
}

function textOf(result: Awaited<ReturnType<typeof callStatus>>): string {
  const block = result.content.find((c) => c.type === "text");
  return block?.type === "text" ? block.text : "";
}

describe("calibre_status", () => {
  it("carries every fact of structuredContent in the text too (ADR-0010)", async () => {
    const library = aLibrary({ id: "Main_Books", name: "Main Books" });
    const server = new FakeContentServer({
      info: { libraries: [library], defaultLibraryId: library.id },
      ftsLibraryIds: [library.id],
    });
    const result = await callStatus(server, { ...fakeSettings, writeEnabled: true });
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    const facts = [
      "calibre-mcp-next",
      "1.2.3",
      "modern",
      fakeSettings.serverUrl,
      "9.19.0",
      "Main Books",
      "Main_Books",
      "full-text search enabled",
      "Login: none",
      "Write gate: on",
    ];
    for (const fact of facts) expect(text).toContain(fact);
    expect(result.structuredContent).toMatchObject({
      calibre_version: "9.19.0",
      libraries: [{ library_id: "Main_Books", name: "Main Books", is_default: true, full_text_search: "enabled" }],
      write_gate: "on",
      login: "none",
    });
  });

  it("answers an unreachable Content Server as a normal result with the URL and the next step", async () => {
    const server = new FakeContentServer();
    server.failWith({ code: "unreachable", retryable: true, url: fakeSettings.serverUrl });
    const result = await callStatus(server);
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toContain(fakeSettings.serverUrl);
    expect(text).toMatch(/unreachable/);
    expect(text).toMatch(/Calibre version unknown/);
    expect(text).toMatch(/Libraries unknown/);
    expect(result.structuredContent).toMatchObject({
      calibre_version: "unknown",
      libraries: "unknown",
      content_server: { reachable: false, problem: { code: "unreachable", retryable: true } },
    });
  });
});
