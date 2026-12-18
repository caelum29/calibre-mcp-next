// The recordings of a Book merge's file steps (#489): each holds what the live probe on Calibre 9.20
// found, so a re-recording that answers otherwise fails here before the contract does. A Format the Book
// has is replaced, a Data file of the same name is overwritten, a Data file goes into a folder of its own,
// a cover set on Book 9 is found with cover:true, and each write is refused (403) or over the limit (413).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { BOOK_FILE_WRITE_TARGETS, DATA_FILE_READ_TARGETS } from "./record-targets/book-file-writes.js";
import type { WriteTarget } from "./record-targets.js";
import { startReplayServer, type ReplayServer } from "./replay-server.js";

let server: ReplayServer;
beforeAll(async () => {
  server = await startReplayServer();
});
afterAll(async () => {
  await server.close();
});

/** Sends a target to the replay server as the recorder sent it to Calibre. */
async function send(write: WriteTarget): Promise<{ status: number; text: string }> {
  const init: RequestInit = { method: write.method };
  if (write.body && "json" in write.body) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(write.body.json);
  }
  const response = await fetch(new URL(write.target, server.url), init);
  return { status: response.status, text: await response.text() };
}

/** The `nth` target on `route` sent to `on` (local-write when absent). */
function targetOf(route: string, { nth = 0, on }: { nth?: number; on?: string } = {}): WriteTarget {
  const all = [...DATA_FILE_READ_TARGETS, ...BOOK_FILE_WRITE_TARGETS];
  const found = all.filter(
    ({ target, server: s }) => target.startsWith(route) && (s ?? "local-write") === (on ?? "local-write"),
  );
  const write = found.at(nth);
  if (!write) throw new Error(`no target ${route} #${nth} on ${on ?? "local-write"}`);
  return write;
}

const StoredBook = z.record(
  z.string(),
  z.object({ formats: z.array(z.string()), format_sizes: z.record(z.string(), z.number()) }),
);
const Uploaded = z.object({ error: z.string(), data_files: z.record(z.string(), z.object({ size: z.number() })) });

const formatsOf = async (write: WriteTarget) =>
  Object.values(StoredBook.parse(JSON.parse((await send(write)).text)))[0];
const dataFilesOf = async (write: WriteTarget) => Uploaded.parse(JSON.parse((await send(write)).text));

describe("a Format added through set-fields", () => {
  it("joins the Formats of a Book that lacked it, with the size Calibre stored", async () => {
    expect(await formatsOf(targetOf("/cdb/set-fields/10/"))).toEqual({
      formats: ["PDF", "EPUB"],
      format_sizes: { PDF: 1_972_769, EPUB: 5583 },
    });
  });

  // Book 3's EPUB was 378,479 bytes: the probe EPUB took its place
  it("replaces a Format the Book already has", async () => {
    expect(await formatsOf(targetOf("/cdb/set-fields/3/"))).toEqual({
      formats: ["EPUB"],
      format_sizes: { EPUB: 5583 },
    });
  });
});

describe("a Data file added through /data-files/upload", () => {
  it("is listed with the Book's Data files in the answer", async () => {
    expect(await dataFilesOf(targetOf("/data-files/upload/21/"))).toEqual({
      error: "",
      data_files: { "data/errata.txt": expect.objectContaining({ size: 39 }) },
    });
  });

  // Book 12's errata.txt was 111 bytes
  it("overwrites a Data file of the same name, saying nothing", async () => {
    expect(await dataFilesOf(targetOf("/data-files/upload/12/"))).toEqual({
      error: "",
      data_files: { "data/errata.txt": expect.objectContaining({ size: 39 }) },
    });
  });

  it("goes into a folder inside the data folder when its name has one", async () => {
    const { data_files: files } = await dataFilesOf(targetOf("/data-files/upload/12/", { nth: 1 }));
    expect(Object.keys(files)).toEqual(["data/errata.txt", "data/merge conflict/errata.txt"]);
  });
});

describe("a Data file read through /data-files/get", () => {
  it("is its bytes, read where Calibre refuses writes", async () => {
    const answer = await send(targetOf("/data-files/get/12/data%2Ferrata.txt", { on: "read-only" }));
    expect([answer.status, answer.text.length]).toEqual([200, 111]);
  });

  it("is a 404 naming the file when the Book has no such Data file", async () => {
    expect(await send(targetOf("/data-files/get/12/data%2Fnope.txt", { on: "read-only" }))).toEqual({
      status: 404,
      text: "No data file data/nope.txt in book 12 in library test-library",
    });
  });
});

describe("a cover set through set-fields", () => {
  it("is found with cover:true on Book 9, which had none", async () => {
    await send(targetOf("/cdb/set-fields/9/"));
    const found = await send(targetOf("/ajax/search/"));
    expect(z.object({ total_num: z.number() }).parse(JSON.parse(found.text)).total_num).toBe(1);
  });
});

describe("the file steps refused", () => {
  it.each(["/cdb/set-fields/21/", "/data-files/upload/8/", "/cdb/set-fields/4/"])(
    "%s is the anonymous 403 where local writes are refused",
    async (route) => {
      expect(await send(targetOf(route, { on: "read-only" }))).toEqual({
        status: 403,
        text: "Anonymous users are not allowed to make changes",
      });
    },
  );

  it.each(["/cdb/set-fields/9/", "/data-files/upload/9/"])("%s is the 413 of a body over the limit", async (route) => {
    expect(await send(targetOf(route, { on: "small-body-limit" }))).toEqual({
      status: 413,
      text: "The entity sent with the request exceeds the maximum allowed bytes (1048).",
    });
  });
});
