// The recorder's write session (ADR-0025): writes are recorded from a Content Server it starts on a
// fresh copy of the Test library, never on the Test library itself. A fake spawner stands in for
// calibre-server (CI has no Calibre); the copy, its temp directory and its clean-up are real.
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type ServerSpawner, withWriteSession } from "./write-session.js";

let root: string;
let source: string;
let tmpRoot: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "write-session-"));
  source = join(root, "assets", "test-library");
  tmpRoot = join(root, "tmp");
  mkdirSync(join(source, "Jane Austen"), { recursive: true });
  mkdirSync(tmpRoot);
  writeFileSync(join(source, "metadata.db"), "the source db");
  writeFileSync(join(source, "Jane Austen", "Pride.epub"), "book");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** A spawner that records how it was started and stopped, and fails to start when told to. */
function fakeSpawner(failure?: Error) {
  const calls = { args: [] as string[][], stops: 0 };
  const spawner: ServerSpawner = {
    start: (args) => {
      calls.args.push([...args]);
      if (failure) return Promise.reject(failure);
      return Promise.resolve({
        stop: () => {
          calls.stops += 1;
          return Promise.resolve();
        },
      });
    },
  };
  return { spawner, calls };
}

const sourceFiles = () => ({
  db: readFileSync(join(source, "metadata.db"), "utf8"),
  book: readFileSync(join(source, "Jane Austen", "Pride.epub"), "utf8"),
});

describe("the recorder's write session", () => {
  it("serves a copy named test-library in a fresh directory under tmp, with local writes", async () => {
    const { spawner, calls } = fakeSpawner();
    const base = await withWriteSession({ source, tmpRoot, port: 8095, spawner }, (url) => Promise.resolve(url));
    expect(base).toBe("http://127.0.0.1:8095");
    const args = calls.args[0] ?? [];
    expect(args).toEqual(
      expect.arrayContaining(["--enable-local-write", "--port", "8095", "--listen-on", "127.0.0.1"]),
    );
    const library = args.at(-1) ?? "";
    expect(library.startsWith(`${tmpRoot}/`)).toBe(true);
    expect(library).toMatch(/\/[^/]+\/test-library$/);
    expect(library).not.toBe(source);
  });

  it("records on the copy, so a write never reaches the Test library", async () => {
    const { spawner, calls } = fakeSpawner();
    const seen = await withWriteSession({ source, tmpRoot, port: 8095, spawner }, () => {
      const library = calls.args[0]?.at(-1) ?? "";
      const copied = readFileSync(join(library, "Jane Austen", "Pride.epub"), "utf8");
      writeFileSync(join(library, "metadata.db"), "written by a recorded write");
      return Promise.resolve(copied);
    });
    expect(seen).toBe("book");
    expect(sourceFiles()).toEqual({ db: "the source db", book: "book" });
  });

  // assets/test-library in a worktree is a link to the main checkout's library (pnpm worktree:setup)
  it("copies the Library a linked source points to, so a write never reaches it through the link", async () => {
    const link = join(root, "linked-test-library");
    symlinkSync(source, link);
    const { spawner, calls } = fakeSpawner();
    const linked = await withWriteSession({ source: link, tmpRoot, port: 8095, spawner }, () => {
      const library = calls.args[0]?.at(-1) ?? "";
      writeFileSync(join(library, "metadata.db"), "written by a recorded write");
      return Promise.resolve(lstatSync(library).isSymbolicLink());
    });
    expect(linked).toBe(false);
    expect(sourceFiles()).toEqual({ db: "the source db", book: "book" });
  });

  it("starts the server with the session's flags in place of local writes, the Library last", async () => {
    const { spawner, calls } = fakeSpawner();
    const flags = ["--disable-local-write", "--max-request-body-size", "0.001"];
    await withWriteSession({ source, tmpRoot, port: 8095, spawner, flags }, () => Promise.resolve());
    const args = calls.args[0] ?? [];
    expect(args.slice(-4, -1)).toEqual(flags);
    expect(args).not.toContain("--enable-local-write");
  });

  it("stops the server and deletes the copy after recording", async () => {
    const { spawner, calls } = fakeSpawner();
    await withWriteSession({ source, tmpRoot, port: 8095, spawner }, () => Promise.resolve());
    expect(calls.stops).toBe(1);
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it("deletes the copy and leaves the Test library unchanged when the server fails to start", async () => {
    const { spawner } = fakeSpawner(new Error("calibre-server: address in use"));
    const run = withWriteSession({ source, tmpRoot, port: 8095, spawner }, () => Promise.resolve());
    await expect(run).rejects.toThrow("address in use");
    expect(readdirSync(tmpRoot)).toEqual([]);
    expect(sourceFiles()).toEqual({ db: "the source db", book: "book" });
  });

  it("stops the server and deletes the copy when a recording fails", async () => {
    const { spawner, calls } = fakeSpawner();
    const run = withWriteSession({ source, tmpRoot, port: 8095, spawner }, () =>
      Promise.reject(new Error("set-fields answered 500")),
    );
    await expect(run).rejects.toThrow("set-fields answered 500");
    expect(calls.stops).toBe(1);
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it("refuses a source that is no Calibre library, before it copies or starts anything", async () => {
    const { spawner, calls } = fakeSpawner();
    const run = withWriteSession({ source: root, tmpRoot, port: 8095, spawner }, () => Promise.resolve());
    await expect(run).rejects.toThrow("metadata.db");
    expect(calls.args).toEqual([]);
    expect(readdirSync(tmpRoot)).toEqual([]);
  });
});
