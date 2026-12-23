// Use-case seam (#500, ADR-0044): list, save, rename and remove a Library's Virtual libraries over
// FakeContentServer, a fake Signer and a fixed clock. `save` runs the expression before it writes;
// `rename` asks nobody; `remove` makes a Preview and its Confirmation first (ADR-0003).
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { manageSavedSearches } from "../../src/app/manage-saved-searches.js";
import { manageVirtualLibraries, type ManageVirtualLibrariesRequest } from "../../src/app/manage-virtual-libraries.js";
import { unparsedSearch } from "../../src/domain/content-server/content-server-error.js";
import { err } from "../../src/domain/kernel/result.js";
import type { NamedSearches } from "../../src/domain/library/named-searches.js";
import { CONFIRMATION_TTL_MS } from "../../src/domain/write/confirmation.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeContentServer, type FakeContentServerOptions } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";

const NOW = Date.parse("2026-12-23T18:00:00Z");
const LIB = "Programming_Books";
const url = "http://localhost:8080";
const RUST = 'tags:"=Rust"';
const KUBERNETES = 'tags:"=Kubernetes"';
const FRESH = 'vl:"Rust" and date:>30daysago';
const SYSTEMS = 'vl:"Rust" or tags:"=C"';
const lost = { code: "write_unconfirmed", retryable: false, url } as const;

const programming = aLibrary({ id: LIB, name: "Programming Books" });
const work = aLibrary({ id: "Work", name: "Work" });

/** Programming Books: the Virtual library Rust (3 Books), Systems and the Saved search Fresh, which name it. */
const shelf = (options: FakeContentServerOptions = {}) =>
  new FakeContentServer({
    info: { libraries: [programming], defaultLibraryId: LIB },
    matches: { [LIB]: { [RUST]: [1, 2, 3], [KUBERNETES]: [7, 8] } },
    savedSearches: { [LIB]: { Fresh: FRESH } },
    virtualLibraries: { [LIB]: { Rust: RUST, Systems: SYSTEMS } },
    ...options,
  });

const ports = (server: FakeContentServer) => ({
  server,
  writes: server,
  libraries: createLibraryResolver({ server }),
  signer: new FakeSigner(),
  clock: { now: () => NOW },
});

const run = (server: FakeContentServer, request: ManageVirtualLibrariesRequest) =>
  manageVirtualLibraries(ports(server), request);

const stored = async (server: FakeContentServer) => {
  const read = await server.virtualLibraries(LIB);
  return read.ok ? Object.fromEntries(read.value.map((d) => [d.name, d.expression])) : read;
};

/** The Confirmation of a removal's Preview. */
async function previewed(server: FakeContentServer, name: string): Promise<string> {
  const report = await run(server, { action: "remove", name });
  if (!report.ok || report.value.outcome !== "preview") throw new Error(`no Preview: ${JSON.stringify(report)}`);
  return report.value.confirmation;
}

const confirmed = (server: FakeContentServer, name: string, token: string) =>
  run(server, { action: "remove", name, confirmation: { token, accepted: true } });

describe("manageVirtualLibraries list", () => {
  it("gives every Virtual library with its expression and Calibre's Book count", async () => {
    const server = shelf({ virtualLibraries: { [LIB]: { Rust: RUST, Broken: 'vl:"Removed"' } } });
    expect(await run(server, { action: "list" })).toEqual({
      ok: true,
      value: {
        outcome: "listed",
        libraryId: LIB,
        virtualLibraries: [
          { name: "Rust", expression: RUST, bookCount: 3 },
          { name: "Broken", expression: 'vl:"Removed"', bookCount: "unknown" },
        ],
      },
    });
    expect(server.searches).toEqual([]);
  });

  it("is write_access_denied where Calibre refuses writes, naming the Library", async () => {
    const server = shelf({ writeAccess: { access: "refused", reason: "Anonymous users" } });
    expect(await run(server, { action: "list" })).toMatchObject({
      ok: false,
      error: { code: "write_access_denied", libraryId: LIB },
    });
  });

  it("is calibre_too_old where Calibre has no such command", async () => {
    const server = shelf();
    server.failCountsWith({ code: "calibre_too_old", retryable: false, url, needed: "9.18" });
    expect(await run(server, { action: "list" })).toMatchObject({ ok: false, error: { code: "calibre_too_old" } });
  });
});

describe("manageVirtualLibraries save", () => {
  it("creates a Virtual library and reports how many Books its expression finds", async () => {
    const server = shelf();
    const result = await run(server, { action: "save", name: " Kubernetes ", expression: KUBERNETES });
    expect(result).toEqual({
      ok: true,
      value: {
        outcome: "created",
        libraryId: LIB,
        name: "Kubernetes",
        expression: KUBERNETES,
        bookCount: 2,
        confirmedByReRead: false,
      },
    });
    expect(await stored(server)).toEqual({ Rust: RUST, Systems: SYSTEMS, Kubernetes: KUBERNETES });
  });

  it("replaces the expression of a name the Library has, passing Calibre's replace itself", async () => {
    const server = shelf();
    const result = await run(server, { action: "save", name: "Rust", expression: KUBERNETES });
    expect(result).toEqual({
      ok: true,
      value: {
        outcome: "replaced",
        libraryId: LIB,
        name: "Rust",
        expression: KUBERNETES,
        previousExpression: RUST,
        bookCount: 2,
        confirmedByReRead: false,
      },
    });
    expect(server.virtualLibraryChanges).toMatchObject([{ action: "add", name: "Rust", replace: true }]);
  });

  // `vl:` matches the name's case (#497), so these are two Virtual libraries
  it("takes a name that differs only in case as another one", async () => {
    const server = shelf();
    const result = await run(server, { action: "save", name: "rust", expression: KUBERNETES });
    expect(result).toMatchObject({ ok: true, value: { outcome: "created", name: "rust" } });
    expect(await stored(server)).toEqual({ Rust: RUST, Systems: SYSTEMS, rust: KUBERNETES });
  });

  it("saves an expression that finds no Book, with the Search hints that may explain it", async () => {
    const result = await run(shelf(), { action: "save", name: "Kafka", expression: "tagz:kafka" });
    expect(result).toMatchObject({
      ok: true,
      value: { outcome: "created", bookCount: 0, hints: [expect.stringContaining("`tagz:` is not a Field")] },
    });
  });

  it("stores nothing Calibre cannot run", async () => {
    const server = shelf();
    server.failSearchWith(unparsedSearch(url, "tag:(", { status: 500, unknownName: undefined }));
    expect(await run(server, { action: "save", name: "New", expression: "tag:(" })).toMatchObject({
      ok: false,
      error: { code: "invalid_query", libraryId: LIB },
    });
    expect(server.virtualLibraryChanges).toEqual([]);
  });

  it.each([
    ["through another Virtual library", 'vl:"Systems"'],
    ["through a Saved search", 'search:"=Fresh"'],
  ])("refuses one that leads back to itself %s", async (_, expression) => {
    const server = shelf();
    expect(await run(server, { action: "save", name: "Rust", expression })).toMatchObject({
      ok: false,
      error: { code: "invalid_input", reason: "names_itself", name: "Rust", libraryId: LIB },
    });
    expect(server.virtualLibraryChanges).toEqual([]);
  });

  it("says that a write whose answer was lost was found stored", async () => {
    const server = shelf();
    server.failNext("addVirtualLibrary", lost, { afterApplying: true });
    expect(await run(server, { action: "save", name: "Rust", expression: KUBERNETES })).toMatchObject({
      ok: true,
      value: { outcome: "replaced", confirmedByReRead: true },
    });
  });

  it("is write_unconfirmed, sent once, when a read does not find it stored", async () => {
    const server = shelf();
    server.failNext("addVirtualLibrary", lost);
    expect(await run(server, { action: "save", name: "New", expression: KUBERNETES })).toMatchObject({
      ok: false,
      error: { code: "write_unconfirmed", action: "save", name: "New" },
    });
    expect(server.virtualLibraryChanges).toHaveLength(1);
  });
});

describe("manageVirtualLibraries rename", () => {
  it("renames without a Confirmation and names what still uses the old name", async () => {
    const server = shelf();
    const result = await run(server, { action: "rename", name: "Rust", newName: " Rust lang " });
    expect(result).toEqual({
      ok: true,
      value: {
        outcome: "renamed",
        libraryId: LIB,
        name: "Rust",
        newName: "Rust lang",
        expression: RUST,
        references: { savedSearches: ["Fresh"], virtualLibraries: ["Systems"] },
        confirmedByReRead: false,
      },
    });
    expect(await stored(server)).toEqual({ "Rust lang": RUST, Systems: SYSTEMS });
  });

  it.each([
    { what: "an unknown name", args: { name: "rust", newName: "Go" }, reason: "unknown_name", name: "rust" },
    { what: "a taken new_name", args: { name: "Rust", newName: "Systems" }, reason: "name_taken", name: "Systems" },
  ])("refuses $what with the Library's Virtual libraries", async ({ args, reason, name }) => {
    const server = shelf();
    expect(await run(server, { action: "rename", ...args })).toEqual({
      ok: false,
      error: { code: "invalid_input", reason, name, names: ["Rust", "Systems"], libraryId: LIB },
    });
    expect(server.virtualLibraryChanges).toEqual([]);
  });

  it("says that a rename whose answer was lost was found done", async () => {
    const server = shelf();
    server.failNext("renameVirtualLibrary", lost, { afterApplying: true });
    expect(await run(server, { action: "rename", name: "Rust", newName: "Go" })).toMatchObject({
      ok: true,
      value: { outcome: "renamed", confirmedByReRead: true },
    });
  });

  it("is write_unconfirmed when a read does not find it renamed", async () => {
    const server = shelf();
    server.failNext("renameVirtualLibrary", lost);
    expect(await run(server, { action: "rename", name: "Rust", newName: "Go" })).toMatchObject({
      ok: false,
      error: { code: "write_unconfirmed", action: "rename", name: "Rust" },
    });
  });
});

describe("manageVirtualLibraries remove", () => {
  it("previews what names it and removes nothing", async () => {
    const server = shelf();
    const result = await run(server, { action: "remove", name: "Rust" });
    expect(result).toEqual({
      ok: true,
      value: {
        outcome: "preview",
        libraryId: LIB,
        name: "Rust",
        expression: RUST,
        references: { savedSearches: ["Fresh"], virtualLibraries: ["Systems"] },
        confirmation: expect.any(String) as unknown,
        expiresAt: new Date(NOW + CONFIRMATION_TTL_MS).toISOString(),
      },
    });
    expect(server.virtualLibraryChanges).toEqual([]);
  });

  it("removes it once the Confirmation is accepted", async () => {
    const server = shelf();
    const result = await confirmed(server, "Rust", await previewed(server, "Rust"));
    expect(result).toEqual({
      ok: true,
      value: { outcome: "removed", libraryId: LIB, name: "Rust", expression: RUST, confirmedByReRead: false },
    });
    expect(await stored(server)).toEqual({ Systems: SYSTEMS });
  });

  it("removes nothing when the human declines", async () => {
    const server = shelf();
    const confirmation = { token: await previewed(server, "Rust"), accepted: false };
    const result = await run(server, { action: "remove", name: "Rust", confirmation });
    expect(result).toEqual({ ok: true, value: { outcome: "declined", libraryId: LIB, name: "Rust" } });
    expect(server.virtualLibraryChanges).toEqual([]);
  });

  it("refuses the Confirmation once the expression was replaced", async () => {
    const server = shelf();
    const token = await previewed(server, "Rust");
    await run(server, { action: "save", name: "Rust", expression: KUBERNETES });
    expect(await confirmed(server, "Rust", token)).toMatchObject({
      ok: false,
      error: { code: "confirmation_invalid", reason: "definition_changed", now: "replaced" },
    });
    expect(await stored(server)).toEqual({ Rust: KUBERNETES, Systems: SYSTEMS });
  });

  it("refuses a Confirmation for another name", async () => {
    const server = shelf();
    expect(await confirmed(server, "Systems", await previewed(server, "Rust"))).toMatchObject({
      ok: false,
      error: { code: "confirmation_invalid", reason: "other_call" },
    });
  });

  it("refuses the Confirmation of a Saved search's removal", async () => {
    const server = shelf({ savedSearches: { [LIB]: { Rust: RUST } } });
    const preview = await manageSavedSearches(ports(server), { action: "remove", name: "Rust" });
    if (!preview.ok || preview.value.outcome !== "preview") throw new Error("no Preview");
    expect(await confirmed(server, "Rust", preview.value.confirmation)).toMatchObject({
      ok: false,
      error: { code: "confirmation_invalid", reason: "unreadable" },
    });
    expect(server.virtualLibraryChanges).toEqual([]);
  });

  it("takes the Confirmation's Library when the confirming call names none", async () => {
    const server = shelf({ info: { libraries: [programming, work], defaultLibraryId: "Work" } });
    const preview = await run(server, { action: "remove", name: "Rust", library: LIB });
    if (!preview.ok || preview.value.outcome !== "preview") throw new Error("no Preview");
    expect(await confirmed(server, "Rust", preview.value.confirmation)).toMatchObject({
      ok: true,
      value: { outcome: "removed", libraryId: LIB },
    });
  });

  it("refuses an unknown name with the Library's Virtual libraries", async () => {
    expect(await run(shelf(), { action: "remove", name: "rust" })).toEqual({
      ok: false,
      error: {
        code: "invalid_input",
        reason: "unknown_name",
        name: "rust",
        names: ["Rust", "Systems"],
        libraryId: LIB,
      },
    });
  });

  it("says that a removal whose answer was lost was found done", async () => {
    const server = shelf();
    const token = await previewed(server, "Rust");
    server.failNext("removeVirtualLibrary", lost, { afterApplying: true });
    expect(await confirmed(server, "Rust", token)).toMatchObject({
      ok: true,
      value: { outcome: "removed", confirmedByReRead: true },
    });
  });
});

describe("manageVirtualLibraries malformed calls", () => {
  it.each<[ManageVirtualLibrariesRequest, string]>([
    [{ action: "delete", name: "Rust" }, "unknown_action"],
    [{ action: "list", newName: "Go" }, "new_name_outside_rename"],
    [{ action: "save", name: "Rust", expression: RUST, newName: "Go" }, "new_name_outside_rename"],
    [{ action: "save", expression: RUST }, "no_name"],
    [{ action: "rename", newName: "Go" }, "no_name"],
    [{ action: "remove" }, "no_name"],
    [{ action: "rename", name: "Rust" }, "no_new_name"],
    [{ action: "rename", name: "Rust", newName: "  " }, "no_new_name"],
    [{ action: "save", name: "New" }, "no_expression"],
    [{ action: "save", name: '"New"', expression: RUST }, "quote_in_name"],
    [{ action: "rename", name: "Rust", newName: 'a "b"' }, "quote_in_name"],
    [{ action: "save", name: "*temp", expression: RUST }, "star_name"],
    [{ action: "rename", name: "Rust", newName: "*temp" }, "star_name"],
    [{ action: "save", name: "Rust", expression: 'vl:"Rust" and rating:5' }, "names_itself"],
  ])("refuses %j before anything is sent: %s", async (request, reason) => {
    const server = shelf();
    expect(await run(server, request)).toMatchObject({ ok: false, error: { code: "invalid_input", reason } });
    expect([server.virtualLibraryChanges, server.searches]).toEqual([[], []]);
  });
});

/** {@link shelf} beside a second Library. */
const two = () => shelf({ info: { libraries: [programming, work], defaultLibraryId: LIB } });

describe("manageVirtualLibraries: the Library", () => {
  it("is the Default Library for a list that names none, as it changes nothing", async () => {
    expect(await run(two(), { action: "list" })).toMatchObject({ ok: true, value: { libraryId: LIB } });
  });

  it.each([
    { action: "save", name: "Kubernetes", expression: KUBERNETES },
    { action: "rename", name: "Rust", newName: "Go" },
    { action: "remove", name: "Rust" },
  ])("must be named for $action while more than one is served (ADR-0026)", async (request) => {
    expect(await run(two(), request)).toMatchObject({
      ok: false,
      error: { code: "library_not_found", reason: "write_needs_library" },
    });
  });

  it("must be one the Content Server serves for a removal", async () => {
    expect(await run(shelf(), { action: "remove", name: "Rust", library: "Cookbooks" })).toMatchObject({
      ok: false,
      error: { code: "library_not_found" },
    });
  });

  it("refuses a Confirmation passed with another Library", async () => {
    const server = two();
    const preview = await run(server, { action: "remove", name: "Rust", library: LIB });
    if (!preview.ok || preview.value.outcome !== "preview") throw new Error("no Preview");
    const confirmation = { token: preview.value.confirmation, accepted: true };
    expect(await run(server, { action: "remove", name: "Rust", library: "Work", confirmation })).toMatchObject({
      ok: false,
      error: { code: "confirmation_invalid", reason: "other_call" },
    });
  });
});

describe("manageVirtualLibraries reads that fail", () => {
  const down = { code: "server_error", retryable: true, url, status: 500 } as const;

  it.each<[keyof NamedSearches, ManageVirtualLibrariesRequest]>([
    ["virtualLibraries", { action: "save", name: "New", expression: KUBERNETES }],
    ["virtualLibraries", { action: "rename", name: "Rust", newName: "Go" }],
    ["savedSearches", { action: "rename", name: "Rust", newName: "Go" }],
    ["savedSearches", { action: "save", name: "Rust", expression: KUBERNETES }],
  ])("writes nothing when the %s cannot be read for %j", async (kind, request) => {
    const server = shelf();
    server.failDefinitionsOf(kind, down);
    expect(await run(server, request)).toEqual({ ok: false, error: { ...down, libraryId: LIB } });
    expect(server.virtualLibraryChanges).toEqual([]);
  });

  it("saves a new name without reading the Saved searches, which cannot lead back to it", async () => {
    const server = shelf();
    server.failDefinitionsOf("savedSearches", down);
    expect(await run(server, { action: "save", name: "New", expression: KUBERNETES })).toMatchObject({ ok: true });
  });
});

type Meanwhile = (server: FakeContentServer) => ReturnType<FakeContentServer["removeVirtualLibrary"]>;

/** A rename that does `meanwhile` to the Library in place of itself and then gets no answer. */
const renamedBy = async (meanwhile: Meanwhile) => {
  const server = shelf();
  const writes = {
    addVirtualLibrary: server.addVirtualLibrary.bind(server),
    removeVirtualLibrary: server.removeVirtualLibrary.bind(server),
    renameVirtualLibrary: async () => {
      await meanwhile(server);
      return err(lost);
    },
  };
  return manageVirtualLibraries({ ...ports(server), writes }, { action: "rename", name: "Rust", newName: "Go" });
};

describe("manageVirtualLibraries: a change whose answer was lost", () => {
  it.each<[string, Meanwhile]>([
    ["the old name is gone without the new one", (server) => server.removeVirtualLibrary(LIB, "Rust")],
    [
      "the new name is there beside the old one",
      (server) => server.addVirtualLibrary(LIB, { name: "Go", expression: RUST, replace: true }),
    ],
  ])("is write_unconfirmed when %s", async (_, meanwhile) => {
    expect(await renamedBy(meanwhile)).toMatchObject({ ok: false, error: { code: "write_unconfirmed" } });
  });

  it("is write_unconfirmed for a new name when a read finds its expression under another one only", async () => {
    const server = shelf();
    server.failNext("addVirtualLibrary", lost);
    expect(await run(server, { action: "save", name: "New", expression: RUST })).toMatchObject({
      ok: false,
      error: { code: "write_unconfirmed" },
    });
  });

  it("is write_unconfirmed for a replace that a read finds with the old expression", async () => {
    const server = shelf();
    server.failNext("addVirtualLibrary", lost);
    expect(await run(server, { action: "save", name: "Rust", expression: KUBERNETES })).toMatchObject({
      ok: false,
      error: { code: "write_unconfirmed" },
    });
  });
});

describe("manageVirtualLibraries blank arguments", () => {
  it.each<[ManageVirtualLibrariesRequest, string]>([
    [{ action: "remove", name: "  " }, "no_name"],
    [{ action: "save", name: "New", expression: "  " }, "no_expression"],
  ])("refuses %j: %s", async (request, reason) => {
    expect(await run(shelf(), request)).toMatchObject({ ok: false, error: { code: "invalid_input", reason } });
  });
});
