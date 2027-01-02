// Opening the Index of a Library on real files (#993): ready, or one of four codes that leave the file as it is, and a
// name that two Libraries never share.
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createIndexFiles } from "../../../src/adapters/index-store/index-files.js";
import { createSqliteIndexStore } from "../../../src/adapters/index-store/sqlite-index-store.js";
import type { EmbedderDescription } from "../../../src/app/ports/embedder.js";
import { hashEmbedder, hashVector } from "../../fakes/hash-embedder.js";
import { indexedBook, type TestIndexStore, valueOf, withWrites } from "../../fakes/indexed-books.js";

const LIB = "Books";
const LAMPS = indexedBook({ bookId: 3, title: "Lamps", chunks: ["the lamp burns whale oil"] });

let dataDir: string;
let file: string;
const opened: { close(): void }[] = [];

const filesOf = (embedder: EmbedderDescription = hashEmbedder.description) =>
  createIndexFiles({ dataDir, embedder, busyTimeoutMs: 50 });

function open(embedder?: EmbedderDescription): TestIndexStore {
  const store = withWrites(createSqliteIndexStore({ files: filesOf(embedder), clock: { now: () => 1_000_000 } }));
  opened.push(store);
  return store;
}

function raw(path = file): DatabaseSync {
  const db = new DatabaseSync(path);
  opened.push({ close: () => db.isOpen && db.close() });
  return db;
}

/** A finished build of `libraryId`, its file closed. */
function build(libraryId = LIB, book = LAMPS): void {
  const store = open();
  store.replaceBook(libraryId, book);
  store.close();
}

/** Writes over the page where the vectors of the built file begin. */
function damageVectors(): void {
  const db = raw();
  const row = db.prepare("SELECT rootpage FROM sqlite_schema WHERE name = 'chunk_vectors'").get();
  const page = Number(row?.["rootpage"]);
  const pageSize = Number(db.prepare("PRAGMA page_size").get()?.["page_size"]);
  db.close();
  writeFileSync(file, readFileSync(file).fill(7, (page - 1) * pageSize, page * pageSize));
}

/** Changes the built file as another program would. */
function change(sql: string): void {
  const db = raw();
  db.exec(sql);
  db.close();
}

/** A store, and every connection it was given. */
function watched(own = filesOf()): { store: TestIndexStore; connections: DatabaseSync[] } {
  const connections: DatabaseSync[] = [];
  const files: typeof own = {
    ...own,
    open: (libraryId, options) => {
      const connection = own.open(libraryId, options);
      if (connection.ok) connections.push(connection.value);
      return connection;
    },
  };
  const store = withWrites(createSqliteIndexStore({ files, clock: { now: () => 1_000_000 } }));
  opened.push(store);
  return { store, connections };
}

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "index-file-"));
  file = filesOf().pathOf(LIB);
});
afterEach(() => {
  for (const connection of opened.splice(0)) connection.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const search = (store = open(), libraryId = LIB) =>
  store.findByVector(libraryId, { scope: "library", vector: hashVector("whale oil"), depth: 5 });
const titles = (store: TestIndexStore, libraryId = LIB) =>
  valueOf(search(store, libraryId)).map(({ book }) => book.title);
const claim = (store = open()) => store.claim(LIB, { writer: "index build", booksTotal: 1 });

/** The same answer to a search, a diagnosis and a writer, and not one byte of the file changed by any of them. */
function expectRefused(error: object, embedder?: EmbedderDescription): void {
  const before = readFileSync(file);
  expect(search(open(embedder))).toEqual({ ok: false, error });
  expect(open(embedder).stateOf(LIB)).toEqual({ ok: false, error });
  expect(claim(open(embedder))).toEqual({ ok: false, error });
  for (const store of opened.splice(0)) store.close();
  expect(readFileSync(file).equals(before)).toBe(true);
}

describe("an Index that is ready", () => {
  it("is searched, and a diagnosis finds no writer", () => {
    build();
    expect(titles(open())).toEqual(["Lamps"]);
    expect(open().stateOf(LIB)).toEqual({ ok: true, value: {} });
  });

  it("is searched without a wait while another process holds the claim and embeds", () => {
    build();
    valueOf(claim());
    const reader = withWrites(
      createSqliteIndexStore({
        files: createIndexFiles({ dataDir, embedder: hashEmbedder.description, busyTimeoutMs: 0 }),
        clock: { now: () => 1_000_000 },
      }),
    );
    opened.push(reader);
    expect(titles(reader)).toEqual(["Lamps"]);
  });
});

describe("no Index", () => {
  const missing = { ok: false, error: { code: "index_missing", libraryId: LIB } };

  it("is index_missing, and neither a search nor a diagnosis makes a file", () => {
    expect([search(), open().stateOf(LIB)]).toEqual([missing, missing]);
    expect(readdirSync(dataDir)).toEqual([]);
  });

  it("is also an empty file, which a build that was killed at its start leaves and the next one fills", () => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "");
    expect([search(), open().stateOf(LIB)]).toEqual([missing, missing]);
    expect(readFileSync(file)).toHaveLength(0);
    build();
    expect(titles(open())).toEqual(["Lamps"]);
  });

  it("is found once it was built, by a store that missed it before", () => {
    const store = open();
    expect(search(store)).toEqual(missing);
    build();
    expect(titles(store)).toEqual(["Lamps"]);
  });
});

describe("index_damaged", () => {
  it("is a file of random bytes", () => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.alloc(9000, 7));
    expectRefused({ code: "index_damaged", file, reason: "file is not a database" });
  });

  it("is an Index that does not say what it is", () => {
    build();
    change("DELETE FROM index_info");
    expectRefused({ code: "index_damaged", file, reason: "it does not say which Library it is of" });
  });

  it("is an Index whose damage only a search meets, and the store finds a new one after it", () => {
    build();
    const db = raw();
    const page = Number(
      db.prepare("SELECT rootpage FROM sqlite_schema WHERE name = 'chunk_vectors'").get()?.["rootpage"],
    );
    const pageSize = Number(db.prepare("PRAGMA page_size").get()?.["page_size"]);
    db.close();
    writeFileSync(file, readFileSync(file).fill(7, (page - 1) * pageSize, page * pageSize));
    const store = open();
    expect(store.stateOf(LIB)).toEqual({ ok: true, value: {} });
    const reason = "database disk image is malformed";
    expect(search(store)).toEqual({ ok: false, error: { code: "index_damaged", file, reason } });
    rmSync(file);
    build();
    expect(titles(store)).toEqual(["Lamps"]);
  });
});

describe("damage that a search or a write meets", () => {
  const damaged = { ok: false, error: { code: "index_damaged", reason: "database disk image is malformed" } };

  it("leaves the file and its log as they are", () => {
    build();
    damageVectors();
    const before = readFileSync(file);
    const store = open();
    // a claim that is not released leaves its row in the log
    const run = valueOf(claim(store));
    const log = readFileSync(`${file}-wal`);
    expect(log.length).toBeGreaterThan(0);
    expect(search(store)).toMatchObject(damaged);
    expect(readFileSync(file).equals(before)).toBe(true);
    expect(readFileSync(`${file}-wal`).equals(log)).toBe(true);
    expect(run.removeBooks([3])).toMatchObject(damaged);
    expect(readFileSync(file).equals(before)).toBe(true);
  });

  it("ends the run that met it, whose later writes touch the file no more", () => {
    build();
    damageVectors();
    const run = valueOf(claim());
    expect(run.removeBooks([3])).toMatchObject(damaged);
    const log = readFileSync(`${file}-wal`);
    expect(run.replaceBook(indexedBook({ bookId: 9, chunks: ["tides"] }))).toMatchObject(damaged);
    run.release();
    expect(readFileSync(`${file}-wal`).equals(log)).toBe(true);
  });

  it("is not written over by the log, also not when the store that met it ends", () => {
    build();
    damageVectors();
    const before = readFileSync(file);
    const { store, connections } = watched();
    expect(valueOf(claim(store)).removeBooks([3])).toMatchObject(damaged);
    expect(connections.map(({ isOpen }) => isOpen)).toEqual([false]);
    store.close();
    expect(readFileSync(file).equals(before)).toBe(true);
  });
});

describe("index_incompatible", () => {
  it("is an Index of another schema", () => {
    build();
    change("UPDATE index_info SET schema_version = 7");
    expectRefused({ code: "index_incompatible", file, what: "schema", found: "7", expected: "1" });
  });

  it("is a database that is no Index of this server", () => {
    mkdirSync(dirname(file), { recursive: true });
    change("CREATE TABLE meta (key TEXT, value TEXT)");
    expectRefused({ code: "index_incompatible", file, what: "schema", found: "none", expected: "1" });
  });

  it("is an Index whose vectors come from another model", () => {
    build();
    const found = { code: "index_incompatible", file, what: "model", found: "hash (384 numbers)" };
    expectRefused({ ...found, expected: "e5 (384 numbers)" }, { model: "e5", dimension: 384 });
    expectRefused({ ...found, expected: "hash (3 numbers)" }, { model: "hash", dimension: 3 });
  });

  it("is the file of another Library under this one's name", () => {
    build("Other");
    copyFileSync(filesOf().pathOf("Other"), file);
    expectRefused({ code: "index_incompatible", file, what: "Library", found: "Other", expected: LIB });
  });

  it("leaves a log that a killed process did not fold in as it is", () => {
    build();
    const writer = raw();
    writer.exec("UPDATE index_info SET schema_version = 7");
    const copy = { file: readFileSync(file), log: readFileSync(`${file}-wal`) };
    writer.close();
    writeFileSync(file, copy.file);
    writeFileSync(`${file}-wal`, copy.log);
    expectRefused({ code: "index_incompatible", file, what: "schema", found: "7", expected: "1" });
    expect(readFileSync(`${file}-wal`).equals(copy.log)).toBe(true);
  });
});

describe("index_busy", () => {
  it("is a file that another process keeps locked, until it lets go", () => {
    build();
    const other = raw();
    other.exec("PRAGMA locking_mode = EXCLUSIVE");
    other.exec("BEGIN EXCLUSIVE");
    const store = open();
    const busy = { ok: false, error: { code: "index_busy", file } };
    expect([search(store), store.stateOf(LIB), claim(store)]).toEqual([busy, busy, busy]);
    other.exec("ROLLBACK");
    other.close();
    expect(titles(store)).toEqual(["Lamps"]);
  });

  it("is a lock that a writer waits for and an open store does not remember", () => {
    const store = open();
    store.replaceBook(LIB, LAMPS);
    const other = raw();
    other.exec("BEGIN IMMEDIATE");
    expect(claim(store)).toEqual({ ok: false, error: { code: "index_busy", file } });
    expect(titles(store)).toEqual(["Lamps"]);
    other.exec("ROLLBACK");
    expect(claim(store).ok).toBe(true);
  });
});

it("a connection that turns out to be no Index is let go", () => {
  const empty = { ...filesOf(), open: () => ({ ok: true as const, value: new DatabaseSync(":memory:") }) };
  const { store, connections } = watched(empty);
  expect(() => search(store)).toThrow(/no such table/);
  expect(connections.map(({ isOpen }) => isOpen)).toEqual([false]);
});

it("a search waits for a lock before it answers index_busy", () => {
  build();
  const other = raw();
  other.exec("PRAGMA locking_mode = EXCLUSIVE");
  other.exec("BEGIN EXCLUSIVE");
  const start = Date.now();
  const { store } = watched(createIndexFiles({ dataDir, embedder: hashEmbedder.description, busyTimeoutMs: 300 }));
  expect(search(store)).toEqual({ ok: false, error: { code: "index_busy", file } });
  expect(Date.now() - start).toBeGreaterThanOrEqual(250);
});

it("a diagnosis waits less for a lock than a search does", () => {
  build();
  const other = raw();
  other.exec("PRAGMA locking_mode = EXCLUSIVE");
  other.exec("BEGIN EXCLUSIVE");
  const files = createIndexFiles({ dataDir, embedder: hashEmbedder.description });
  const start = Date.now();
  expect(files.look(LIB, 0)).toEqual({ ok: false, error: { code: "index_busy", file } });
  // a search waits 5 s
  expect(Date.now() - start).toBeLessThan(3000);
});

describe("an Index file that goes away under an open store", () => {
  const NEW = indexedBook({ bookId: 4, title: "Tides", chunks: ["whale oil and tides"] });

  it("is missing once the user deleted it", () => {
    build();
    const store = open();
    expect(titles(store)).toEqual(["Lamps"]);
    rmSync(file);
    expect(search(store)).toEqual({ ok: false, error: { code: "index_missing", libraryId: LIB } });
  });

  it("is let go, with no connection left on the old one", () => {
    build();
    const { store, connections } = watched();
    titles(store);
    rmSync(file);
    build();
    expect(titles(store)).toEqual(["Lamps"]);
    expect(connections.map(({ isOpen }) => isOpen)).toEqual([false, true]);
  });

  it("ends the run that was writing into it, which makes no new one", () => {
    const store = open();
    const run = valueOf(claim(store));
    valueOf(run.replaceBook(LAMPS));
    rmSync(file);
    const missing = { ok: false, error: { code: "index_missing", libraryId: LIB } };
    expect([run.replaceBook(NEW), run.removeBooks([3])]).toEqual([missing, missing]);
    expect(readdirSync(dirname(file))).not.toContain(basename(file));
    build();
    expect(run.replaceBook(NEW)).toEqual({ ok: false, error: { code: "index_busy", file } });
    expect(titles(open())).toEqual(["Lamps"]);
  });

  it("is the new one once it was built again", () => {
    build();
    const store = open();
    expect(titles(store)).toEqual(["Lamps"]);
    for (const path of [file, `${file}-wal`, `${file}-shm`]) rmSync(path, { force: true });
    const builder = open();
    builder.replaceBook(LIB, NEW);
    expect(titles(store)).toEqual(["Tides"]);
    // letting the old file go took nothing from the new one
    builder.replaceBook(LIB, LAMPS);
    expect(titles(open()).toSorted()).toEqual(["Lamps", "Tides"]);
  });
});

const nameOf = (libraryId: string) => basename(filesOf().pathOf(libraryId));

describe("the name of an Index file", () => {
  it("is a readable form of the Library ID and a hash of the raw one", () => {
    expect(nameOf("Programming_Books")).toMatch(/^Programming_Books-[\da-f]{12}\.sqlite$/);
    expect(nameOf("Книги 2027")).toMatch(/^Книги_2027-[\da-f]{12}\.sqlite$/);
  });

  it("differs for two Library IDs that a file system may take for one", () => {
    const names = ["Books", "books", "a:b", "a_b", "a/b", "a b", "a.b", "", "_"].map((id) => nameOf(id).toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });

  it("holds nothing a file system refuses or reads as a place", () => {
    for (const id of ["../../etc", String.raw`a/b\c`, ".hidden", "con.txt", 'x?*"<>|', "ж".repeat(400)]) {
      expect(nameOf(id)).toMatch(/^[\p{L}\p{M}\p{N}_-]+\.sqlite$/u);
      expect(Buffer.byteLength(nameOf(id))).toBeLessThanOrEqual(255);
      expect(dirname(filesOf().pathOf(id))).toBe(dirname(file));
    }
  });

  it("uses no name `index` in the Data directory, where the Old server has its own", () => {
    const parts = relative(dataDir, filesOf().pathOf("index")).split(sep);
    expect(parts.map((part) => part.toLowerCase())).not.toContain("index");
  });

  it("keeps two Libraries apart whose ids differ only in case", () => {
    const store = open();
    store.replaceBook("Books", LAMPS);
    store.replaceBook("books", indexedBook({ bookId: 3, title: "Tides", chunks: ["whale oil"] }));
    expect([titles(store, "Books"), titles(store, "books")]).toEqual([["Lamps"], ["Tides"]]);
    store.close();
    expect(readdirSync(dirname(file))).toHaveLength(2);
  });
});
