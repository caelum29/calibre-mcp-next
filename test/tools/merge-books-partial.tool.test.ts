// Tool seam (#494): what calibre_merge_books answers for a merge that stopped part way, through the in-memory MCP
// client. Each step as done, unconfirmed or not done and how to finish, the same in both channels (ADR-0010); the
// Preview of the re-run; and the hint for a Source Book that is in Calibre's trash already.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { withoutCoverQuery } from "../../src/domain/book/book-files.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { err } from "../../src/domain/kernel/result.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const url = fakeSettings.serverUrl;
const LINK = `${url}/#book_id=3&library_id=test-library&panel=book_details`;
const dropped: ContentServerError = { code: "write_unconfirmed", retryable: false, url };
const refused: ContentServerError = { code: "write_access_denied", retryable: false, url, reason: "read-only" };

const emma = { title: "Emma", authors: ["Jane Austen"] };
/** test-library with three copies of Emma: Book 3 (a PDF, no cover), 4 (an EPUB, a publisher, a cover) and 5 (a PDF). */
const SHELF: ConstructorParameters<typeof FakeContentServer>[0] = {
  info: { libraries: [aLibrary({ id: "test-library", name: "test-library" })], defaultLibraryId: "test-library" },
  books: {
    "test-library": [
      aBook({ id: 3, ...emma, formats: ["PDF"] }),
      aBook({ id: 4, ...emma, formats: ["EPUB"], publisher: "Penguin" }),
      aBook({ id: 5, ...emma, formats: ["PDF"] }),
    ],
  },
  matches: { "test-library": { [withoutCoverQuery(3)]: [3] } },
};
const shelf = () => new FakeContentServer(structuredClone(SHELF));

/** {@link shelf} whose removal moves only the first Book to the trash before the connection drops. */
class TrashesOnlyFirst extends FakeContentServer {
  override async deleteBooks(libraryId: string, ids: readonly number[]) {
    await super.deleteBooks(libraryId, ids.slice(0, 1));
    return err(dropped);
  }
}

async function connect(server: FakeContentServer) {
  const settings = { ...fakeSettings, writeEnabled: true };
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { server, settings });
  open.push(connected);
  return connected.client;
}

type Client = Connected["client"];

/** One call merging Book 4 into Book 3: its text, its structuredContent and whether it is an error. */
async function merge(client: Client, args: JsonObject = {}) {
  const result = await client.callTool({
    name: "calibre_merge_books",
    arguments: { library_id: "test-library", target_id: 3, source_ids: [4], ...args },
  });
  const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
  return { text, structured: result.structuredContent ?? {}, isError: result.isError === true };
}

/** The call again with the confirmation its Preview gave. */
async function confirmed(client: Client, args: JsonObject = {}) {
  const { confirmation } = z.object({ confirmation: z.string() }).parse((await merge(client, args)).structured);
  return merge(client, { ...args, confirmation });
}

const NAMED = { library_id: "test-library", target_id: 3, source_ids: [4], link: LINK };
const FIELDS = "write publisher and the cover of Book 4";
const NO_ANSWER = `[write_unconfirmed] the Content Server at ${url} sent no answer`;
const FINISH =
  "The Source Books are still in the Library. To finish, call calibre_merge_books again with the same target_id and source_ids: its new Preview shows what Book 3 already has and what is left.";

describe("calibre_merge_books stopped part way", () => {
  it("lists the steps done, the one that failed with why, the ones not done, and how to finish", async () => {
    const server = shelf();
    server.failNext("setFields", refused);
    const { text, structured, isError } = await confirmed(await connect(server));
    expect(isError).toBe(false);
    const { failed } = z.object({ failed: z.string() }).parse(structured);
    expect(failed).toMatch(/^write publisher and the cover of Book 4: \[write_access_denied\] .*read-only/);
    expect(structured).toEqual({
      outcome: "stopped",
      ...NAMED,
      steps_done: ["add EPUB of Book 4"],
      failed,
      notes: ["Not done: send Book 4 to Calibre's trash", FINISH],
    });
    expect(text.split("\n")).toEqual([
      `The merge of Book 4 into Book 3 of Library test-library is incomplete: it stopped part way. The user can check Book 3 at ${LINK}.`,
      "Done:",
      "- add EPUB of Book 4",
      `Failed: ${failed}`,
      "Not done: send Book 4 to Calibre's trash",
      FINISH,
    ]);
  });

  it("names a step with no answer as unconfirmed, neither done nor failed", async () => {
    const server = shelf();
    server.failNext("setFields", dropped);
    const { text, structured, isError } = await confirmed(await connect(server));
    expect(isError).toBe(false);
    expect(structured).toEqual({
      outcome: "stopped",
      ...NAMED,
      steps_done: ["add EPUB of Book 4"],
      notes: [
        `Unconfirmed: ${FIELDS}: ${NO_ANSWER}, and one read afterwards did not show it done, so it may or may not have been applied.`,
        "Not done: send Book 4 to Calibre's trash",
        FINISH,
      ],
    });
    expect(parityGaps(structured, text)).toEqual([]);
  });

  it("is no error when the first step is unconfirmed, and says that nothing else was done", async () => {
    const server = shelf();
    server.failNext("addFormat", { ...dropped, status: 502 });
    const { text, structured, isError } = await confirmed(await connect(server));
    expect(isError).toBe(false);
    expect(structured).toMatchObject({ outcome: "stopped", steps_done: [] });
    expect(text).toContain("\nDone: none.\n");
    expect(text).toContain(
      `Unconfirmed: add EPUB of Book 4: [write_unconfirmed] the Content Server at ${url} answered HTTP 502, and one read`,
    );
    expect(text).toContain(`\nNot done: ${FIELDS}\nNot done: send Book 4 to Calibre's trash\n`);
  });

  it("says which Source Books are gone and names the ones left for the next call", async () => {
    const both = { source_ids: [4, 5] };
    const client = await connect(new TrashesOnlyFirst(structuredClone(SHELF)));
    const { text, structured } = await confirmed(client, both);
    expect(structured).toMatchObject({
      notes: [
        `Unconfirmed: send Books 4, 5 to Calibre's trash: ${NO_ANSWER}, and one read afterwards found Book 4 gone and Book 5 still in the Library.`,
        "To finish, call calibre_merge_books again with the same target_id and source_ids [5]: its new Preview shows what Book 3 already has and what is left.",
      ],
    });
    expect(parityGaps(structured, text)).toEqual([]);
  });

  it("names every Source Book that is left, and nothing as failed", async () => {
    const shelf3 = structuredClone(SHELF);
    shelf3?.books?.["test-library"]?.push(aBook({ id: 6, ...emma, formats: ["PDF"] }));
    const { text } = await confirmed(await connect(new TrashesOnlyFirst(shelf3)), { source_ids: [4, 5, 6] });
    expect(text.split("\n").slice(1)).toEqual([
      "Done:",
      "- add EPUB of Book 4",
      `- ${FIELDS}`,
      `Unconfirmed: send Books 4, 5, 6 to Calibre's trash: ${NO_ANSWER}, and one read afterwards found Book 4 gone and Books 5, 6 still in the Library.`,
      "To finish, call calibre_merge_books again with the same target_id and source_ids [5, 6]: its new Preview shows what Book 3 already has and what is left.",
    ]);
  });

  it("does not say the Source Books are still there when their removal is unconfirmed", async () => {
    const server = shelf();
    server.failNext("deleteBooks", dropped);
    const { text } = await confirmed(await connect(server));
    expect(text).not.toContain("still in the Library");
    expect(text).toContain("\nTo finish, call calibre_merge_books again with the same target_id and source_ids:");
  });
});

describe("calibre_merge_books whose step was confirmed by a read (ADR-0027)", () => {
  it("lists the step as done and says how it is known", async () => {
    const server = shelf();
    server.failNext("addFormat", dropped, { afterApplying: true });
    const { text, structured } = await confirmed(await connect(server));
    expect(structured).toEqual({
      outcome: "merged",
      ...NAMED,
      steps_done: [
        "add EPUB of Book 4 (confirmed by re-read: Calibre's answer was lost)",
        FIELDS,
        "send Book 4 to Calibre's trash",
      ],
    });
    expect(parityGaps(structured, text)).toEqual([]);
  });
});

describe("calibre_merge_books called again after a merge that stopped", () => {
  it("shows in both channels what the Target Book already has, and finishes the merge", async () => {
    const server = shelf();
    const client = await connect(server);
    server.failNext("deleteBooks", refused);
    await confirmed(client);
    const { text, structured } = await merge(client);
    const already = "Already on Book 3, so not written: publisher, cover.";
    expect(structured).toMatchObject({ outcome: "preview", fields: [] });
    expect(z.object({ notes: z.array(z.string()) }).parse(structured).notes).toContain(already);
    expect(text).toContain(`\nFields of Book 3 that change: none.\n${already}\n`);
    expect((await confirmed(client)).structured).toMatchObject({
      outcome: "merged",
      steps_done: ["send Book 4 to Calibre's trash"],
    });
  });

  it("refuses a Source Book that is no longer there, and says the merge may be done", async () => {
    const client = await connect(shelf());
    await confirmed(client);
    const { text, isError } = await merge(client);
    expect(isError).toBe(true);
    expect(text).toBe(
      "[book_not_found] Library test-library has no Book with id 4. Look the ids up with calibre_find_books. " +
        "If an earlier merge named it as a Source Book, that merge may be done and the Book in Calibre's trash: " +
        "check Book 3 with calibre_get_book, and name only Source Books still in the Library.",
    );
  });

  it("gives no such hint when the Target Book is the one missing", async () => {
    const { text } = await merge(await connect(shelf()), { target_id: 999, source_ids: [4, 998] });
    expect(text).toBe(
      "[book_not_found] Library test-library has no Book with id 999, 998. Look the ids up with calibre_find_books.",
    );
  });
});
