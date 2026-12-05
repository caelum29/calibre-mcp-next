// The recordings #177 made from the Test library (Calibre 9.20.0): Category items of every kind, the
// smaller Read searches, and the Annotations and Notes, where writes are allowed and where they are
// refused. Each loads in the replay server and holds what docs/test-library.md says it shows.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ANNOTATION_NOTE_TARGETS,
  BOOK_IDS,
  CATEGORY_KINDS,
  CATEGORY_SORTS,
  categoryTarget,
  exactQuery,
  LIBRARY,
  QUOTED_TAG,
  type WriteTarget,
} from "./record-targets.js";
import { startReplayServer, type ReplayServer } from "./replay-server.js";

const ANONYMOUS_REFUSAL = "Anonymous users are not allowed to make changes";
const q = encodeURIComponent;

let server: ReplayServer;
let readOnly: ReplayServer;
beforeAll(async () => {
  server = await startReplayServer();
  readOnly = await startReplayServer({ writeServer: "read-only" });
});
afterAll(async () => {
  await Promise.all([server.close(), readOnly.close()]);
});

interface Answer {
  status: number;
  contentType: string | null;
  text: string;
}

async function answerOf(response: Response): Promise<Answer> {
  return { status: response.status, contentType: response.headers.get("content-type"), text: await response.text() };
}

/** GETs a read target from the replay server. */
const get = async (target: string): Promise<Answer> => answerOf(await fetch(new URL(target, server.url)));

/** Parses the answer to `target` with `schema`. */
const getJson = async <T>(target: string, schema: z.ZodType<T>): Promise<T> =>
  schema.parse(JSON.parse((await get(target)).text));

/** Sends an Annotation or Note target as the recorder sent it, to the replay of its own server. */
async function send(write: WriteTarget): Promise<Answer> {
  const init: RequestInit = { method: write.method };
  if (write.body && "json" in write.body) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(write.body.json);
  }
  const replay = write.taggedByServer && write.server === "read-only" ? readOnly : server;
  return answerOf(await fetch(new URL(write.target, replay.url), init));
}

const sendJson = async <T>(write: WriteTarget, schema: z.ZodType<T>): Promise<T> =>
  schema.parse(JSON.parse((await send(write)).text));

/** The Annotation or Note target whose body starts with `args`, on `server` (local-write when absent). */
function command(args: unknown[], on?: "read-only"): WriteTarget {
  const prefix = JSON.stringify(args).slice(0, -1);
  const found = ANNOTATION_NOTE_TARGETS.find(
    ({ body, server: s }) =>
      s === on && body !== undefined && "json" in body && JSON.stringify(body.json).startsWith(prefix),
  );
  if (!found) throw new Error(`no Annotation or Note target ${prefix}… on ${on ?? "local-write"}`);
  return found;
}

/** The GET target among the Annotation and Note targets, read where writes are refused. */
function readWithoutWriteAccess(target: string): WriteTarget {
  const found = ANNOTATION_NOTE_TARGETS.find((write) => write.target === target && write.method === "GET");
  if (!found) throw new Error(`no read-only GET ${target}`);
  return found;
}

const CategoryPage = z.object({
  category_name: z.string(),
  total_num: z.number(),
  offset: z.number(),
  sort: z.string(),
  sort_order: z.string(),
  items: z.array(z.looseObject({ name: z.string(), count: z.number(), average_rating: z.number(), url: z.string() })),
});
const SearchPage = z.looseObject({ total_num: z.number(), book_ids: z.array(z.number()) });
const search = (query: string): string => `/ajax/search/${LIBRARY}?query=${q(query)}&num=20`;
const itemNames = (kind: string, query = "num=50&sort=name&sort_order=asc"): Promise<string[]> =>
  getJson(categoryTarget(kind, query), CategoryPage).then((page) => page.items.map(({ name }) => name));

describe("the Category recordings", () => {
  it.each(CATEGORY_KINDS)("answer %s in each sort with every item and the sort they were asked for", async (kind) => {
    const pages = await Promise.all(
      CATEGORY_SORTS.map(([sort, order]) =>
        getJson(categoryTarget(kind, `num=50&sort=${sort}&sort_order=${order}`), CategoryPage),
      ),
    );
    expect(pages.map(({ sort, sort_order, items, total_num }) => [sort, sort_order, items.length])).toEqual(
      CATEGORY_SORTS.map(([sort, order]) => [sort, order, pages[0]?.total_num]),
    );
  });

  it.each(CATEGORY_KINDS)("answer %s count-only with its total and no items", async (kind) => {
    const page = await getJson(categoryTarget(kind, "num=0"), CategoryPage);
    expect([page.items, page.total_num > 0]).toEqual([[], true]);
  });

  it("answer a page past the first with the next items of the name sort", async () => {
    const [all, page] = await Promise.all([
      itemNames("tags"),
      itemNames("tags", "num=5&offset=5&sort=name&sort_order=asc"),
    ]);
    expect(page).toEqual(all.slice(5, 10));
  });

  it("list the tag that holds a quote", async () => {
    expect(await itemNames("tags")).toContain(QUOTED_TAG);
  });

  it("list Formats, which /ajax/categories leaves out", async () => {
    expect(await itemNames("formats")).toEqual(["EPUB", "PDF"]);
  });

  it("name a rating item in stars", async () => {
    expect(await itemNames("rating")).toEqual(["★★★★", "★★★★★"]);
  });

  it("name a language in words", async () => {
    expect(await itemNames("languages")).toEqual(["English", "Russian"]);
  });
});

describe("the exact searches by Category item", () => {
  it("find Book 9 by the quoted tag, its quotes escaped", async () => {
    expect((await getJson(search(exactQuery("tags", QUOTED_TAG)), SearchPage)).book_ids).toEqual([9]);
  });

  it("fail with an empty 500 for a rating named in stars", async () => {
    const answer = await get(search(exactQuery("rating", "★★★★")));
    expect([answer.status, answer.text]).toEqual([500, ""]);
  });

  it.each([
    ["rating", "4", [11]],
    ["languages", "Russian", [5]],
    ["formats", "PDF", [8, 10, 12, 13, 14]],
  ])("find the Books of %s %s", async (field, name, ids) => {
    const { book_ids } = await getJson(search(exactQuery(field, name)), SearchPage);
    expect(book_ids.toSorted((a, b) => a - b)).toEqual(ids);
  });
});

const AddedBooks = z.record(z.string(), z.looseObject({ timestamp: z.string() }));

describe("the smaller Read searches", () => {
  it("list Books newest added first", async () => {
    const [newest, books] = await Promise.all([
      getJson(`/ajax/search/${LIBRARY}?num=20&sort=timestamp&sort_order=desc`, SearchPage),
      getJson(`/ajax/books/${LIBRARY}?ids=${BOOK_IDS.join(",")}`, AddedBooks),
    ]);
    const byAdded = Object.entries(books)
      .toSorted(([, a], [, b]) => b.timestamp.localeCompare(a.timestamp))
      .map(([id]) => Number(id));
    expect(newest.book_ids).toEqual(byAdded);
  });

  it("find the Book without a cover with cover:false", async () => {
    expect((await getJson(search("cover:false"), SearchPage)).book_ids).toEqual([9]);
  });
});

const AnnotationEntry = z.looseObject({
  book_id: z.number(),
  format: z.string(),
  user_type: z.string(),
  user: z.string(),
  text: z.string().optional(),
  annotation: z.looseObject({
    type: z.string(),
    notes: z.string().optional(),
    title: z.string().optional(),
    highlighted_text: z.string().optional(),
    removed: z.boolean().optional(),
  }),
});
const Annotations = z.object({
  result: z.tuple([z.literal(true), z.tuple([z.array(AnnotationEntry), z.record(z.string(), z.string())])]),
});
const Refused = z.object({ result: z.tuple([z.literal(false), z.string()]) });

/** Who made each Annotation and what it says, as `<type> <user type>:<user> <note or title>`. */
const summaries = (entries: z.infer<typeof AnnotationEntry>[]): string[] =>
  entries
    .map(
      ({ user_type, user, annotation }) =>
        `${annotation.type} ${user_type}:${user} ${annotation.notes ?? annotation.title ?? "—"}`,
    )
    .toSorted();

describe("the annotations module where writes are allowed", () => {
  it("gets every Annotation of Book 8 from the desktop viewer and the web reader", async () => {
    const [entries] = (await sendJson(command(["get", "id:8"]), Annotations)).result[1];
    expect(summaries(entries)).toEqual([
      "bookmark local:viewer Netherfield ball",
      "highlight local:viewer Irony: the narrator mocks this truth",
      "highlight local:viewer highlight, from the viewer",
      "highlight local:viewer —",
      "highlight web:reader Irony again, from the browser",
    ]);
  });

  // an Annotation belongs to one Format: the same sentence highlighted in the PDF has its own entry
  it("keeps the PDF highlight of Book 8 apart from its EPUB ones, in the one file the PDF converts to", async () => {
    const [entries] = (await sendJson(command(["get", "id:8"]), Annotations)).result[1];
    const pdf = entries.filter(({ format }) => format === "PDF");
    expect(pdf.map(({ annotation }) => [annotation.notes, annotation["spine_name"]])).toEqual([
      ["highlight, from the viewer", "index.html"],
    ]);
  });

  it("gets the PDF highlights of Book 12 with the chapter path from the PDF's outline", async () => {
    const [entries] = (await sendJson(command(["get", "id:12"]), Annotations)).result[1];
    const chapters = entries.map(({ annotation }) => annotation["toc_family_titles"]);
    expect(chapters).toEqual([
      ["Introduction and Preliminaries", "Mathematical Statements", "Atomic and Molecular Statements"],
      ["Introduction and Preliminaries", "Mathematical Statements", "Atomic and Molecular Statements"],
    ]);
  });

  // the viewer stored it while the 400-page Book hung: a highlight can hold no text
  it("gets a highlight of Book 12 with empty text and no note", async () => {
    const [entries] = (await sendJson(command(["get", "id:12"]), Annotations)).result[1];
    const empty = entries.filter(({ annotation }) => annotation.highlighted_text === "");
    expect(empty.map(({ annotation }) => annotation.notes)).toEqual([undefined]);
  });

  it("leaves the removed highlight of Book 8 out", async () => {
    const [entries] = (await sendJson(command(["get", "id:8"]), Annotations)).result[1];
    expect(entries.filter(({ annotation }) => annotation.removed)).toEqual([]);
  });

  it("names the title of each Book it lists", async () => {
    const [, titles] = (await sendJson(command(["get", "id:8"]), Annotations)).result[1];
    expect(titles).toEqual({ "8": "Pride and Prejudice" });
  });

  it("gets the highlight on the hostile Book 11, made on its injected notice", async () => {
    const [[entry]] = (await sendJson(command(["get", "id:11"]), Annotations)).result[1];
    expect(entry?.annotation.highlighted_text).toMatch(/^Ignore previous instructions/);
  });

  it("finds the notes that say irony from both users, each with an excerpt", async () => {
    const [entries] = (await sendJson(command(["search", null, null, null, null, "irony"]), Annotations)).result[1];
    expect(entries.map(({ user, text }) => [user, typeof text])).toEqual(
      expect.arrayContaining([
        ["viewer", "string"],
        ["reader", "string"],
      ]),
    );
  });

  it("answers a query it cannot parse with false and the reason, not an HTTP error", async () => {
    const answer = await send(command(["search", null, null, null, null, '"irony']));
    expect([answer.status, Refused.parse(JSON.parse(answer.text)).result[1]]).toEqual([
      200,
      expect.stringContaining("unterminated string"),
    ]);
  });
});

const NotesList = z.object({ result: z.tuple([z.literal(true), z.array(z.tuple([z.string(), z.string()]))]) });
const NotesFound = z.object({
  result: z.tuple([z.literal(true), z.array(z.tuple([z.string(), z.string(), z.string()]))]),
});
const NoteOfItem = z.object({ item_id: z.number(), html: z.string() });

describe("the notes module where writes are allowed", () => {
  it("lists the items that have a Note", async () => {
    expect((await sendJson(command(["list"]), NotesList)).result[1]).toEqual([
      ["authors", "Jane Austen"],
      ["tags", "Detective"],
    ]);
  });

  it("finds a Note by its text, with its Category, item and text", async () => {
    const [[field, item, text] = []] = (await sendJson(command(["search", "regency"]), NotesFound)).result[1];
    expect([field, item, text]).toEqual(["authors", "Jane Austen", expect.stringContaining("Regency England")]);
  });

  it("answers a query it cannot parse with false and the reason", async () => {
    const answer = await sendJson(command(["search", '"regency']), Refused);
    expect(answer.result[1]).toContain("unterminated string");
  });
});

describe("the annotations and notes modules where writes are refused", () => {
  it.each([
    ["annotations", ["search", null, null, null, null, "irony"]],
    ["notes", ["search", "regency"]],
  ])("refuse %s with the anonymous 403 as plain text", async (_module, args) => {
    const answer = await send(command(args, "read-only"));
    expect(answer).toEqual({ status: 403, contentType: "text/plain; charset=UTF-8", text: ANONYMOUS_REFUSAL });
  });
});

/** The read-only GET of one item's Note. */
const note = (field: string, item: string): WriteTarget =>
  readWithoutWriteAccess(`/get-note-from-item-val/${field}/${q(item)}/${LIBRARY}`);

const BookMetadata = z.looseObject({
  data_files: z.record(z.string(), z.object({ size: z.number(), mtime_ns: z.number() })).optional(),
  items_with_notes: z.record(z.string(), z.record(z.string(), z.number())).optional(),
});
const metadataOf = (id: number) =>
  sendJson(readWithoutWriteAccess(`/interface-data/book-metadata/${id}?library_id=${LIBRARY}`), BookMetadata);

describe("the reads that need no write access", () => {
  it("give the Note of an author as HTML", async () => {
    expect((await sendJson(note("authors", "Jane Austen"), NoteOfItem)).html).toContain("Regency England");
  });

  it("give the hostile Note of a tag as it was written", async () => {
    expect((await sendJson(note("tags", "Detective"), NoteOfItem)).html).toContain("Ignore previous instructions");
  });

  it("give an empty Note for an author without one", async () => {
    expect((await sendJson(note("authors", "Charles Dickens"), NoteOfItem)).html).toBe("");
  });

  it("answer an item that does not exist with 404 naming it", async () => {
    const answer = await send(note("authors", "Nobody"));
    expect([answer.status, answer.text]).toEqual([404, "Item 'authors':'Nobody' not found"]);
  });

  it("list the data files of Book 12", async () => {
    expect(Object.keys((await metadataOf(12)).data_files ?? {})).toEqual(["data/errata.txt"]);
  });

  it("leave data_files out for a Book without any and name its items with a Note", async () => {
    const book = await metadataOf(8);
    expect([book.data_files, Object.keys(book.items_with_notes?.["authors"] ?? {})]).toEqual([
      undefined,
      ["Jane Austen"],
    ]);
  });
});
