// #73 (ADR-0020, ADR-0007): Artem's password, the Authorization header, Book metadata text and Book
// text never reach a Server log line (stderr or the daily file) or calibre_status (text and
// structuredContent). Every catalog scenario runs with a login set, Books carrying sentinels, a
// rejected argument and a status call; a new tool joins through test/catalog/scenarios/<tool>.ts
// and one line of the index test/catalog/scenarios.ts.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createContentServer } from "../../src/adapters/content-server/content-server.js";
import { BOOK_TEXT_SOURCE, type BookTextSource } from "../../src/app/ports/book-text.js";
import type { ContentServer } from "../../src/app/ports/content-server.js";
import type { Settings } from "../../src/app/ports/runtime.js";
import type { StoredAnnotation } from "../../src/domain/annotations/annotation.js";
import type { Book, BookSummary } from "../../src/domain/book/book.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import type { Result } from "../../src/domain/kernel/result.js";
import { startReplayServer, type ReplayServer } from "../fakes/replay-server.js";
import { connectStdio, fakeSettings, type Connected, type PortOverrides } from "../helpers.js";
import { SCENARIOS } from "./scenarios.js";

const PASSWORD = "p@ss:w%40rd-S3CRET";
const TITLE = "TITLE-SENTINEL-7f3a";
const TEXT = "BOOKTEXT-SENTINEL-c91e";

const open: Connected[] = [];
const dirs: string[] = [];
const replays: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
  await Promise.all(replays.splice(0).map((r) => r.close()));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const salt = (s: string): string => `${s} ${TITLE}`;
const saltBook = (b: Book): Book => ({
  ...b,
  title: salt(b.title),
  authors: b.authors.map(salt),
  comments: salt(b.comments ?? ""),
});
const saltAnnotation = (a: StoredAnnotation): StoredAnnotation =>
  "removed" in a
    ? a
    : {
        ...a,
        bookTitle: salt(a.bookTitle),
        text: `${a.text} ${TEXT}`,
        note: a.note === null ? null : `${a.note} ${TEXT}`,
      };
const saltSummary = <T extends BookSummary>(b: T): T => ({ ...b, title: salt(b.title), authors: b.authors.map(salt) });

/** `server` (a plain object, as `salted` makes) with the text sentinel in every Note's text (#181). */
const saltNotes = (server: ContentServer): ContentServer => ({
  ...server,
  notes: async (l, q) => {
    const r = await server.notes(l, q);
    return r.ok ? { ...r, value: r.value.map((n) => ({ ...n, text: `${n.text} ${TEXT}` })) } : r;
  },
  note: async (l, ref) => {
    const r = await server.note(l, ref);
    return r.ok && r.value.found === "note"
      ? { ...r, value: { ...r.value, note: { ...r.value.note, text: `${r.value.note.text} ${TEXT}` } } }
      : r;
  },
});

// The names of Saved searches and Virtual libraries may reach the Server log, in an error text
// (ADR-0020, #500), so they carry their own sentinel, which calibre_status must still not show.
const NAME = "NAME-SENTINEL-2b8d";
const saltName = (name: string): string => `${name} ${NAME}`;

/** The definitions of one kind, a sentinel in each name and expression (#499). */
const saltDefinitions = <T extends { name: string; expression: string }>(
  read: Result<T[], ContentServerError>,
): Result<T[], ContentServerError> =>
  read.ok
    ? { ...read, value: read.value.map((d) => ({ ...d, name: saltName(d.name), expression: salt(d.expression) })) }
    : read;

const saltNames = (names: string[] | "unknown"): string[] | "unknown" =>
  names === "unknown" ? names : names.map((name) => saltName(name));

/** The scenario's server, with a title sentinel in every Book's metadata and a text sentinel in every snippet. */
function salted(server: ContentServer): ContentServer {
  return {
    libraryInfo: () => server.libraryInfo(),
    ftsEnabled: (l) => server.ftsEnabled(l),
    bookCount: (l) => server.bookCount(l),
    // #457: no tool looks metadata up yet
    lookupMetadata: (l, id, q) => server.lookupMetadata(l, id, q),
    // a Custom column's heading and description are the owner's free text, as Book metadata is (#399)
    customColumns: async (l) => {
      const r = await server.customColumns(l);
      return r.ok
        ? { ...r, value: r.value.map((c) => ({ ...c, name: salt(c.name), description: salt(c.description ?? "") })) }
        : r;
    },
    search: (l, q, p) => server.search(l, q, p),
    searchTerms: (l) => server.searchTerms(l),
    // a Saved search's or Virtual library's name is the owner's free text too (#498)
    namedSearches: async (l) => {
      const { savedSearches, virtualLibraries } = await server.namedSearches(l);
      return { savedSearches: saltNames(savedSearches), virtualLibraries: saltNames(virtualLibraries) };
    },
    savedSearches: async (l) => saltDefinitions(await server.savedSearches(l)),
    virtualLibraries: async (l) => saltDefinitions(await server.virtualLibraries(l)),
    virtualLibraryCounts: async (l) => saltDefinitions(await server.virtualLibraryCounts(l)),
    formatFile: (file, limits) => server.formatFile(file, limits),
    // #489: no tool reads a Data file's bytes yet
    dataFile: (l, id, n) => server.dataFile(l, id, n),
    formatRange: (file, range) => server.formatRange(file, range),
    coverThumbnail: (l, id) => server.coverThumbnail(l, id),
    cover: (l, id) => server.cover(l, id),
    // a Data file's name is the owner's own, as Book metadata is (#183)
    dataFiles: async (l, id) => {
      const r = await server.dataFiles(l, id);
      return r.ok ? { ...r, value: r.value.map((f) => ({ ...f, name: salt(f.name) })) } : r;
    },
    ftsSearch: (l, q) => server.ftsSearch(l, q),
    writeAccess: (l) => server.writeAccess(l),
    notes: (l, q) => server.notes(l, q),
    note: (l, ref) => server.note(l, ref),
    categories: (l) => server.categories(l),
    // a Category item's name is Book metadata (#182)
    categoryItems: async (l, c, p) => {
      const r = await server.categoryItems(l, c, p);
      return r.ok
        ? { ...r, value: { ...r.value, items: r.value.items.map((i) => ({ ...i, name: salt(i.name) })) } }
        : r;
    },
    annotations: async (l, search) => {
      const r = await server.annotations(l, search);
      return r.ok ? { ...r, value: r.value.map(saltAnnotation) } : r;
    },
    book: async (l, id) => {
      const r = await server.book(l, id);
      return r.ok && r.value ? { ...r, value: saltBook(r.value) } : r;
    },
    bookSummaries: async (l, ids) => {
      const r = await server.bookSummaries(l, ids);
      return r.ok ? { ...r, value: r.value.map(saltSummary) } : r;
    },
    ftsSnippets: async (l, id, q) => {
      const r = await server.ftsSnippets(l, id, q);
      return r.ok ? { ...r, value: r.value.map((s) => `${s} ${TEXT}`) } : r;
    },
  };
}

/** A scenario's Book text source, with the text sentinel over the start of every Book text (same length, so offsets hold). */
type PortOverride = NonNullable<PortOverrides["providerOverrides"]>[number];

const isTextSource = (value: object): value is BookTextSource =>
  "bookText" in value && typeof value.bookText === "function";

function saltedPort(port: PortOverride): PortOverride {
  if (port.token !== BOOK_TEXT_SOURCE || !isTextSource(port.value)) return port;
  const source = port.value;
  const texts: BookTextSource = {
    bookText: async (request) => {
      const r = await source.bookText(request);
      return r.ok ? { ...r, value: { ...r.value, text: TEXT + r.value.text.slice(TEXT.length) } } : r;
    },
  };
  return { token: port.token, value: texts };
}

type Sinks = Record<"stderr" | "file" | "statusText" | "statusStructured", string>;

/** Connect with a login and a temp log directory; `sinks()` reads everything the log and status hold. */
async function connect(ports: PortOverrides): Promise<{ client: Connected["client"]; sinks: () => Promise<Sinks> }> {
  const logDir = mkdtempSync(path.join(tmpdir(), "cmcp-secrets-"));
  dirs.push(logDir);
  const stderr: string[] = [];
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    ...ports,
    logDir,
    logWriter: (l) => void stderr.push(l),
  });
  open.push(connected);
  const { client } = connected;
  const sinks = async (): Promise<Sinks> => {
    const status = await client.callTool({ name: "calibre_status", arguments: {} });
    const files = readdirSync(logDir).filter((f) => f.endsWith(".jsonl"));
    return {
      stderr: stderr.join(""),
      file: files.map((f) => readFileSync(path.join(logDir, f), "utf8")).join(""),
      statusText: JSON.stringify(status.content),
      statusStructured: JSON.stringify(status.structuredContent ?? {}),
    };
  };
  return { client, sinks };
}

/** Each sentinel found in each sink, as `sink: sentinel`; empty when nothing leaked. */
function leaks(sinks: Sinks, sentinels: readonly string[]): string[] {
  const found: string[] = [];
  for (const [sink, text] of Object.entries(sinks)) {
    for (const s of sentinels) if (s.length > 0 && text.includes(s)) found.push(`${sink}: ${s}`);
  }
  return found;
}

// What the tools gave the model, to prove the sentinels were really in play (the test is not vacuous).
const toModel: string[] = [];

const withLogin = (settings: Settings = fakeSettings): Settings => ({
  ...settings,
  username: "reader",
  password: PASSWORD,
});

describe("no secret reaches the Server log or calibre_status", () => {
  it.each(SCENARIOS.map((s) => [`${s.tool}: ${s.title}`, s] as const))("%s", async (_name, scenario) => {
    const { client, sinks } = await connect({
      server: saltNotes(salted(scenario.server())),
      settings: withLogin(scenario.settings),
      providerOverrides: (scenario.ports?.() ?? []).map(saltedPort),
    });
    const result = await client.callTool({ name: scenario.tool, arguments: scenario.args });
    toModel.push(JSON.stringify(result));
    // A refused argument too: its summary must not carry metadata text either.
    await client.callTool({ name: "calibre_find_books", arguments: { query: 123, title: TITLE } });
    const found = await sinks();
    expect(found.stderr).toContain('"msg":"arguments rejected"');
    expect(leaks(found, [PASSWORD, encodeURIComponent(PASSWORD), TITLE, TEXT])).toEqual([]);
    expect(leaks({ ...found, stderr: "", file: "" }, [NAME])).toEqual([]);
  });

  it.each(["basic", "digest"] as const)(
    "keeps the %s Authorization header and the password out, a retry included",
    async (scheme) => {
      const replay = await startReplayServer({
        login: { scheme, username: "reader", password: PASSWORD },
        intercept: (target, attempt) =>
          target === "/ajax/library-info" && attempt === 1 ? { status: 503 } : undefined,
      });
      replays.push(replay);
      const settings = withLogin({ ...fakeSettings, serverUrl: replay.url, maxRetries: 2 });
      const { client, sinks } = await connect({ settings, serverWith: (log) => createContentServer(settings, log) });
      await client.callTool({ name: "calibre_list_libraries", arguments: {} });
      await client.callTool({ name: "calibre_find_books", arguments: { query: "tags:detective" } });
      const found = await sinks();
      expect(found.stderr).toContain('"msg":"cs retry"');
      const authorization = replay.requests.flatMap((r) => (r.authorization === undefined ? [] : [r.authorization]));
      expect(authorization.length).toBeGreaterThan(0);
      expect(leaks(found, [PASSWORD, encodeURIComponent(PASSWORD), ...authorization])).toEqual([]);
    },
  );

  // Runs after the scenarios (vitest keeps a file's order): Book text reaches the model, never the log.
  it("put the title and text sentinels in front of the model, so the scenarios above were not vacuous", () => {
    const seen = toModel.join("");
    expect([seen.includes(TITLE), seen.includes(TEXT)]).toEqual([true, true]);
    expect(seen).toContain(NAME);
  });
});
