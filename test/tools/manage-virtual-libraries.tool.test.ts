// Tool seam (#500): calibre_manage_virtual_libraries through the in-memory MCP client over a
// FakeContentServer: the wire names of each action, a removal the human confirms in a form or in-band
// (ADR-0003), every failure with its next call, and every fact in the text too (ADR-0010).
import type { ElicitRequest, ElicitResult } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeContentServer, type FakeContentServerOptions } from "../fakes/fake-content-server.js";
import { connectStdio, fakeSettings, type Connected, type Mode } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const TOOL = "calibre_manage_virtual_libraries";
const LIB = "Programming_Books";
const RUST = 'tags:"=Rust"';
const KUBERNETES = 'tags:"=Kubernetes"';
const lost = { code: "write_unconfirmed", retryable: false, url: fakeSettings.serverUrl } as const;

/** Programming Books: the Virtual library Rust (3 Books), Systems and the Saved search Fresh, which name it. */
const shelf = (options: FakeContentServerOptions = {}) =>
  new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIB, name: "Programming Books" })], defaultLibraryId: LIB },
    matches: { [LIB]: { [RUST]: [1, 2, 3], [KUBERNETES]: [7, 8] } },
    savedSearches: { [LIB]: { Fresh: 'vl:"Rust" and date:>30daysago' } },
    virtualLibraries: { [LIB]: { Rust: RUST, Systems: 'vl:"Rust" or tags:"=C"' } },
    ...options,
  });

interface Connection {
  mode?: Mode;
  /** The human's answer to each form; undefined = the client declares no elicitation. */
  answer?: ElicitResult;
  logWriter?: (line: string) => void;
}

/** A Write-gate-on connection; the forms the human saw are collected in `asked`. */
async function connect(
  server: FakeContentServer,
  { mode = { pin: "2026-07-28" }, answer, logWriter }: Connection = {},
) {
  const connected = await connectStdio(mode, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true },
    ...(logWriter && { logWriter }),
    ...(answer && { clientCapabilities: { elicitation: { form: {} } } }),
  });
  open.push(connected);
  const asked: ElicitRequest["params"][] = [];
  if (answer) {
    connected.client.setRequestHandler("elicitation/create", (request) => {
      asked.push(request.params);
      return answer;
    });
  }
  const call = async (args: JsonObject) => {
    const result = await connected.client.callTool({ name: TOOL, arguments: args });
    const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
    const structured = result.structuredContent ?? {};
    return { text, structured, isError: result.isError === true, gaps: parityGaps(structured, text) };
  };
  return { client: connected.client, asked, call };
}

const nameList = async (server: FakeContentServer) => {
  const read = await server.virtualLibraries(LIB);
  return read.ok ? read.value.map(({ name }) => name) : read;
};

const confirmationOf = (structured: unknown) => z.object({ confirmation: z.string() }).parse(structured).confirmation;

describe("calibre_manage_virtual_libraries", () => {
  it("lists each Virtual library with its expression and Calibre's Book count", async () => {
    const server = shelf({ virtualLibraries: { [LIB]: { Rust: RUST, Broken: 'vl:"Removed"' } } });
    const { call } = await connect(server);
    const result = await call({ action: "list" });
    expect(result.structured).toEqual({
      outcome: "listed",
      library_id: LIB,
      virtual_libraries: [
        { name: "Rust", expression: RUST, book_count: 3 },
        { name: "Broken", expression: 'vl:"Removed"', book_count: "unknown" },
      ],
    });
    expect(result.gaps).toEqual([]);
  });

  it("says so when the Library has none", async () => {
    const { call } = await connect(shelf({ virtualLibraries: {} }));
    const result = await call({ action: "list" });
    expect(result.structured).toEqual({ outcome: "listed", library_id: LIB, virtual_libraries: [] });
    expect(result.text).toContain("has no Virtual libraries");
  });

  it("creates one without asking anybody, and says how to use it", async () => {
    const server = shelf();
    const { call, asked } = await connect(server, { answer: { action: "decline" } });
    const result = await call({ action: "save", name: "Kubernetes", expression: KUBERNETES });
    expect(asked).toEqual([]);
    expect(result.structured).toEqual({
      outcome: "created",
      library_id: LIB,
      name: "Kubernetes",
      expression: KUBERNETES,
      book_count: 2,
      confirmed_by_reread: false,
    });
    expect(result.text).toContain('vl:"Kubernetes"');
    expect(result.gaps).toEqual([]);
  });

  it("gives the old expression of one it replaces", async () => {
    const { call } = await connect(shelf());
    const result = await call({ action: "save", name: "Rust", expression: KUBERNETES });
    expect(result.structured).toEqual({
      outcome: "replaced",
      library_id: LIB,
      name: "Rust",
      expression: KUBERNETES,
      previous_expression: RUST,
      book_count: 2,
      confirmed_by_reread: false,
    });
    expect(result.text).toContain(`replaced, was: ${RUST}`);
    expect(result.gaps).toEqual([]);
  });

  it("renames by new_name without asking, and names what still uses the old name", async () => {
    const server = shelf();
    const { call, asked } = await connect(server, { answer: { action: "decline" } });
    const result = await call({ action: "rename", name: "Rust", new_name: "Rust lang" });
    expect(asked).toEqual([]);
    expect(result.structured).toEqual({
      outcome: "renamed",
      library_id: LIB,
      name: "Rust",
      new_name: "Rust lang",
      expression: RUST,
      referenced_by: { saved_searches: ["Fresh"], virtual_libraries: ["Systems"] },
      confirmed_by_reread: false,
    });
    expect(result.text).toContain('vl:"Rust"');
    expect(result.gaps).toEqual([]);
    expect(await nameList(server)).toEqual(["Systems", "Rust lang"]);
  });

  it("asks the human with a form that names what uses it, and removes it on their yes", async () => {
    const server = shelf();
    const { call, asked } = await connect(server, { answer: { action: "accept", content: { confirm: true } } });
    const result = await call({ action: "remove", name: "Rust" });
    expect(asked).toHaveLength(1);
    for (const shown of ['"Rust"', RUST, '"Fresh"', '"Systems"']) expect(asked[0]?.message).toContain(shown);
    expect(result.structured).toEqual({
      outcome: "removed",
      library_id: LIB,
      name: "Rust",
      expression: RUST,
      confirmed_by_reread: false,
    });
    expect(result.gaps).toEqual([]);
    expect(await nameList(server)).toEqual(["Systems"]);
  });

  it("removes nothing when the human declines", async () => {
    const server = shelf();
    const { call } = await connect(server, { answer: { action: "decline" } });
    const result = await call({ action: "remove", name: "Rust" });
    expect(result.structured).toEqual({ outcome: "declined", library_id: LIB, name: "Rust" });
    expect(result.text).toContain("declined");
    expect(server.virtualLibraryChanges).toEqual([]);
  });

  it.each<[string, Mode]>([
    ["a client without elicitation", { pin: "2026-07-28" }],
    ["a legacy connection, whose capabilities are unknown", "legacy"],
  ])("gives %s the Preview with a confirmation, then removes on the call that passes it", async (_, mode) => {
    const server = shelf();
    const { call } = await connect(server, { mode });
    const preview = await call({ action: "remove", name: "Rust" });
    expect(preview.structured).toEqual({
      outcome: "preview",
      library_id: LIB,
      name: "Rust",
      expression: RUST,
      referenced_by: { saved_searches: ["Fresh"], virtual_libraries: ["Systems"] },
      confirmation: expect.any(String) as unknown,
      expires_at: "2026-11-30T12:10:00.000Z",
    });
    const confirmation = confirmationOf(preview.structured);
    expect(preview.text).toContain(`confirmation "${confirmation}"`);
    expect(preview.text).toContain("nothing removed yet");
    expect(preview.gaps).toEqual([]);
    expect(server.virtualLibraryChanges).toEqual([]);

    const applied = await call({ action: "remove", name: "Rust", confirmation });
    expect(applied.structured).toMatchObject({ outcome: "removed", name: "Rust" });
    expect(await nameList(server)).toEqual(["Systems"]);
  });

  it("puts a name and an expression over 200 characters inside the fence", async () => {
    const expression = Array.from({ length: 60 }, (_, id) => `id:${id}`).join(" or ");
    const { call } = await connect(shelf());
    const result = await call({ action: "save", name: "N".repeat(201), expression });
    expect(result.structured).toMatchObject({
      name: expect.stringMatching(/^\[untrusted [0-9a-f]+\]\nN{201}\n/) as unknown,
      expression: expect.stringMatching(/^\[untrusted [0-9a-f]+\]\nid:0 or /) as unknown,
    });
    expect(result.gaps).toEqual([]);
  });

  it("says that a write whose answer was lost was found done", async () => {
    const server = shelf();
    server.failNext("renameVirtualLibrary", lost, { afterApplying: true });
    const { call } = await connect(server);
    const result = await call({ action: "rename", name: "Rust", new_name: "Go" });
    expect(result.structured).toMatchObject({ outcome: "renamed", confirmed_by_reread: true });
    expect(result.text).toContain("a read afterwards found it renamed");
  });
});

describe("calibre_manage_virtual_libraries failures", () => {
  const UNKNOWN = /^\[invalid_input\] .*no Virtual library "Rustt".*"Rust", "Systems"/;

  it.each<[string, JsonObject, RegExp]>([
    ["an unknown action", { action: "delete", name: "Rust" }, /^\[invalid_input\] .*"delete".*list, save, rename or/],
    ["no name", { action: "remove" }, /^\[invalid_input\] name is missing/],
    ["no expression", { action: "save", name: "New" }, /^\[invalid_input\] expression is missing/],
    ["no new_name", { action: "rename", name: "Rust" }, /^\[invalid_input\] new_name is missing/],
    [
      "a new_name outside rename",
      { action: "save", name: "Rust", expression: RUST, new_name: "Go" },
      /^\[invalid_input\] new_name is taken only by action rename/,
    ],
    ["a name with a leading *", { action: "save", name: "*now", expression: RUST }, /^\[invalid_input\] .*with \*/],
    ['a name with "', { action: "save", name: 'The "good"', expression: RUST }, /^\[invalid_input\] .*holds a "/],
    [
      "an expression that names itself",
      { action: "save", name: "Rust", expression: 'vl:"Rust" and rating:5' },
      /^\[invalid_input\] .*names the Virtual library "Rust" itself/,
    ],
    ["a removal of a name the Library lacks", { action: "remove", name: "Rustt" }, UNKNOWN],
    ["a rename of a name the Library lacks", { action: "rename", name: "Rustt", new_name: "Go" }, UNKNOWN],
    [
      "a taken new_name",
      { action: "rename", name: "Rust", new_name: "Systems" },
      /^\[invalid_input\] .*already has a Virtual library "Systems".*"Rust", "Systems"/,
    ],
    [
      "an unknown name in the expression",
      { action: "save", name: "New", expression: 'vl:"Rustt"' },
      /^\[invalid_query\] .*Its Virtual libraries: "Rust", "Systems"/,
    ],
    [
      "a forged confirmation",
      { action: "remove", name: "Rust", confirmation: "eyJ2IjoxfQ.forged" },
      /^\[confirmation_invalid\] .*not one this server issued/,
    ],
    ["an unknown Library", { action: "list", library_id: "Nope" }, /^\[library_not_found\] .*Programming_Books/],
  ])("answers %s with its code and what to do", async (_, args, message) => {
    const server = shelf();
    const { call } = await connect(server);
    const result = await call(args);
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(message);
    expect(server.virtualLibraryChanges).toEqual([]);
  });

  it("refuses a confirmation once the Virtual library was replaced, and says so", async () => {
    const server = shelf();
    const { call } = await connect(server);
    const confirmation = confirmationOf((await call({ action: "remove", name: "Rust" })).structured);
    await call({ action: "save", name: "Rust", expression: KUBERNETES });
    const result = await call({ action: "remove", name: "Rust", confirmation });
    expect(result.text).toMatch(/^\[confirmation_invalid\] "Rust" was given another expression since the Preview\./);
    expect(await nameList(server)).toContain("Rust");
  });

  it.each<[string, JsonObject, "addVirtualLibrary" | "renameVirtualLibrary" | "removeVirtualLibrary"]>([
    ["save", { name: "Kubernetes", expression: KUBERNETES }, "addVirtualLibrary"],
    ["rename", { name: "Rust", new_name: "Go" }, "renameVirtualLibrary"],
    ["remove", { name: "Rust" }, "removeVirtualLibrary"],
  ])(
    "answers a %s Calibre did not confirm with write_unconfirmed and the read to make",
    async (action, args, method) => {
      const server = shelf();
      const { call } = await connect(server);
      const preview = action === "remove" ? await call({ action, ...args }) : undefined;
      server.failNext(method, lost);
      const result = await call({
        action,
        ...args,
        ...(preview && { confirmation: confirmationOf(preview.structured) }),
      });
      expect(result.text).toMatch(/^\[write_unconfirmed\] .*calibre_manage_virtual_libraries with action list/);
    },
  );

  it("names the Calibre version that has Virtual libraries over the Content Server", async () => {
    const server = shelf();
    server.failCountsWith({ code: "calibre_too_old", retryable: false, url: fakeSettings.serverUrl, needed: "9.18" });
    const { call } = await connect(server);
    expect((await call({ action: "list" })).text).toMatch(/^\[calibre_too_old\] .*9\.18/);
  });

  it("is write_access_denied where Calibre refuses writes", async () => {
    const { call } = await connect(shelf({ writeAccess: { access: "refused", reason: "Anonymous users" } }));
    expect((await call({ action: "list" })).text).toMatch(/^\[write_access_denied\]/);
  });

  it("writes the error the model got to the Server log, the Library's names too", async () => {
    const lines: string[] = [];
    const { call } = await connect(shelf(), { logWriter: (line) => void lines.push(line) });
    const { text } = await call({ action: "remove", name: "Cobol" });
    const line = lines.find((one) => one.includes('"msg":"tool call"')) ?? "";
    const logged = z.object({ meta: z.object({ error: z.string() }) }).parse(JSON.parse(line.slice(line.indexOf("{"))));
    expect(text).toContain('"Rust", "Systems"');
    expect(logged.meta.error).toBe(text);
  });
});

describe("calibre_manage_virtual_libraries in tools/list", () => {
  it("is listed with the Write gate on, destructive, and absent with it off", async () => {
    const { client } = await connect(shelf());
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === TOOL)?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
    const off = await connectStdio({ pin: "2026-07-28" }, [], { server: shelf() });
    open.push(off);
    expect((await off.client.listTools()).tools.map((t) => t.name)).not.toContain(TOOL);
  });

  it("names its actions, and says how an expression uses one", async () => {
    const { client } = await connect(shelf());
    const { tools } = await client.listTools();
    const description = tools.find((t) => t.name === TOOL)?.description ?? "";
    expect(description).toContain("List, save, rename or remove");
    expect(description).toContain('vl:"Name"');
  });
});

describe("calibre_manage_virtual_libraries facts beside the result", () => {
  it("gives the Search hints of a saved expression that finds no Book", async () => {
    const { call } = await connect(shelf());
    const result = await call({ action: "save", name: "Kafka", expression: "tagz:kafka" });
    expect(result.structured).toMatchObject({
      book_count: 0,
      hints: [expect.stringContaining("`tagz:` is not a Field")],
    });
    expect(result.gaps).toEqual([]);
  });

  it("names the Library in the Server log of the call that asks the human", async () => {
    const lines: string[] = [];
    const { call } = await connect(shelf(), {
      answer: { action: "decline" },
      logWriter: (line) => void lines.push(line),
    });
    await call({ action: "remove", name: "Rust" });
    const toolCalls = lines.filter((one) => one.includes('"msg":"tool call"'));
    expect(toolCalls).toEqual([expect.stringContaining(LIB), expect.stringContaining(LIB)]);
  });
});
