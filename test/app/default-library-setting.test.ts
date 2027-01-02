// Use-case seam (#701): CALIBRE_MCP_LIBRARY names the Default Library. The LibraryResolver over
// FakeContentServer chooses with it, and the status report and the Library listing mark it.
import { describe, expect, it } from "vitest";
import { findBooks } from "../../src/app/find-books.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { listLibraries } from "../../src/app/list-libraries.js";
import type { Settings } from "../../src/app/ports/runtime.js";
import { getStatus } from "../../src/app/status.js";
import type { LibraryRequest } from "../../src/domain/library/library-choice.js";
import { describeLibraryNotFound } from "../../src/domain/library/library-choice.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeConverterLookup } from "../fakes/fake-converter-lookup.js";
import { FakeServerLog } from "../fakes/fake-server-log.js";
import { fakeRuntime } from "../helpers.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const work = aLibrary({ id: "Work_Books", name: "Work Books" });
const served = ["My_Books", "Work_Books"];

/** My_Books is the first Library the Content Server lists in every case. */
function server(libraries = [myBooks, work], defaultLibraryId = myBooks.id): FakeContentServer {
  return new FakeContentServer({ info: { libraries, defaultLibraryId } });
}

const resolve = (setting: string | undefined, request: LibraryRequest, over = server()) =>
  createLibraryResolver({ server: over, settings: setting === undefined ? {} : { library: setting } }).resolve(request);

const read = { purpose: "read" } as const;
const write = { purpose: "write" } as const;
const chosen = (value: string) => ({ ok: true, value });
const unknownSetting = (known: string[]) => ({
  ok: false,
  error: { code: "library_not_found", reason: "unknown_setting", libraryId: null, setting: "Wrok", known },
});
const writeNeedsLibrary = {
  ok: false,
  error: { code: "library_not_found", reason: "write_needs_library", libraryId: null, known: served },
};

describe("the Default Library a user set", () => {
  it.each([
    ["unset", undefined, chosen("My_Books")],
    ["by Library ID", "Work_Books", chosen("Work_Books")],
    ["by display name", "Work Books", chosen("Work_Books")],
    ["unknown", "Wrok", unknownSetting(served)],
  ])(
    "with several Libraries and the setting %s: the read, and the write it never decides",
    async (_, setting, read_) => {
      expect(await resolve(setting, read)).toEqual(read_);
      expect(await resolve(setting, write)).toEqual(writeNeedsLibrary);
    },
  );

  it.each([
    ["unset", undefined, chosen("My_Books")],
    ["by Library ID", "My_Books", chosen("My_Books")],
    ["by display name", "My Books", chosen("My_Books")],
    ["unknown", "Wrok", unknownSetting(["My_Books"])],
  ])("with one Library and the setting %s: the read, and a write that goes ahead", async (_, setting, read_) => {
    expect(await resolve(setting, read, server([myBooks]))).toEqual(read_);
    expect(await resolve(setting, write, server([myBooks]))).toEqual(chosen("My_Books"));
  });

  it.each(["Work_Books", "Work Books", "Wrok"])(
    "loses to a Library the call names or is bound to, for the setting %s",
    async (setting) => {
      for (const purpose of ["read", "write"] as const) {
        expect(await resolve(setting, { purpose, requested: "My Books" })).toEqual(chosen("My_Books"));
        expect(await resolve(setting, { purpose, boundLibraryId: "My_Books" })).toEqual(chosen("My_Books"));
      }
    },
  );

  it("loses to a named or bound Library when it is unset and when one Library is served", async () => {
    for (const purpose of ["read", "write"] as const) {
      expect(await resolve(undefined, { purpose, requested: "Work Books" })).toEqual(chosen("Work_Books"));
      expect(await resolve(undefined, { purpose, boundLibraryId: "Work_Books" })).toEqual(chosen("Work_Books"));
      expect(await resolve("Wrok", { purpose, requested: "My Books" }, server([myBooks]))).toEqual(chosen("My_Books"));
      expect(await resolve("Wrok", { purpose, boundLibraryId: "My_Books" }, server([myBooks]))).toEqual(
        chosen("My_Books"),
      );
    }
  });

  it("is read even when the Content Server's own default is not a Library it serves", async () => {
    expect(await resolve("Work_Books", read, server([myBooks, work], ""))).toEqual(chosen("Work_Books"));
  });

  it("names itself, its value and the Library IDs served when no Library answers to it", () => {
    expect(
      describeLibraryNotFound({
        code: "library_not_found",
        reason: "unknown_setting",
        libraryId: null,
        setting: "Wrok",
        known: served,
      }),
    ).toBe(
      'The setting CALIBRE_MCP_LIBRARY is "Wrok", and the Content Server serves no such Library: the user can fix or remove it and restart this server. Pass library_id as one of these Library IDs: My_Books, Work_Books (calibre_list_libraries lists them with their names).',
    );
  });

  it("does not move the Cursor of a first page read by default when it changes", async () => {
    const books = [aBook({ title: "One" }), aBook({ title: "Two" })];
    const shelf = new FakeContentServer({
      info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
      books: { [work.id]: books },
    });
    const over = (library: string) => ({
      server: shelf,
      libraries: createLibraryResolver({ server: shelf, settings: { library } }),
    });
    const first = await findBooks(over("Work_Books"), { limit: 1 });
    if (!first.ok) throw new Error(JSON.stringify(first.error));
    expect(first.value.libraryId).toBe("Work_Books");
    for (const setting of ["My_Books", "Wrok"]) {
      const second = await findBooks(over(setting), { limit: 1, cursor: first.value.nextCursor ?? "" });
      expect(second).toMatchObject({ ok: true, value: { libraryId: "Work_Books", offset: 1 } });
    }
  });
});

function settings(library: string): Settings {
  return {
    serverUrl: "http://localhost:8080",
    writeEnabled: false,
    requestTimeoutMs: 1000,
    maxRetries: 0,
    retryBaseDelayMs: 1,
    totalDeadlineMs: 5000,
    addRoots: [],
    library,
  };
}

const status = (library: string) =>
  getStatus(
    {
      server: server(),
      settings: settings(library),
      runtime: fakeRuntime,
      log: new FakeServerLog(),
      converters: new FakeConverterLookup(),
    },
    { era: "modern", clientCapabilities: "unknown" },
  );

const marked = (libraries: { isDefault: boolean }[]) => libraries.map((library) => library.isDefault);

describe("the status report and the Library listing with the setting", () => {
  it.each(["Work_Books", "Work Books"])("mark the Library %s names as the default", async (setting) => {
    const report = await status(setting);
    expect(report.libraries === "unknown" ? [] : marked(report.libraries)).toEqual([false, true]);
    expect(report.warnings).toEqual([]);
    const listed = await listLibraries({ server: server(), settings: { library: setting } });
    expect(listed.ok && marked(listed.value.libraries)).toEqual([false, true]);
  });

  it("mark none for a setting that names no served Library, and calibre_status warns", async () => {
    const report = await status("Wrok");
    expect(report.libraries === "unknown" ? [] : marked(report.libraries)).toEqual([false, false]);
    expect(report.warnings).toEqual([
      'The setting CALIBRE_MCP_LIBRARY is "Wrok", and the Content Server serves no such Library, so a read that names no Library is refused. Library IDs served: My_Books, Work_Books. Fix or remove it and restart this server.',
    ]);
    const listed = await listLibraries({ server: server(), settings: { library: "Wrok" } });
    expect(listed.ok && marked(listed.value.libraries)).toEqual([false, false]);
  });

  it("still warn of the Content Server's unlisted default, whatever the setting says", async () => {
    const listed = await listLibraries({
      server: server([myBooks, work], "Old_Library"),
      settings: { library: "Work_Books" },
    });
    expect(listed.ok && listed.value.unlistedDefault).toBe("Old_Library");
  });
});

/** The settings with CALIBRE_MCP_LIBRARY unset. */
function unsetSettings(): Settings {
  const { library: _, ...rest } = settings("");
  return rest;
}

/** A Content Server whose own default names no Library it lists. */
const unlisted = () => server([myBooks, work], "Old_Library");

describe("a Content Server default that is not one it lists", () => {
  it("is warned about with a setting that names no served Library too", async () => {
    const listed = await listLibraries({ server: unlisted(), settings: { library: "Wrok" } });
    expect(listed.ok && listed.value.unlistedDefault).toBe("Old_Library");
  });

  it("brings no warning about the setting when the setting is unset", async () => {
    const report = await getStatus(
      {
        server: unlisted(),
        settings: unsetSettings(),
        runtime: fakeRuntime,
        log: new FakeServerLog(),
        converters: new FakeConverterLookup(),
      },
      { era: "modern", clientCapabilities: "unknown" },
    );
    expect(report.warnings).toEqual([]);
  });
});
