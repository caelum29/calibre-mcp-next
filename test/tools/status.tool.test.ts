// Tool seam: calibre_status through the in-memory MCP client, over a FakeContentServer.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { createConverterLookup } from "../../src/adapters/converters/converter-lookup.js";
import { findConverters } from "../../src/adapters/converters/local-text-extractor.js";
import { CONVERTER_LOOKUP } from "../../src/app/ports/converters.js";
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

// #223: Write access in the text, right after the Write gate line, and in structuredContent alike
describe("calibre_status, Write access", () => {
  const REFUSAL = "Anonymous users are not allowed to make changes";

  it.each([
    [{ access: "allowed" }, "Write access: allowed"],
    [{ access: "refused", reason: REFUSAL }, `Write access: refused (${REFUSAL})`],
  ] as const)("carries %j in the line after the Write gate and in structuredContent", async (writeAccess, line) => {
    const result = await callStatus(new FakeContentServer({ writeAccess }), { ...fakeSettings, writeEnabled: true });
    const lines = textOf(result).split("\n");
    const gate = lines.findIndex((l) => l.startsWith("Write gate:"));
    expect(lines[gate + 1]?.slice(0, line.length)).toBe(line);
    expect(result.structuredContent).toMatchObject({ write_access: writeAccess });
  });

  it("puts the refusal's warning in the text and in structuredContent alike, with the gate on", async () => {
    const server = new FakeContentServer({ writeAccess: { access: "refused", reason: REFUSAL } });
    const result = await callStatus(server, { ...fakeSettings, writeEnabled: true });
    const { warnings } = z.object({ warnings: z.array(z.string()) }).parse(result.structuredContent);
    expect(warnings).toEqual([expect.stringContaining("write_access_denied")]);
    expect(textOf(result)).toContain(`Warning: ${warnings[0] ?? "none"}`);
  });

  it("names write_access in its output schema and Write access in its description", async () => {
    const connected = await connectStdio({ pin: "2026-07-28" }, [], { server: new FakeContentServer() });
    open.push(connected);
    const { tools } = await connected.client.listTools();
    const status = tools.find((t) => t.name === "calibre_status");
    expect(Object.keys(status?.outputSchema?.properties ?? {})).toContain("write_access");
    expect(status?.description).toMatch(/whether Calibre accepts writes from this login/);
  });
});

// #111: the converters in both channels, through the real lookup over a directory that has only pdftotext
describe("calibre_status, converters", () => {
  const bin = mkdtempSync(join(tmpdir(), "status-converters-"));
  const exe = process.platform === "win32" ? ".exe" : "";
  const pdftotext = join(bin, `pdftotext${exe}`);
  beforeAll(() => {
    writeFileSync(pdftotext, "");
  });
  afterAll(() => {
    rmSync(bin, { recursive: true, force: true });
  });

  async function connect(): Promise<Connected["client"]> {
    const lookup = createConverterLookup(findConverters({ PATH: bin }, { extraDirs: [] }));
    const connected = await connectStdio({ pin: "2026-07-28" }, [], {
      server: new FakeContentServer(),
      providerOverrides: [{ token: CONVERTER_LOOKUP, value: lookup }],
    });
    open.push(connected);
    return connected.client;
  }

  it("carries each converter's path or that it is missing in the text and in structuredContent alike", async () => {
    const client = await connect();
    const result = await client.callTool({ name: "calibre_status", arguments: {} });
    const { converters, warnings } = z
      .object({ converters: z.array(z.unknown()), warnings: z.array(z.string()) })
      .parse(result.structuredContent);
    expect(converters).toEqual([
      { name: "pdftotext", found: true, path: pdftotext },
      { name: "pdftohtml", found: false },
      { name: "ebook-convert", found: false },
    ]);
    const text = textOf(result);
    expect(text).toContain(`- pdftotext: ${pdftotext}\n- pdftohtml: missing\n- ebook-convert: missing`);
    expect(warnings.map((w) => text.includes(`Warning: ${w}`))).toEqual([true, true]);
  });

  it("names converters in its output schema and text converters in its description", async () => {
    const client = await connect();
    const status = (await client.listTools()).tools.find((t) => t.name === "calibre_status");
    expect(Object.keys(status?.outputSchema?.properties ?? {})).toContain("converters");
    expect(status?.description).toMatch(/text converters/);
  });
});

// #178: the Toolsets that are on, in the text and in structuredContent alike
describe("calibre_status, Toolsets", () => {
  it("names the Toolsets that are on in the text and in structuredContent", async () => {
    const result = await callStatus(new FakeContentServer(), { ...fakeSettings, toolsets: ["core", "reading"] });
    expect(textOf(result)).toMatch(/^Toolsets on: core, reading\b/m);
    expect(result.structuredContent).toMatchObject({ toolsets: ["core", "reading"] });
  });

  it("names every Toolset when CALIBRE_MCP_TOOLSETS leaves them all on", async () => {
    const result = await callStatus(new FakeContentServer());
    expect(textOf(result)).toMatch(
      /^Toolsets on: core, reading, reader, browse, annotations, curation, trash, write\b/m,
    );
    expect(result.structuredContent).toMatchObject({
      toolsets: ["core", "reading", "reader", "browse", "annotations", "curation", "trash", "write"],
    });
  });

  it("says the write Toolset lists no tool while the Write gate is off", async () => {
    const result = await callStatus(new FakeContentServer(), { ...fakeSettings, toolsets: ["core", "write"] });
    expect(textOf(result)).toContain("The write Toolset lists no tool while the Write gate is off.");
  });

  it("says nothing of the Write gate in the Toolsets line when write is not on", async () => {
    const result = await callStatus(new FakeContentServer(), { ...fakeSettings, toolsets: ["core"] });
    expect(textOf(result)).not.toContain("The write Toolset");
  });

  it("says nothing of the Write gate in the Toolsets line when write is on and the gate too", async () => {
    const result = await callStatus(new FakeContentServer(), { ...fakeSettings, writeEnabled: true });
    expect(textOf(result)).not.toContain("The write Toolset");
  });

  // Decided by Artem on 2026-12-08: an empty Toolset shows as on, marked as having no tools yet
  it("marks trash as having no tools yet, in the text and in structuredContent", async () => {
    const result = await callStatus(new FakeContentServer());
    expect(textOf(result)).toContain("The trash Toolset has no tools yet.");
    expect(result.structuredContent).toMatchObject({ empty_toolsets: ["trash"] });
  });

  it("marks no Toolset empty when trash is off", async () => {
    const result = await callStatus(new FakeContentServer(), { ...fakeSettings, toolsets: ["core", "reading"] });
    expect(textOf(result)).not.toContain("has no tools yet");
    expect(result.structuredContent).toMatchObject({ empty_toolsets: [] });
  });

  it("reads as one line of sentences when trash and write are on and the Write gate off", async () => {
    const result = await callStatus(new FakeContentServer(), { ...fakeSettings, toolsets: ["core", "trash", "write"] });
    expect(textOf(result).split("\n")).toContain(
      "Toolsets on: core, trash, write (CALIBRE_MCP_TOOLSETS). The trash Toolset has no tools yet. The write Toolset lists no tool while the Write gate is off.",
    );
  });
});

// #36: Claude Code shows the model structuredContent, so what turns writes on is in both channels
describe("calibre_status, the Write gate", () => {
  it.each([
    [
      false,
      "Write tools are not listed: the user can set CALIBRE_MCP_ENABLE_WRITE=1 and restart this server to list them.",
    ],
    [true, null],
  ])("says in structuredContent what turns writes on, writes enabled: %s", async (writeEnabled, note) => {
    const result = await callStatus(new FakeContentServer(), { ...fakeSettings, writeEnabled });

    expect(result.structuredContent).toMatchObject({ writes_off_note: note });
  });
});
