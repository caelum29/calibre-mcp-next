// Tool seam (#499): calibre_manage_saved_searches through the in-memory MCP client over a
// FakeContentServer: the wire names of each action, a removal the human confirms in a form or in-band
// (ADR-0003), every failure with its next call, and every fact in the text too (ADR-0010).
import type { ElicitRequest, ElicitResult } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { unparsedSearch } from "../../src/domain/content-server/content-server-error.js";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeContentServer, type FakeContentServerOptions } from "../fakes/fake-content-server.js";
import { connectStdio, fakeSettings, type Connected, type Mode } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const TOOL = "calibre_manage_saved_searches";
const LIB = "Programming_Books";
const RUST = 'tags:"=Rust"';
const KUBERNETES = 'tags:"=Kubernetes"';
const lost = { code: "write_unconfirmed", retryable: false, url: fakeSettings.serverUrl } as const;

/** Programming Books: Rust (3 Books), Fresh, which names it, and a Virtual library that names it too. */
const shelf = (options: FakeContentServerOptions = {}) =>
  new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIB, name: "Programming Books" })], defaultLibraryId: LIB },
    matches: { [LIB]: { [RUST]: [1, 2, 3], [KUBERNETES]: [7, 8] } },
    savedSearches: { [LIB]: { Fresh: 'search:"=Rust" and date:>30daysago', Rust: RUST } },
    virtualLibraries: { [LIB]: { Systems: 'search:"=Rust" or tags:"=C"' } },
    ...options,
  });

interface Connection {
  mode?: Mode;
  /** The human's answer to each form; undefined = the client declares no elicitation. */
  answer?: ElicitResult;
}

/** A Write-gate-on connection; the forms the human saw are collected in `asked`. */
async function connect(server: FakeContentServer, { mode = { pin: "2026-07-28" }, answer }: Connection = {}) {
  const connected = await connectStdio(mode, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true },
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
  const read = await server.savedSearches(LIB);
  return read.ok ? read.value.map(({ name }) => name) : read;
};

const confirmationOf = (structured: unknown) => z.object({ confirmation: z.string() }).parse(structured).confirmation;

describe("calibre_manage_saved_searches list", () => {
  it("gives each Saved search with its expression and Book count", async () => {
    const { call } = await connect(shelf());
    const result = await call({ action: "list" });
    expect(result.structured).toEqual({
      outcome: "listed",
      library_id: LIB,
      saved_searches: [
        { name: "Fresh", expression: 'search:"=Rust" and date:>30daysago', book_count: 0 },
        { name: "Rust", expression: RUST, book_count: 3 },
      ],
    });
    expect(result.gaps).toEqual([]);
  });

  it("marks the ones it did not count and the ones Calibre cannot run", async () => {
    const many = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`Topic ${i + 1}`, RUST]));
    const savedSearches = { [LIB]: { Broken: 'search:"=Removed"', ...many } };
    const { call } = await connect(shelf({ savedSearches }));
    const result = await call({ action: "list" });
    const { saved_searches: listed } = z
      .object({ saved_searches: z.array(z.looseObject({ name: z.string() })) })
      .parse(result.structured);
    expect([listed[0], listed[20]]).toEqual([
      {
        name: "Broken",
        expression: 'search:"=Removed"',
        book_count: "unknown",
        count_error: "invalid_query",
      },
      { name: "Topic 20", expression: RUST, book_count: "uncounted" },
    ]);
    expect(result.gaps).toEqual([]);
  });

  it("says so when the Library has none", async () => {
    const { call } = await connect(shelf({ savedSearches: {} }));
    const result = await call({ action: "list" });
    expect(result.structured).toEqual({ outcome: "listed", library_id: LIB, saved_searches: [] });
    expect(result.text).toContain("has no Saved searches");
  });
});

describe("calibre_manage_saved_searches save", () => {
  it("creates one without asking anybody", async () => {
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
      restart_calibre: false,
      confirmed_by_reread: false,
    });
    expect(result.gaps).toEqual([]);
    expect(await nameList(server)).toEqual(["Fresh", "Rust", "Kubernetes"]);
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

  it("says plainly that an expression finds no Book, with the Search hints", async () => {
    const { call } = await connect(shelf());
    const result = await call({ action: "save", name: "Kafka", expression: "tagz:kafka" });
    expect(result.structured).toMatchObject({ outcome: "created", book_count: 0, hints: [expect.any(String)] });
    expect(result.text).toContain("finds 0 Books");
    expect(result.gaps).toEqual([]);
  });

  it("tells to restart Calibre after a Library's first Saved search broke its Categories", async () => {
    const { call } = await connect(shelf({ savedSearches: {} }));
    const result = await call({ action: "save", name: "Rust", expression: RUST });
    expect(result.structured).toMatchObject({ outcome: "created", restart_calibre: true });
    expect(result.text).toMatch(/tell the user to restart Calibre/i);
  });

  it("does not speak of a restart when the Categories still answer", async () => {
    const { call } = await connect(shelf({ savedSearches: {}, categoriesBugFixed: true }));
    const result = await call({ action: "save", name: "Rust", expression: RUST });
    expect(result.structured).toMatchObject({ outcome: "created", restart_calibre: false });
    expect(result.text).not.toMatch(/restart/i);
  });

  it("puts an expression over 200 characters inside the fence in both channels", async () => {
    const expression = Array.from({ length: 60 }, (_, id) => `id:${id}`).join(" or ");
    const { call } = await connect(shelf());
    const result = await call({ action: "save", name: "Sixty", expression });
    expect(result.structured).toMatchObject({
      expression: expect.stringMatching(/^\[untrusted [0-9a-f]+\]\nid:0 or /) as unknown,
    });
    expect(result.gaps).toEqual([]);
  });

  it("puts a name over 200 characters inside the fence, and says how to write one", async () => {
    const { call } = await connect(shelf());
    const result = await call({ action: "save", name: "N".repeat(201), expression: RUST });
    expect(result.structured).toMatchObject({
      name: expect.stringMatching(/^\[untrusted [0-9a-f]+\]\nN{201}\n/) as unknown,
    });
    expect(result.text).toContain('search:"=Name", with the name');
    expect(result.gaps).toEqual([]);
  });

  it("says that a write whose answer was lost was found stored", async () => {
    const server = shelf();
    server.failNext("addSavedSearch", lost, { afterApplying: true });
    const { call } = await connect(server);
    const result = await call({ action: "save", name: "Kubernetes", expression: KUBERNETES });
    expect(result.structured).toMatchObject({ outcome: "created", confirmed_by_reread: true });
    expect(result.text).toContain("a read afterwards found it stored");
  });
});

describe("calibre_manage_saved_searches remove", () => {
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
    expect(await nameList(server)).toEqual(["Fresh"]);
  });

  it("removes nothing when the human declines", async () => {
    const server = shelf();
    const { call } = await connect(server, { answer: { action: "decline" } });
    const result = await call({ action: "remove", name: "Rust" });
    expect(result.structured).toEqual({ outcome: "declined", library_id: LIB, name: "Rust" });
    expect(result.text).toContain("declined");
    expect(server.savedSearchChanges).toEqual([]);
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
    expect(server.savedSearchChanges).toEqual([]);

    const applied = await call({ action: "remove", name: "Rust", confirmation });
    expect(applied.structured).toMatchObject({ outcome: "removed", name: "Rust" });
    expect(await nameList(server)).toEqual(["Fresh"]);
  });

  it("says when nothing uses it", async () => {
    const { call } = await connect(shelf());
    const preview = await call({ action: "remove", name: "Fresh" });
    expect(preview.structured).toMatchObject({ referenced_by: { saved_searches: [], virtual_libraries: [] } });
    expect(preview.text).toContain("No other Saved search or Virtual library names it");
  });

  it("says that a removal whose answer was lost was found done", async () => {
    const server = shelf();
    const { call } = await connect(server);
    const confirmation = confirmationOf((await call({ action: "remove", name: "Rust" })).structured);
    server.failNext("removeSavedSearch", lost, { afterApplying: true });
    const result = await call({ action: "remove", name: "Rust", confirmation });
    expect(result.structured).toMatchObject({ outcome: "removed", confirmed_by_reread: true });
    expect(result.text).toContain("a read afterwards no longer found it");
  });
});

describe("calibre_manage_saved_searches failures", () => {
  it.each<[string, JsonObject, RegExp]>([
    ["an unknown action", { action: "rename", name: "Rust" }, /^\[invalid_input\] .*"rename".*list, save or remove/],
    ["no name", { action: "save", expression: RUST }, /^\[invalid_input\] .*name/],
    ["no expression", { action: "save", name: "New" }, /^\[invalid_input\] .*expression/],
    [
      "a new_name",
      { action: "save", name: "Rust", expression: RUST, new_name: "Rust 2" },
      /^\[invalid_input\] .*new_name.*Calibre cannot rename a Saved search/,
    ],
    ['a name with "', { action: "save", name: 'The "good"', expression: RUST }, /^\[invalid_input\] .*holds a "/],
    [
      "an expression that names itself",
      { action: "save", name: "Rust", expression: 'search:"=Rust" and rating:5' },
      /^\[invalid_input\] .*names the Saved search "Rust" itself/,
    ],
    [
      "a name the Library lacks",
      { action: "remove", name: "Rustt" },
      /^\[invalid_input\] .*no Saved search "Rustt".*"Fresh", "Rust"/,
    ],
    [
      "an unknown name in the expression",
      { action: "save", name: "New", expression: 'search:"=Rustt"' },
      /^\[invalid_query\] .*Its Saved searches: "Fresh", "Rust"/,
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
    expect(server.savedSearchChanges).toEqual([]);
  });

  it("refuses a confirmation once the Saved search was replaced, and says so", async () => {
    const server = shelf();
    const { call } = await connect(server);
    const confirmation = confirmationOf((await call({ action: "remove", name: "Rust" })).structured);
    await call({ action: "save", name: "Rust", expression: KUBERNETES });
    const result = await call({ action: "remove", name: "Rust", confirmation });
    expect(result.text).toMatch(/^\[confirmation_invalid\] "Rust" was given another expression since the Preview\./);
    expect(await nameList(server)).toContain("Rust");
  });

  it.each<[string, JsonObject]>([
    ["save", { name: "Kubernetes", expression: KUBERNETES }],
    ["remove", { name: "Rust" }],
  ])("answers a %s Calibre did not confirm with write_unconfirmed and the read to make", async (action, args) => {
    const server = shelf();
    const { call } = await connect(server);
    const preview = action === "remove" ? await call({ action, ...args }) : undefined;
    server.failNext(action === "save" ? "addSavedSearch" : "removeSavedSearch", lost);
    const result = await call({
      action,
      ...args,
      ...(preview && { confirmation: confirmationOf(preview.structured) }),
    });
    expect(result.text).toMatch(/^\[write_unconfirmed\] .*calibre_manage_saved_searches with action list/);
  });

  it("names the Calibre version that has Saved searches over the Content Server", async () => {
    const server = shelf();
    server.failDefinitionsOf("savedSearches", {
      code: "calibre_too_old",
      retryable: false,
      url: fakeSettings.serverUrl,
      needed: "9.18",
    });
    const { call } = await connect(server);
    expect((await call({ action: "list" })).text).toMatch(/^\[calibre_too_old\] .*9\.18/);
  });
});

interface LoggedCall {
  server?: FakeContentServer;
  answer?: ElicitResult;
}

describe("calibre_manage_saved_searches in the Server log", () => {
  const PREFIX = "[calibre-mcp] ";
  const toolCallLine = z.object({
    msg: z.literal("tool call"),
    meta: z.object({ libraryId: z.string().optional(), error: z.string().optional() }),
  });

  /** What each tool call line of one call says; with `answer`, the human gives it to the form. */
  async function loggedOf(args: JsonObject, { server = shelf(), answer }: LoggedCall = {}) {
    const lines: string[] = [];
    const connected = await connectStdio({ pin: "2026-07-28" }, [], {
      server,
      settings: { ...fakeSettings, writeEnabled: true },
      logWriter: (line) => void lines.push(line),
      ...(answer && { clientCapabilities: { elicitation: { form: {} } } }),
    });
    open.push(connected);
    if (answer) connected.client.setRequestHandler("elicitation/create", () => answer);
    await connected.client.callTool({ name: TOOL, arguments: args });
    return lines.flatMap((line) => {
      const parsed = toolCallLine.safeParse(JSON.parse(line.slice(PREFIX.length)));
      return parsed.success ? [parsed.data.meta] : [];
    });
  }

  it.each<[string, JsonObject, RegExp]>([
    [
      "an unknown name",
      { action: "remove", name: "Cobol" },
      /^\[invalid_input\] .*no Saved search "Cobol".*"Fresh", "Rust"/,
    ],
    [
      "an expression that names an unknown one",
      { action: "save", name: "New", expression: 'search:"=Cobol"' },
      /^\[invalid_query\] .*Its Saved searches: "Fresh", "Rust"/,
    ],
  ])("holds the error the model got, the Library's names too, after %s", async (_, args, error) => {
    expect(await loggedOf(args)).toEqual([{ libraryId: LIB, error: expect.stringMatching(error) as unknown }]);
  });

  it("holds the error the model got when it lists no name", async () => {
    const [line] = await loggedOf({ action: "save", name: "New" });
    expect(line?.error).toMatch(/^\[invalid_input\] expression is missing/);
  });

  it("holds the error the model got for an expression Calibre cannot parse", async () => {
    const server = shelf();
    server.failSearchWith(unparsedSearch(fakeSettings.serverUrl, "tag:(", { status: 500, unknownName: undefined }));
    const [line] = await loggedOf({ action: "save", name: "New", expression: "tag:(" }, { server });
    expect(line?.error).toMatch(/^\[invalid_query\] Calibre could not parse/);
  });

  it("names the Library of the call that asks the human and of the one with their answer", async () => {
    const logged = await loggedOf({ action: "remove", name: "Rust" }, { answer: { action: "decline" } });
    expect(logged).toEqual([{ libraryId: LIB }, { libraryId: LIB }]);
  });
});

describe("calibre_manage_saved_searches in tools/list", () => {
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

  it("says why it has no rename, and that the name goes in an expression", async () => {
    const { client } = await connect(shelf());
    const { tools } = await client.listTools();
    const description = tools.find((t) => t.name === TOOL)?.description ?? "";
    expect(description).toMatch(/no rename/i);
    expect(description).toContain('search:"=Name"');
  });
});
