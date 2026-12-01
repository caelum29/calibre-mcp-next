// Use-case seam (#245): rename_tags over FakeContentServer, as Write 5a. A rename acts only on the
// Books of the Selection; a `to` that differs from another Library tag only by case takes the
// Library's spelling. A change of case only reaches every Book that carries the tag, since Calibre
// keeps one tag per name (the #245 recording), so its Preview counts them. Ticket examples 1 to 3.
import { describe, expect, it } from "vitest";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { updateBooks, type UpdateBooksRequest } from "../../src/app/update-books.js";
import type { Book } from "../../src/domain/book/book.js";
import { err } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const url = "http://localhost:8080";
const LIB = "test-library";

const book = (id: number, tags: string[]): Book =>
  aBook({ id, title: `Title ${id}`, authors: [`Author ${id}`], tags, lastModified: "2026-11-26T07:50:17+00:00" });

function shelf(books: Book[], matches: Record<string, number[]> = {}): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
    books: { [LIB]: books },
    matches: { [LIB]: matches },
  });
}

const run = (server: FakeContentServer, request: UpdateBooksRequest) =>
  updateBooks(
    {
      server,
      writes: server,
      libraries: createLibraryResolver({ server }),
      items: createCategoryItems({ server }),
      signer: new FakeSigner(),
      clock: { now: () => NOW },
      settings: { serverUrl: url },
    },
    request,
  );

async function previewToken(server: FakeContentServer, request: UpdateBooksRequest): Promise<string> {
  const preview = await run(server, request);
  if (!preview.ok || preview.value.outcome !== "preview") throw new Error(`no Preview: ${JSON.stringify(preview)}`);
  return preview.value.confirmation;
}

const tagsOf = async (server: FakeContentServer, id: number) => {
  const found = await server.book(LIB, id);
  return found.ok ? found.value?.tags : found;
};

/** Example 1: Books 1 [js, web], 2 [JavaScript, js], 3 [web]. */
const exampleOne = () => shelf([book(1, ["js", "web"]), book(2, ["JavaScript", "js"]), book(3, ["web"])]);
const jsToJavaScript: UpdateBooksRequest = { ids: [1, 2, 3], renameTags: [{ from: "js", to: "JavaScript" }] };

/** Example 2: Books 1 to 5 tagged python, all five found by the exact tag search. */
const fivePython = () =>
  shelf(
    [1, 2, 3, 4, 5].map((id) => book(id, ["python"])),
    { 'tags:"=python"': [1, 2, 3, 4, 5] },
  );
const pythonToPython = [{ from: "python", to: "Python" }];

describe("updateBooks: rename_tags in the Preview", () => {
  it("renames js in place on Book 1, drops it on Book 2, and leaves Book 3 unchanged (example 1)", async () => {
    const result = await run(exampleOne(), jsToJavaScript);
    expect(result).toMatchObject({
      ok: true,
      value: {
        outcome: "preview",
        books: [
          { id: 1, tags: { before: ["js", "web"], after: ["JavaScript", "web"] } },
          { id: 2, tags: { before: ["JavaScript", "js"], after: ["JavaScript"] } },
        ],
        unchanged: [3],
      },
    });
  });

  it("asks no reach for a rename that changes more than the case", async () => {
    const result = await run(exampleOne(), jsToJavaScript);
    expect(result.ok && result.value.outcome === "preview" && "caseRenames" in result.value).toBe(false);
  });

  it("writes to in the Library's spelling when another Library tag differs from it only by case", async () => {
    const server = shelf([book(1, ["js"]), book(9, ["JavaScript"])], { 'tags:"=javascript"': [9] });
    const result = await run(server, { ids: [1], renameTags: [{ from: "js", to: "javascript" }] });
    expect(result).toMatchObject({ ok: true, value: { books: [{ id: 1, tags: { after: ["JavaScript"] } }] } });
  });

  it("writes a to the Library lacks as given", async () => {
    const server = shelf([book(1, ["js"])]);
    const result = await run(server, { ids: [1], renameTags: [{ from: "js", to: "ECMAScript" }] });
    expect(result).toMatchObject({ ok: true, value: { books: [{ id: 1, tags: { after: ["ECMAScript"] } }] } });
  });

  it("says a change of case reaches all 5 Books that carry python, 3 outside the Selection (example 2)", async () => {
    const result = await run(fivePython(), { ids: [4, 2], renameTags: pythonToPython });
    expect(result).toMatchObject({
      ok: true,
      value: {
        outcome: "preview",
        books: [{ id: 2 }, { id: 4 }],
        caseRenames: [{ from: "python", to: "Python", bookCount: 5, outsideCount: 3 }],
      },
    });
  });

  it("counts the reach with one exact tag search, and looks up no spelling for a change of case", async () => {
    const server = fivePython();
    await run(server, { ids: [1, 2], renameTags: pythonToPython });
    expect(server.searches.map((search) => search.query)).toEqual(['tags:"=python"']);
  });

  it("counts no Book outside a search Selection that finds every Book carrying the tag", async () => {
    const result = await run(fivePython(), { query: 'tags:"=python"', renameTags: pythonToPython });
    expect(result).toMatchObject({
      ok: true,
      value: { found: 5, caseRenames: [{ from: "python", to: "Python", bookCount: 5, outsideCount: 0 }] },
    });
  });

  it("has nothing to change when the Library already spells the tag as to", async () => {
    const server = shelf([book(1, ["Python"]), book(2, [])], { 'tags:"=python"': [1] });
    const result = await run(server, { ids: [1, 2], renameTags: pythonToPython });
    expect(result).toEqual({
      ok: true,
      value: { outcome: "nothing_to_change", libraryId: LIB, unchanged: [1, 2], notFound: [] },
    });
  });

  it("refuses a tag in a rename and in add_tags with invalid_input, reading and writing nothing (example 3)", async () => {
    const server = exampleOne();
    const result = await run(server, { ids: [1], renameTags: [{ from: "a", to: "b" }], addTags: ["b"] });
    expect([result, server.searches, server.writes]).toEqual([
      err({ code: "invalid_input", reason: "tag_in_two_operations", tags: ["b"] }),
      [],
      [],
    ]);
  });
});

describe("updateBooks: rename_tags on the Confirmation", () => {
  it("writes Books 1 and 2 with their renamed tags and leaves Book 3 untouched (example 1)", async () => {
    const server = exampleOne();
    const token = await previewToken(server, jsToJavaScript);
    await run(server, { ...jsToJavaScript, confirmation: { token, accepted: true } });
    expect(server.writes.map(({ bookId, changes }) => [bookId, changes])).toEqual([
      [1, { tags: ["JavaScript", "web"] }],
      [2, { tags: ["JavaScript"] }],
    ]);
  });

  it("leaves Python on Book 3 outside the Selection after a change of case, as Calibre does", async () => {
    const server = fivePython();
    const request: UpdateBooksRequest = { ids: [1, 2], renameTags: pythonToPython };
    const token = await previewToken(server, request);
    const result = await run(server, { ...request, confirmation: { token, accepted: true } });
    expect([result.ok && result.value.outcome, await tagsOf(server, 3)]).toEqual(["updated", ["Python"]]);
  });

  it("refuses the Confirmation of one rename for another as other_call", async () => {
    const server = exampleOne();
    const token = await previewToken(server, jsToJavaScript);
    const other = { ...jsToJavaScript, renameTags: [{ from: "js", to: "ECMAScript" }] };
    expect(await run(server, { ...other, confirmation: { token, accepted: true } })).toEqual(
      err({ code: "confirmation_invalid", reason: "other_call" }),
    );
  });
});
