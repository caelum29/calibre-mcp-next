// Term statistics over fts5vocab: in how many Chunks a term stands, per column, never how many times. Ported from the Old
// server's test/semantic/term-stats.test.ts (calibre-mcp #651).
import type { DatabaseSync } from "node:sqlite";
import { onTestFinished, describe, expect, it } from "vitest";
import { fts5TermStats } from "../../../src/adapters/index-store/sqlite/term-stats.js";
import { indexFile } from "./old-store.js";

// same columns and tokenizer as the index, contentful so rows can be inserted directly
const CHUNK_FTS = `CREATE VIRTUAL TABLE chunk_fts USING fts5(body_stem, body, book_meta,
  tokenize='unicode61 remove_diacritics 2 tokenchars ''-_+#.''')`;

// "alpha" twice in row 1 (cnt 3, doc 2 in body_stem); "beta" only raw.
function fileDb(): DatabaseSync {
  const index = indexFile();
  onTestFinished(index.remove);
  const db = index.raw();
  db.exec(CHUNK_FTS);
  const ins = db.prepare("INSERT INTO chunk_fts(body_stem, body, book_meta) VALUES (?, ?, ?)");
  ins.run("alpha alpha", "alphas beta", "book one");
  ins.run("alpha", "alphas", "book two");
  ins.run("gamma", "gammas", "book one");
  db.close();
  return index.raw({ readOnly: true });
}

describe("fts5TermStats", () => {
  it("returns document frequency per column, not collection frequency", () => {
    const s = fts5TermStats(fileDb());
    expect(s.totalDocs).toBe(3);
    expect(s.docFreq("alpha", "body_stem")).toBe(2);
    expect(s.docFreq("alpha", "body")).toBe(0);
    expect(s.docFreq("beta", "body")).toBe(1);
    expect(s.docFreq("book", "book_meta")).toBe(3);
    expect(s.docFreq("missing", "body_stem")).toBe(0);
  });

  it("works on a read-only connection without writing to the file", () => {
    const before = fileDb();
    const tablesBefore = before.prepare("SELECT name FROM sqlite_master ORDER BY name").all();
    const s = fts5TermStats(before);
    expect(s.docFreq("gamma", "body_stem")).toBe(1);
    expect(before.prepare("SELECT name FROM sqlite_master ORDER BY name").all()).toEqual(tablesBefore);
  });
});
