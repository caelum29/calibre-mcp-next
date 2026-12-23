// Use-case seam (#499, ADR-0044): list, save and remove a Library's Saved searches over
// FakeContentServer, a fake Signer and a fixed clock. `save` runs the expression before it writes;
// `remove` makes a Preview and its Confirmation first (ADR-0003). The Old server's bundle tests that
// still hold are ported as characterization (ADR-0017), each named where it stands.
import { describe, expect, it } from "vitest";
import { findBooks } from "../../src/app/find-books.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { manageSavedSearches, type ManageSavedSearchesRequest } from "../../src/app/manage-saved-searches.js";
import { unparsedSearch } from "../../src/domain/content-server/content-server-error.js";
import { CONFIRMATION_TTL_MS } from "../../src/domain/write/confirmation.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeContentServer, type FakeContentServerOptions } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";

const NOW = Date.parse("2026-12-23T18:00:00Z");
const LIB = "Programming_Books";
const url = "http://localhost:8080";
const RUST = 'tags:"=Rust"';
const KUBERNETES = 'tags:"=Kubernetes"';
const lost = { code: "write_unconfirmed", retryable: false, url } as const;

const programming = aLibrary({ id: LIB, name: "Programming Books" });
const work = aLibrary({ id: "Work", name: "Work" });

/** Programming Books with one Saved search, Rust (3 Books), and 2 Books on Kubernetes. */
const shelf = (options: FakeContentServerOptions = {}) =>
  new FakeContentServer({
    info: { libraries: [programming], defaultLibraryId: LIB },
    matches: { [LIB]: { [RUST]: [1, 2, 3], [KUBERNETES]: [7, 8] } },
    savedSearches: { [LIB]: { Rust: RUST } },
    ...options,
  });

const run = (server: FakeContentServer, request: ManageSavedSearchesRequest) =>
  manageSavedSearches(
    {
      server,
      writes: server,
      libraries: createLibraryResolver({ server }),
      signer: new FakeSigner(),
      clock: { now: () => NOW },
    },
    request,
  );

const stored = async (server: FakeContentServer) => {
  const read = await server.savedSearches(LIB);
  return read.ok ? Object.fromEntries(read.value.map((d) => [d.name, d.expression])) : read;
};

describe("manageSavedSearches list", () => {
  it("gives every Saved search with its expression, the first 20 with a Book count", async () => {
    const names = Array.from({ length: 25 }, (_, i) => `Topic ${i + 1}`);
    const server = shelf({ savedSearches: { [LIB]: Object.fromEntries(names.map((name) => [name, RUST])) } });
    expect(await run(server, { action: "list" })).toEqual({
      ok: true,
      value: {
        outcome: "listed",
        libraryId: LIB,
        savedSearches: names.map((name, i) => ({ name, expression: RUST, bookCount: i < 20 ? 3 : "uncounted" })),
      },
    });
    expect(server.searches).toEqual(
      Array.from({ length: 20 }, () => ({ libraryId: LIB, query: RUST, offset: 0, limit: 0 })),
    );
  });

  it("lists one Calibre cannot run, its count unknown with the reason", async () => {
    const server = shelf({ savedSearches: { [LIB]: { Broken: 'search:"=Removed"', Rust: RUST } } });
    expect(await run(server, { action: "list" })).toMatchObject({
      ok: true,
      value: {
        savedSearches: [
          { name: "Broken", bookCount: "unknown", countError: "invalid_query" },
          { name: "Rust", bookCount: 3 },
        ],
      },
    });
  });
});

describe("manageSavedSearches save", () => {
  // Old server: "previews a create with the match count"
  it("creates a Saved search and reports how many Books its expression finds", async () => {
    const server = shelf();
    const result = await run(server, { action: "save", name: "Kubernetes", expression: KUBERNETES });
    expect(result).toEqual({
      ok: true,
      value: {
        outcome: "created",
        libraryId: LIB,
        name: "Kubernetes",
        expression: KUBERNETES,
        bookCount: 2,
        restartCalibre: false,
        confirmedByReRead: false,
      },
    });
    expect(await stored(server)).toEqual({ Rust: RUST, Kubernetes: KUBERNETES });
  });

  it("replaces the expression of a name the Library has, and gives the old one back", async () => {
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
    expect(await stored(server)).toEqual({ Rust: KUBERNETES });
  });

  // Calibre would keep "rust" beside "Rust" and give the first one's expression for both (#497)
  it("replaces the one whose name differs only in case, under the Library's spelling", async () => {
    const server = shelf();
    const result = await run(server, { action: "save", name: "rust", expression: KUBERNETES });
    expect(result).toMatchObject({ ok: true, value: { outcome: "replaced", name: "Rust", previousExpression: RUST } });
    expect(await stored(server)).toEqual({ Rust: KUBERNETES });
  });

  // Old server: "hedges on a zero match count (an unknown field also returns 0)"
  it("saves an expression that finds no Book, with the Search hints that may explain it", async () => {
    const result = await run(shelf(), { action: "save", name: "Kafka", expression: "tagz:kafka" });
    expect(result).toMatchObject({
      ok: true,
      value: { outcome: "created", bookCount: 0, hints: [expect.stringContaining("`tagz:` is not a Field")] },
    });
  });

  it("takes a name with a leading - as any other", async () => {
    const server = shelf();
    await run(server, { action: "save", name: "-Rust", expression: KUBERNETES });
    expect(await stored(server)).toEqual({ Rust: RUST, "-Rust": KUBERNETES });
  });

  // What calibre_find_books sends for the expression is what the Saved search must hold to find the same Books.
  it("stores the expression as Calibre was sent it, and keeps the one the call gave", async () => {
    const asked = String.raw`tags:"~^scanned \(no text\)$"`;
    const sent = String.raw`tags:"~^scanned \\(no text\\)$"`;
    const server = shelf({ matches: { [LIB]: { [sent]: [4] } } });
    const result = await run(server, { action: "save", name: "No text", expression: asked });
    expect(result).toMatchObject({ ok: true, value: { expression: sent, askedExpression: asked, bookCount: 1 } });
    expect(await stored(server)).toMatchObject({ "No text": sent });
  });

  // Old server: "maps a 500-with-empty-body preview to an invalid-expression error"
  it.each([
    ["an expression Calibre cannot parse", "tag:("],
    ["an unknown Saved search", 'search:"=Rustt"'],
    ["a template", 'template:"{title}#@#:t:a"'],
  ])("fails for %s as calibre_find_books does, and writes nothing", async (_, expression) => {
    const server = shelf();
    if (expression === "tag:(") {
      server.failSearchWith(unparsedSearch(url, expression, { status: 500, unknownName: undefined }));
    }
    const found = await findBooks(
      { server, libraries: createLibraryResolver({ server }) },
      { query: expression, limit: 0 },
    );
    const result = await run(server, { action: "save", name: "Broken", expression });
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_query" } });
    expect(result).toEqual(found);
    expect(server.savedSearchChanges).toEqual([]);
  });

  // Calibre would store it, as Fresh still runs with the old Rust, and then run neither
  it("refuses an expression that leads back to the Saved search through another one", async () => {
    const server = shelf({ savedSearches: { [LIB]: { Fresh: 'search:"=Rust"', Rust: RUST } } });
    expect(await run(server, { action: "save", name: "rust", expression: 'search:"=Fresh"' })).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "names_itself", name: "Rust", libraryId: LIB },
    });
    expect(server.savedSearchChanges).toEqual([]);
  });

  // Seen on Calibre 9.21: it stores it, and then answers 500 to vl:"Systems" and search:"=Rust" alike
  it("refuses an expression that leads back to the Saved search through a Virtual library", async () => {
    const server = shelf({ virtualLibraries: { [LIB]: { Systems: 'search:"=Rust" or tags:"=C"' } } });
    expect(await run(server, { action: "save", name: "Rust", expression: 'vl:"Systems"' })).toMatchObject({
      ok: false,
      error: { code: "invalid_input", reason: "names_itself", name: "Rust" },
    });
    expect(server.savedSearchChanges).toEqual([]);
  });

  it("replaces nothing when it cannot read the Virtual libraries the expression may lead through", async () => {
    const server = shelf();
    server.failDefinitionsOf("virtualLibraries", { code: "timeout", retryable: true, url, attempts: 3 });
    expect(await run(server, { action: "save", name: "Rust", expression: KUBERNETES })).toMatchObject({
      ok: false,
      error: { code: "timeout", libraryId: LIB },
    });
    expect(server.savedSearchChanges).toEqual([]);
  });

  it("creates one without the Virtual libraries, as nothing can lead back to a new name", async () => {
    const server = shelf();
    server.failDefinitionsOf("virtualLibraries", { code: "timeout", retryable: true, url, attempts: 3 });
    expect(await run(server, { action: "save", name: "Kubernetes", expression: KUBERNETES })).toMatchObject({
      ok: true,
      value: { outcome: "created" },
    });
  });

  it("runs the expression before it writes", async () => {
    const server = shelf();
    server.failNext("addSavedSearch", { code: "write_access_denied", retryable: false, url, reason: "read-only" });
    const result = await run(server, { action: "save", name: "Kubernetes", expression: KUBERNETES });
    expect(result).toMatchObject({ ok: false, error: { code: "write_access_denied", libraryId: LIB } });
    expect(server.searches.map(({ query }) => query)).toEqual([KUBERNETES]);
  });
});

describe("manageSavedSearches save, the first Saved search of a Library (#810)", () => {
  const save = { action: "save", name: "Rust", expression: RUST };

  it("tells to restart Calibre when the Categories can no longer be read", async () => {
    const server = shelf({ savedSearches: {} });
    expect(await run(server, save)).toMatchObject({ ok: true, value: { outcome: "created", restartCalibre: true } });
    expect(await stored(server)).toEqual({ Rust: RUST });
  });

  it("does not when they can", async () => {
    const server = shelf({ savedSearches: {}, categoriesBugFixed: true });
    expect(await run(server, save)).toMatchObject({ ok: true, value: { outcome: "created", restartCalibre: false } });
  });

  it("does not when the Categories fail for another reason than Calibre's 500", async () => {
    const server = shelf({ savedSearches: {}, categoriesBugFixed: true });
    server.failCategoriesWith({ code: "timeout", retryable: true, url, attempts: 1 });
    expect(await run(server, save)).toMatchObject({ ok: true, value: { outcome: "created", restartCalibre: false } });
  });

  it("does not when the Library had one before, whatever the Categories answer", async () => {
    const server = shelf();
    server.failCategoriesWith({ code: "server_error", retryable: true, url, status: 500 });
    expect(await run(server, { ...save, name: "Kubernetes" })).toMatchObject({
      ok: true,
      value: { outcome: "created", restartCalibre: false },
    });
  });
});

describe("manageSavedSearches save with no answer (ADR-0027)", () => {
  const save = { action: "save", name: "Kubernetes", expression: KUBERNETES };

  it("reports a write that one read finds stored", async () => {
    const server = shelf();
    server.failNext("addSavedSearch", lost, { afterApplying: true });
    expect(await run(server, save)).toMatchObject({ ok: true, value: { outcome: "created", confirmedByReRead: true } });
    expect(server.savedSearchChanges).toHaveLength(1);
  });

  it("stays unconfirmed when the read does not find it", async () => {
    const server = shelf();
    server.failNext("addSavedSearch", lost);
    expect(await run(server, save)).toEqual({
      ok: false,
      error: { ...lost, action: "save", name: "Kubernetes", libraryId: LIB },
    });
  });

  it.each([
    ["the old expression under the name", { Kubernetes: RUST }],
    ["the expression under another name only", { Containers: KUBERNETES }],
  ])("stays unconfirmed when the read finds %s", async (_, before) => {
    const server = shelf({ savedSearches: { [LIB]: before } });
    server.failNext("addSavedSearch", lost);
    expect(await run(server, save)).toMatchObject({ ok: false, error: { code: "write_unconfirmed" } });
  });

  it("reads nothing more after a refusal, and passes it on as it is", async () => {
    const refusal = { code: "write_access_denied", retryable: false, url, reason: "read-only" } as const;
    const server = shelf();
    server.failNext("addSavedSearch", refusal);
    expect(await run(server, save)).toEqual({ ok: false, error: { ...refusal, libraryId: LIB } });
  });
});

describe("manageSavedSearches: a malformed call", () => {
  // Every request of the fake fails, so a call that sent one would be `unreachable`.
  it.each<[string, ManageSavedSearchesRequest, object]>([
    ["an unknown action", { action: "rename", name: "Rust" }, { reason: "unknown_action", action: "rename" }],
    ["save without a name", { action: "save", expression: RUST }, { reason: "no_name", action: "save" }],
    // Old server: "requires a name for non-list actions"
    ["remove without a name", { action: "remove" }, { reason: "no_name", action: "remove" }],
    ["save without an expression", { action: "save", name: "Rust" }, { reason: "no_expression" }],
    ["save with a blank expression", { action: "save", name: "Rust", expression: " " }, { reason: "no_expression" }],
    ["a new_name", { action: "save", name: "Rust", expression: RUST, newName: "Rust 2" }, { reason: "new_name" }],
    [
      'a name that holds "',
      { action: "save", name: 'The "good" ones', expression: RUST },
      { reason: "quote_in_name", name: 'The "good" ones' },
    ],
    [
      "an expression that names the Saved search itself",
      { action: "save", name: "Rust", expression: 'search:"=rust" and rating:>=4' },
      { reason: "names_itself", name: "Rust" },
    ],
  ])("is invalid_input for %s, before anything is sent", async (_, request, reason) => {
    const server = shelf();
    server.failWith({ code: "unreachable", retryable: true, url });
    expect(await run(server, request)).toEqual({ ok: false, error: { code: "invalid_input", ...reason } });
  });
});

/** Rust, a Saved search and a Virtual library that name it, and one of each that does not. */
const referenced = () =>
  shelf({
    savedSearches: { [LIB]: { Fresh: 'search:"=Rust" and date:>30daysago', Rust: RUST } },
    virtualLibraries: { [LIB]: { Systems: 'search:"=Rust" or tags:"=C"', "Agent Lab": 'tags:"=Agents"' } },
  });

const token = async (server: FakeContentServer, name = "Rust") => {
  const preview = await run(server, { action: "remove", name });
  if (!preview.ok || preview.value.outcome !== "preview") throw new Error(`no Preview: ${JSON.stringify(preview)}`);
  return preview.value.confirmation;
};

/** The call that removes Rust with the human's yes to its Preview. */
const confirmed = async (server: FakeContentServer, over: Partial<ManageSavedSearchesRequest> = {}) => ({
  action: "remove",
  name: "Rust",
  confirmation: { token: await token(server), accepted: true },
  ...over,
});

/** Two served Libraries, so a write must name one. */
const two = () => shelf({ info: { libraries: [programming, work], defaultLibraryId: LIB } });

describe("manageSavedSearches remove", () => {
  it("shows the expression and what names it, with a Confirmation, and removes nothing", async () => {
    const server = referenced();
    expect(await run(server, { action: "remove", name: "Rust" })).toEqual({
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
    expect(server.savedSearchChanges).toEqual([]);
  });

  it("removes it once the human accepts, though others name it", async () => {
    const server = referenced();
    expect(await run(server, await confirmed(server))).toEqual({
      ok: true,
      value: { outcome: "removed", libraryId: LIB, name: "Rust", expression: RUST, confirmedByReRead: false },
    });
    expect(Object.keys(await stored(server))).toEqual(["Fresh"]);
  });

  it("removes nothing when the human declines", async () => {
    const server = shelf();
    const declined = { ...(await confirmed(server)), confirmation: { token: await token(server), accepted: false } };
    expect(await run(server, declined)).toEqual({
      ok: true,
      value: { outcome: "declined", libraryId: LIB, name: "Rust" },
    });
    expect(server.savedSearchChanges).toEqual([]);
  });

  it("refuses a Confirmation once the Saved search was replaced", async () => {
    const server = shelf();
    const request = await confirmed(server);
    await server.addSavedSearch(LIB, { name: "Rust", expression: KUBERNETES });
    expect(await run(server, request)).toEqual({
      ok: false,
      error: {
        code: "confirmation_invalid",
        reason: "definition_changed",
        name: "Rust",
        now: "replaced",
        libraryId: LIB,
      },
    });
    expect(await stored(server)).toEqual({ Rust: KUBERNETES });
  });

  it("removes nothing when the Saved searches cannot be read again", async () => {
    const server = shelf();
    const request = await confirmed(server);
    server.failDefinitionsOf("savedSearches", { code: "timeout", retryable: true, url, attempts: 3 });
    expect(await run(server, request)).toMatchObject({ ok: false, error: { code: "timeout", libraryId: LIB } });
    expect(server.savedSearchChanges).toEqual([]);
  });

  it("refuses a Confirmation once the Saved search was removed", async () => {
    const server = shelf();
    const request = await confirmed(server);
    await server.removeSavedSearch(LIB, "Rust");
    expect(await run(server, request)).toMatchObject({
      ok: false,
      error: { code: "confirmation_invalid", reason: "definition_changed", now: "gone" },
    });
  });

  it("refuses the Confirmation of another Saved search", async () => {
    const server = shelf({ savedSearches: { [LIB]: { Rust: RUST, Go: 'tags:"=Go"' } } });
    expect(await run(server, await confirmed(server, { name: "Go" }))).toEqual({
      ok: false,
      error: { code: "confirmation_invalid", reason: "other_call" },
    });
  });

  // the Preview shows the Library's spelling, and the confirming call may repeat either
  it("takes the Confirmation with the name in another case", async () => {
    const server = shelf();
    const request = {
      ...(await confirmed(server)),
      confirmation: { token: await token(server, "rust"), accepted: true },
    };
    expect(await run(server, request)).toMatchObject({ ok: true, value: { outcome: "removed", name: "Rust" } });
  });

  it("fails the Preview when it cannot read the Virtual libraries, rather than hide what names it", async () => {
    const server = referenced();
    server.failDefinitionsOf("virtualLibraries", { code: "bad_response", retryable: false, url, status: 200 });
    expect(await run(server, { action: "remove", name: "Rust" })).toMatchObject({
      ok: false,
      error: { code: "bad_response", libraryId: LIB },
    });
  });

  it("refuses the Confirmation of another Library", async () => {
    const server = two();
    const preview = await run(server, { action: "remove", name: "Rust", library: LIB });
    const given = preview.ok && preview.value.outcome === "preview" ? preview.value.confirmation : "";
    const request = { action: "remove", name: "Rust", confirmation: { token: given, accepted: true } };
    expect(await run(server, { ...request, library: "Work" })).toEqual({
      ok: false,
      error: { code: "confirmation_invalid", reason: "other_call" },
    });
    // the Confirmation names its Library, so the confirming call need not (ADR-0026)
    expect(await run(server, request)).toMatchObject({ ok: true, value: { outcome: "removed", libraryId: LIB } });
  });

  // Old server: "errors on deleting a nonexistent bundle and lists the available names"
  it("refuses a name the Library lacks, with the names it has", async () => {
    expect(await run(referenced(), { action: "remove", name: "Rustt" })).toEqual({
      ok: false,
      error: {
        code: "invalid_input",
        reason: "unknown_name",
        name: "Rustt",
        names: ["Fresh", "Rust"],
        libraryId: LIB,
      },
    });
  });

  it("reports a removal without an answer that one read finds done", async () => {
    const server = shelf();
    const request = await confirmed(server);
    server.failNext("removeSavedSearch", lost, { afterApplying: true });
    expect(await run(server, request)).toMatchObject({
      ok: true,
      value: { outcome: "removed", confirmedByReRead: true },
    });
  });

  it("stays unconfirmed when the read still finds it", async () => {
    const server = shelf();
    const request = await confirmed(server);
    server.failNext("removeSavedSearch", lost);
    expect(await run(server, request)).toEqual({
      ok: false,
      error: { ...lost, action: "remove", name: "Rust", libraryId: LIB },
    });
  });
});

describe("manageSavedSearches: which Saved search a name means", () => {
  it("is the one with exactly that name before one that differs only in case", async () => {
    const server = shelf({ savedSearches: { [LIB]: { rust: RUST, Rust: RUST } } });
    expect(await run(server, { action: "remove", name: "Rust" })).toMatchObject({ ok: true, value: { name: "Rust" } });
  });

  it("is a save's name without the blanks around it", async () => {
    const server = shelf();
    await run(server, { action: "save", name: " Kubernetes ", expression: KUBERNETES });
    expect(await stored(server)).toEqual({ Rust: RUST, Kubernetes: KUBERNETES });
  });

  it("is none when the name is only blanks", async () => {
    expect(await run(shelf(), { action: "remove", name: "  " })).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "no_name", action: "remove" },
    });
  });
});

describe("manageSavedSearches: the Library", () => {
  it("is the Default Library for a list that names none, as it changes nothing", async () => {
    expect(await run(two(), { action: "list" })).toMatchObject({ ok: true, value: { libraryId: LIB } });
  });

  it("must be one the Content Server serves, also beside a Confirmation", async () => {
    const confirmation = { token: await token(shelf()), accepted: true };
    expect(await run(two(), { action: "remove", name: "Rust", library: "Cookbooks", confirmation })).toMatchObject({
      ok: false,
      error: { code: "library_not_found" },
    });
  });

  it.each([
    { action: "save", name: "Kubernetes", expression: KUBERNETES },
    { action: "remove", name: "Rust" },
  ])("must be named for $action while more than one is served (ADR-0026)", async (request) => {
    expect(await run(two(), request)).toMatchObject({
      ok: false,
      error: { code: "library_not_found", reason: "write_needs_library" },
    });
  });

  it.each([
    { action: "list" },
    { action: "save", name: "Kubernetes", expression: KUBERNETES },
    { action: "remove", name: "Rust" },
  ])("is named by a $action that Calibre refuses for want of write access", async (request) => {
    const server = shelf({ writeAccess: { access: "refused", reason: "Anonymous users are not allowed" } });
    expect(await run(server, request)).toMatchObject({
      ok: false,
      error: { code: "write_access_denied", libraryId: LIB },
    });
  });
});
