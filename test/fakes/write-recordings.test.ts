// The write recordings #31 made on copies of the Test library (ADR-0025): the replay server answers
// every write target with its own recording, and each recording holds what the live probe found:
// the stored Book, a duplicate, the trash after a delete, a refused write and a 413. #223 adds the
// Write access probe, one request recorded on two servers, each answered by its own server's replay;
// #360 adds the authors renamed with `items`, #370 a merge of authors on the Books a search finds;
// #177's Annotation and Note reads go through the same servers (category-annotation-note-recordings.test.ts);
// #634 adds what set-fields does with `author_sort`, on a server of its own.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  BOOK_IDS,
  LONG_AUTHOR_SORT,
  recordingFileName,
  type WriteServer,
  WRITE_TARGETS,
  type WriteTarget,
  writeRecordingName,
} from "./record-targets.js";
import { COMMENT_CASES, COMMENT_COLUMNS, FIRST_JOB, FIRST_PROBE_BOOK } from "./record-targets/comments.js";
import { WRITE_ACCESS_PROBE } from "./record-targets.js";
import { WRITE_SERVER_FLAGS } from "./record-targets.js";
import { startReplayServer, type ReplayServer } from "./replay-server.js";

// one Book per case of each column (#514)
const PROBE_CASES = COMMENT_COLUMNS.flatMap(() => COMMENT_CASES);

const FIXTURES = join(import.meta.dirname, "..", "fixtures", "content-server");
const ANONYMOUS_REFUSAL = "Anonymous users are not allowed to make changes";

let server: ReplayServer;
// a request recorded on two servers (taggedByServer) is answered by the replay of its own server
let readOnly: ReplayServer;
// #712: Book 10's PDF after a metadata edit, recorded on the book-edit server
let bookEdit: ReplayServer;
// #1020: the expressions Calibre 9.22 refuses with a reason
let calibre922: ReplayServer;
beforeAll(async () => {
  server = await startReplayServer();
  readOnly = await startReplayServer({ writeServer: "read-only" });
  bookEdit = await startReplayServer({ writeServer: "book-edit" });
  calibre922 = await startReplayServer({ writeServer: "calibre-9-22" });
});
afterAll(async () => {
  await Promise.all([server.close(), readOnly.close(), bookEdit.close(), calibre922.close()]);
});

function replayOf(write: WriteTarget): ReplayServer {
  if (!write.taggedByServer) return server;
  if (write.server === "read-only") return readOnly;
  if (write.server === "calibre-9-22") return calibre922;
  return write.server === "book-edit" ? bookEdit : server;
}

/** The write targets on `route` sent to the server `on`, in the recorder's order. */
const writesTo = (route: string, on: WriteServer = "local-write"): WriteTarget[] =>
  WRITE_TARGETS.filter(({ target, server: s = "local-write" }) => target.startsWith(route) && s === on);

/** The `nth` write target on `route` sent to `on`; a test without it fails here, by name. */
function writeTo(route: string, { nth = 0, on }: { nth?: number; on?: WriteServer } = {}): WriteTarget {
  const write = writesTo(route, on).at(nth);
  if (!write) throw new Error(`no write target ${route} #${nth} on the ${on ?? "local-write"} server`);
  return write;
}

const recordingText = (write: WriteTarget): string =>
  readFileSync(join(FIXTURES, `${writeRecordingName(write)}.json`), "utf8");

/** The parts of a recording these tests read; the replay checks the rest. */
const StoredWrite = z.looseObject({ status: z.number(), request: z.unknown().optional() });

const recordingOf = (write: WriteTarget): z.infer<typeof StoredWrite> =>
  StoredWrite.parse(JSON.parse(recordingText(write)));

// what `calibredb trash list` answers over /cdb/cmd: [ok, [Book entries, Format entries]], each
// entry starting with the Book's id, title and author
const TrashList = z.object({
  result: z.tuple([z.boolean(), z.tuple([z.array(z.array(z.unknown())), z.array(z.unknown())])]),
});

interface Answer {
  status: number;
  headers: Headers;
  text: string;
}

/** Sends a write target to the replay server as the recorder sent it to Calibre. */
async function send(write: WriteTarget): Promise<Answer> {
  const init: RequestInit = { method: write.method };
  // a byte-range GET of a Format (#712)
  if (write.range !== undefined) init.headers = { range: write.range };
  if (write.body && "json" in write.body) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(write.body.json);
  } else if (write.body) {
    init.headers = { "content-type": "application/octet-stream" };
    init.body = new Uint8Array(write.body.bytes);
  }
  const response = await fetch(new URL(write.target, replayOf(write).url), init);
  return { status: response.status, headers: response.headers, text: await response.text() };
}

/** The answer to a write target, parsed as JSON. */
const jsonOf = async (write: WriteTarget): Promise<z.core.util.JSONType> =>
  z.json().parse(JSON.parse((await send(write)).text));

describe("the write targets", () => {
  it("send set-fields, add-book, delete-books, a trash listing, the Write access probe, items, annotations and notes to the local-write server", () => {
    const routes = writesTo("/cdb/").map(({ target }) => target.split("/").slice(2, 4).join("/"));
    expect(new Set(routes)).toEqual(
      new Set([
        "set-fields/3",
        "add-book/1",
        "add-book/2",
        "delete-books/22",
        "delete-books/99",
        "cmd/trash",
        "set-fields/10",
        "set-fields/5",
        "set-fields/13",
        "set-fields/14",
        "set-fields/17",
        "set-fields/18",
        // #489: a cover set on Book 9, which has none
        "set-fields/9",
        "cmd/set_metadata",
        "cmd/items",
        "cmd/annotations",
        "cmd/notes",
        "cmd/saved_searches",
        "cmd/virtual_libraries",
        // #514: a Book added and a Comments value written to it, for each case of each column
        ...PROBE_CASES.map((_, index) => `add-book/${FIRST_JOB + index}`),
        ...PROBE_CASES.map((_, index) => `set-fields/${FIRST_PROBE_BOOK + index}`),
      ]),
    );
  });

  it("are each answered by their own recording", async () => {
    // one at a time: macOS refuses connections past 128 waiting ones, which the targets outgrew (#514)
    const statuses: number[] = [];
    for (const write of WRITE_TARGETS) statuses.push((await send(write)).status);
    expect(statuses).toEqual(WRITE_TARGETS.map((write) => recordingOf(write).status));
  });
});

// #1020: the tag promises a version, which only the answers of its commands name
describe("the calibre-9-22 server", () => {
  it("was recorded on Calibre 9.22", async () => {
    const answers = await Promise.all(writesTo("/cdb/cmd/", "calibre-9-22").map(send));
    expect(answers.map(({ headers }) => headers.get("server"))).toEqual(["calibre 9.22.0", "calibre 9.22.0"]);
  });
});

describe("a Committed write", () => {
  it("set-fields answers with the stored Book, its tags holding probe", async () => {
    const answer = await jsonOf(writeTo("/cdb/set-fields/"));
    expect(answer).toMatchObject({ "3": { tags: expect.arrayContaining(["probe"]) } });
  });

  it("keeps the set-fields request body in its recording", () => {
    const setFields = writeTo("/cdb/set-fields/");
    expect(recordingOf(setFields).request).toEqual(setFields.body);
  });

  it("names the Calibre version in the Server header", async () => {
    const answer = await send(writeTo("/cdb/set-fields/"));
    expect(answer.headers.get("server")).toBe("calibre 9.20.0");
  });

  it("add-book answers a new EPUB with the new Book's id", async () => {
    const answer = await jsonOf(writeTo("/cdb/add-book/"));
    expect(answer).toMatchObject({ book_id: 22, title: "Write Probe", authors: ["Probe Author"] });
  });

  // add_duplicates is `n`: Calibre adds nothing and names the Books it matched
  it("add-book answers the same EPUB again with its duplicates and no book_id", async () => {
    const answer = await jsonOf(writeTo("/cdb/add-book/", { nth: 1 }));
    expect(answer).toMatchObject({ duplicates: [{ title: "Write Probe", authors: ["Probe Author"] }] });
    expect(answer).not.toHaveProperty("book_id");
  });

  it("delete-books answers an empty object", async () => {
    expect(await jsonOf(writeTo("/cdb/delete-books/"))).toEqual({});
  });

  it("leaves the deleted Book in Calibre's trash", async () => {
    const listed = TrashList.parse(await jsonOf(writeTo("/cdb/cmd/trash/")));
    expect(listed.result[1][0].map((entry) => entry.slice(0, 3))).toContainEqual([22, "Write Probe", "Probe Author"]);
  });

  it("delete-books answers an empty object for a Book that does not exist, too", async () => {
    expect(await jsonOf(writeTo("/cdb/delete-books/", { nth: 1 }))).toEqual({});
  });
});

describe("a write refused for lack of write access", () => {
  it("is a 403 with Calibre's reason as plain text", async () => {
    const answer = await send(writeTo("/cdb/set-fields/", { on: "read-only" }));
    expect([answer.status, answer.headers.get("content-type"), answer.text]).toEqual([
      403,
      "text/plain; charset=UTF-8",
      ANONYMOUS_REFUSAL,
    ]);
  });

  // ADR-0024: saved searches, notes, annotations and the trash need write access even to read
  it("is the same 403 for a /cdb/cmd module that needs write access to read", async () => {
    const answer = await send(writeTo("/cdb/cmd/saved_searches/", { on: "read-only" }));
    expect([answer.status, answer.text]).toEqual([403, ANONYMOUS_REFUSAL]);
  });

  it("keeps no credentials in any write recording", () => {
    const text = WRITE_TARGETS.map(recordingText).join("\n");
    expect(text).not.toMatch(/authorization|cookie|password/i);
  });
});

// #223: Calibre checks write access before it reads the module version, so the probe changes nothing
describe("the Write access probe", () => {
  it("is a 404 naming the missing module version where local writes are allowed", async () => {
    const answer = await send(writeTo(WRITE_ACCESS_PROBE));
    expect([answer.status, answer.text]).toEqual([
      404,
      "The module set_metadata is not available in version: 999.Make sure the version of calibre used for the server and calibredb match",
    ]);
  });

  it("is the anonymous 403 where local writes are refused", async () => {
    const answer = await send(writeTo(WRITE_ACCESS_PROBE, { on: "read-only" }));
    expect([answer.status, answer.text]).toEqual([403, ANONYMOUS_REFUSAL]);
  });

  it("sends no body to either server", () => {
    const probes = [...writesTo(WRITE_ACCESS_PROBE), ...writesTo(WRITE_ACCESS_PROBE, "read-only")];
    expect(probes.map((probe) => probe.body)).toEqual([undefined, undefined]);
  });
});

const BooksRead = z.record(
  z.string(),
  z.looseObject({ authors: z.array(z.string()), author_sort: z.string(), last_modified: z.string() }),
);

/** The Books a recorded GET of `ids` answered with, by id. */
async function booksRead(ids: string): Promise<z.infer<typeof BooksRead>> {
  const read = WRITE_TARGETS.find(({ target }) => target === `/ajax/books/test-library?ids=${ids}`);
  if (!read) throw new Error(`no write target reads the Books ${ids}`);
  return BooksRead.parse(await jsonOf(read));
}

/** When each Book of the Test library was last modified, as the read recording of all Books has it. */
function libraryModified(): Record<string, string> {
  const name = recordingFileName(`/ajax/books/test-library?ids=${BOOK_IDS.join(",")}`);
  const { json } = z
    .object({ json: BooksRead })
    .parse(JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8")));
  return Object.fromEntries(Object.entries(json).map(([id, book]) => [id, book.last_modified]));
}

/** When each Book of a recorded GET was last modified, by id. */
async function modifiedIn(ids: string): Promise<Record<string, string>> {
  const books = await booksRead(ids);
  return Object.fromEntries(Object.entries(books).map(([id, book]) => [id, book.last_modified]));
}

// #240: `items` gives a new last_modified to every Book it changes, so a Confirmation that bound it
// would break on an unrelated edit (ADR-0037 binds the ids alone)
describe("the Books read after a Category item change", () => {
  // each copy is made after the Library's own last change, so a Book the change reached is newer
  // than the read recording has it (#397 re-recorded on the day the custom columns were added)
  it.each([
    ["a rename", "12,13,14,15"],
    ["a remove", "12,13,14"],
    ["a change of case whose search found only Book 12", "12,13"],
    ["a change of case", "4"],
  ])("are all modified by %s", async (_change, ids) => {
    const modified = await modifiedIn(ids);
    const own = libraryModified();
    expect(Object.keys(modified).filter((id) => Date.parse(modified[id]!) <= Date.parse(own[id]!))).toEqual([]);
  });

  it.each([
    ["a merge", "9,11", ["9"]],
    ["a rename with a search", "7,8", ["7"]],
    ["a rename in #shelf", "3,10,11", ["3", "10"]],
    ["a merge in another case", "4,8", ["8"]],
  ])("are modified by %s only when it changed them", async (_change, ids, changed) => {
    const modified = await modifiedIn(ids);
    const newest = Object.values(modified).toSorted().at(-1);
    expect(Object.keys(modified).filter((id) => modified[id] === newest)).toEqual(changed);
  });
});

/** The `items` write target that renames `author`, on the Books `query` finds. */
function renameOf(author: string, query: string | null): WriteTarget {
  const args = JSON.stringify([author]);
  const found = writesTo("/cdb/cmd/items/").find(({ body }) => {
    const json = body && "json" in body ? JSON.stringify(body.json) : "";
    return json.startsWith(`["rename","authors",${args}`) && json.endsWith(`,${JSON.stringify(query)}]`);
  });
  if (!found) throw new Error(`no items target renames the author ${author} with the search ${query}`);
  return found;
}

// #360: what #276 builds on. Calibre recomputes author_sort, and a hand-set one is lost: Book 5 had
// "Pushkin, Aleksandr Sergeevich" and Book 4 had "Hamilton, Alexander" (docs/research/write-path.md).
describe("an author renamed with items", () => {
  // Calibre counts the Books its search found, so a change of case that reaches two counts one
  it.each([
    { title: "the first author", author: "Александр Пушкин", query: null, changed: 1 },
    // Books 14, 17 and 18 (#488) have Julie Sussman
    { title: "an author into one its Book also has", author: "Julie Sussman", query: null, changed: 3 },
    { title: "a later author", author: "James Madison", query: null, changed: 1 },
    { title: "a change of case, with a search", author: "Arthur Conan Doyle", query: "id:3", changed: 1 },
    { title: "an author on some of the Books that carry it", author: "arthur conan doyle", query: "id:10", changed: 1 },
  ])("answers the changed Books for $title", async ({ author, query, changed }) => {
    expect(await jsonOf(renameOf(author, query))).toEqual({ result: [true, changed] });
  });

  // a merge into an author the Book already has drops one entry, and the first author changes
  it.each([
    { change: "the first author", ids: "5,8", id: "5", authors: ["Alexander Pushkin"], sort: "Pushkin, Alexander" },
    {
      change: "a later author",
      ids: "4,14",
      id: "4",
      authors: ["Alexander Hamilton", "John Jay", "J. Madison"],
      sort: "Hamilton, Alexander & Jay, John & Madison, J.",
    },
    {
      change: "an author into one its Book also has",
      ids: "13,14",
      id: "14",
      authors: ["Gerald Jay Sussman", "Harold Abelson"],
      sort: "Sussman, Gerald Jay & Abelson, Harold",
    },
    { change: "an author on some Books", ids: "3,7,10", id: "10", authors: ["A. C. Doyle"], sort: "Doyle, A. C." },
  ])("recomputes author_sort after renaming $change", async ({ ids, id, authors, sort }) => {
    expect((await booksRead(ids))[id]).toMatchObject({ authors, author_sort: sort });
  });

  // the read after Book 4's rename comes before the merge
  it("reads Book 14 as Abelson, Sussman, Sussman before the merge", async () => {
    const before = ["Harold Abelson", "Gerald Jay Sussman", "Julie Sussman"];
    expect((await booksRead("4,14"))["14"]).toMatchObject({ authors: before });
  });

  it("keeps last_modified of a Book a later rename did not reach", async () => {
    const [first, respelled, split] = await Promise.all(["5,8", "3,8,10", "3,7,10"].map(booksRead));
    // a missing Book must fail here, not compare undefined with undefined
    expect(first?.["8"]?.last_modified).toEqual(expect.any(String));
    expect(respelled?.["8"]?.last_modified).toBe(first?.["8"]?.last_modified);
    expect(respelled?.["3"]?.last_modified).toEqual(expect.any(String));
    expect(split?.["3"]?.last_modified).toBe(respelled?.["3"]?.last_modified);
  });

  it("leaves the Books a split did not find with the old author", async () => {
    expect((await booksRead("3,7,10"))["3"]).toMatchObject({ authors: ["arthur conan doyle"] });
  });

  it("reaches every Book with a change of case, though its search found only Book 3", async () => {
    const books = await booksRead("3,8,10");
    const respelled = { authors: ["arthur conan doyle"], author_sort: "doyle, arthur conan" };
    expect(books).toMatchObject({ "3": respelled, "10": respelled, "8": { authors: ["Jane Austen"] } });
  });

  it.each([
    ["the first author", "5,8", ["5"]],
    ["a later author", "4,14", ["4"]],
    ["a merge", "13,14", ["14"]],
    ["a change of case", "3,8,10", ["3", "10"]],
    ["a split", "3,7,10", ["10"]],
  ])("moves last_modified only of the Books that %s changed", async (_change, ids, changed) => {
    const books = await booksRead(ids);
    const newest = Object.values(books)
      .map((book) => book.last_modified)
      .toSorted()
      .at(-1);
    expect(Object.keys(books).filter((id) => books[id]?.last_modified === newest)).toEqual(changed);
  });
});

// #370: a merge whose search leaves Book 13 with the merged author. Calibre writes the found Book through
// set_field, not rename_items, so the author order is not the one a merge without a search gives.
describe("an author merged on the Books a search finds", () => {
  // the second search also finds Books 17 and 18 (#488), which the story gave Julie Sussman back
  it.each([
    { query: "id:14", changed: 1 },
    { query: 'authors:"=Gerald Jay Sussman"', changed: 3 },
  ])("answers the changed Books for the search $query", async ({ query, changed }) => {
    expect(await jsonOf(renameOf("Julie Sussman", query))).toEqual({ result: [true, changed] });
  });

  it.each([
    { order: "the target before the merged author", ids: "13,14,15" },
    { order: "the merged author before the target", ids: "11,13,14" },
  ])("keeps the target at the earlier place with $order, recomputing author_sort", async ({ ids }) => {
    const sicp = {
      authors: ["Harold Abelson", "Gerald Jay Sussman"],
      author_sort: "Abelson, Harold & Sussman, Gerald Jay",
    };
    expect((await booksRead(ids))["14"]).toMatchObject(sicp);
  });

  it.each(["13,14,15", "11,13,14"])(
    "leaves Book 13, which the search did not find, with the merged author (%s)",
    async (ids) => {
      const authors = ["Mine Çetinkaya-Rundel", "Johanna Hardin", "Julie Sussman"];
      expect((await booksRead(ids))["13"]).toMatchObject({ authors });
    },
  );

  it.each(["13,14,15", "11,13,14"])("moves last_modified of Book 14 last (%s)", async (ids) => {
    const books = await booksRead(ids);
    const newest = Object.values(books)
      .map((book) => book.last_modified)
      .toSorted()
      .at(-1);
    expect(Object.keys(books).filter((id) => books[id]?.last_modified === newest)).toEqual(["14"]);
  });
});

const SortedBook = z.looseObject({
  authors: z.array(z.string()),
  author_sort: z.string(),
  last_modified: z.string(),
  format_metadata: z.record(z.string(), z.looseObject({ path: z.string() })),
});

const onSortServer = (target: string): WriteTarget[] => writesTo(target, "author-sort");

/** The Book as the `author_sort` story read it at the step `after`. */
async function sortedBook(id: number, after: string): Promise<z.infer<typeof SortedBook>> {
  const [read] = onSortServer(`/ajax/book/${id}/test-library?after=${after}`);
  if (!read) throw new Error(`no write target reads Book ${id} after ${after}`);
  return SortedBook.parse(await jsonOf(read));
}

// a Book of a set-fields answer: `author_sort` is absent when it is empty
const AnsweredBooks = z.record(
  z.string(),
  z.looseObject({ authors: z.array(z.string()), author_sort: z.string().optional() }),
);

/** The set-fields answer of the write sent right before that read, for the Book it wrote. */
async function sortAnswer(id: number, after: string): Promise<z.infer<typeof AnsweredBooks>[string]> {
  const target = `/ajax/book/${id}/test-library?after=${after}`;
  const story = WRITE_TARGETS.filter(({ server }) => server === "author-sort");
  const write = story[story.findIndex((step) => step.target === target) - 1];
  if (!write) throw new Error(`no write comes before the read of Book ${id} after ${after}`);
  const answered = AnsweredBooks.parse(await jsonOf(write))[String(id)];
  if (!answered) throw new Error(`the write before ${after} answers without Book ${id}`);
  return answered;
}

const COMPUTED_FEDERALIST = "Hamilton, Alexander & Jay, John & Madison, James";

// #634: what #524 builds on (docs/research/write-path.md)
describe("an author_sort written through set-fields", () => {
  it("starts from a computed sort on Book 3 and a hand-set one on Book 4", async () => {
    const sorts = [(await sortedBook(3, "start")).author_sort, (await sortedBook(4, "start")).author_sort];
    expect(sorts).toEqual(["Doyle, Arthur Conan", "Hamilton, Alexander"]);
  });

  it.each([
    { id: 3, after: "alone", sort: "Probe, Sort" },
    { id: 4, after: "alone", sort: "Probe, Sort" },
    { id: 4, after: "authors-then-sort", sort: "Sent after authors" },
    { id: 4, after: "sort-then-authors", sort: COMPUTED_FEDERALIST },
    { id: 4, after: "hand-set", sort: "Hamilton, Alexander" },
    { id: 4, after: "same-authors", sort: "Hamilton, Alexander" },
    { id: 4, after: "new-authors", sort: "Jay, John & Hamilton, Alexander & Madison, James" },
    { id: 4, after: "ampersand", sort: "Jay, John & Hamilton, Alexander &Co" },
    { id: 4, after: "newline", sort: "Line one Line two" },
    { id: 4, after: "spaces", sort: "Spaced, Out" },
    { id: 4, after: "long", sort: LONG_AUTHOR_SORT },
  ])("is $after on Book $id: stored and answered as $sort", async ({ id, after, sort }) => {
    const [answer, read] = [await sortAnswer(id, after), await sortedBook(id, after)];
    expect([answer.author_sort, read.author_sort]).toEqual([sort, sort]);
  });

  // the answer leaves an empty Field out, while /ajax/book reads it as ""
  it.each(["empty", "tags-after-empty", "blank"])("is cleared and left out of the answer (%s)", async (after) => {
    const [answer, read] = [await sortAnswer(4, after), await sortedBook(4, after)];
    expect(answer).not.toHaveProperty("author_sort");
    expect(read.author_sort).toBe("");
  });

  it.each([
    { id: 3, before: "start", after: "alone", moved: true },
    { id: 4, before: "start", after: "alone", moved: true },
    { id: 4, before: "hand-set", after: "same-authors", moved: false },
    { id: 4, before: "same-authors", after: "new-authors", moved: true },
    { id: 4, before: "new-authors", after: "empty", moved: true },
  ])("moves last_modified of Book $id from $before to $after: $moved", async ({ id, before, after, moved }) => {
    const [earlier, later] = [await sortedBook(id, before), await sortedBook(id, after)];
    expect(later.last_modified !== earlier.last_modified).toBe(moved);
  });

  // the folder and file names follow the first author, never the sort
  it.each([
    { id: 3, before: "start", after: "alone" },
    { id: 4, before: "start", after: "alone" },
  ])("moves no Format file of Book $id", async ({ id, before, after }) => {
    const [earlier, later] = [await sortedBook(id, before), await sortedBook(id, after)];
    expect(later.format_metadata["epub"]?.path).toBe(earlier.format_metadata["epub"]?.path);
  });

  it("leaves the Format files to the authors, which move them", async () => {
    expect((await sortedBook(4, "new-authors")).format_metadata["epub"]?.path).toBe(
      "/test-library/John Jay/The Federalist Papers (4)/The Federalist Papers - John Jay.epub",
    );
  });
});

describe("a write over the request body limit", () => {
  it("is a 413 that names the limit in bytes", async () => {
    const answer = await send(writeTo("/cdb/add-book/", { on: "small-body-limit" }));
    expect([answer.status, answer.text]).toEqual([
      413,
      "The entity sent with the request exceeds the maximum allowed bytes (1048).",
    ]);
  });

  // Calibre takes the limit in MB and keeps the whole bytes of it
  it("names the limit the small-body-limit server starts with, a server that takes local writes", () => {
    const flags = WRITE_SERVER_FLAGS["small-body-limit"];
    const megabytes = Number(flags[flags.indexOf("--max-request-body-size") + 1]);
    expect(flags).toContain("--enable-local-write");
    expect(Math.floor(megabytes * 1024 * 1024)).toBe(1048);
  });
});
