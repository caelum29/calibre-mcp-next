// Domain seam (#276): the Preview lines of an author rename that the tool tests do not reach: counts
// above one, a long list of reordered Books, a split into several Books, and the fence around a Book's
// authors. The names are the Test library's (docs/research/write-path.md §7).
import { describe, expect, it } from "vitest";
import { authorLines } from "../../../src/domain/write/author-rename-text.js";
import type { AuthorRenamePreview, ItemChangePreview } from "../../../src/domain/write/category-item-report.js";

const doyle = {
  libraryId: "lib",
  action: "rename",
  field: "authors",
  item: "Arthur Conan Doyle",
  newName: "A. C. Doyle",
} as const;

const moved: AuthorRenamePreview = {
  movedBookCount: 1,
  firstMovedId: 3,
  firstMovedLink: "http://calibre/3",
  ownSort: "computed",
  reordered: [],
  reorderedCount: 0,
};

const aPreview = (over: Partial<ItemChangePreview> = {}): ItemChangePreview => ({
  outcome: "preview",
  change: doyle,
  bookCount: 1,
  books: [],
  otherBookCount: 0,
  changedSincePreview: false,
  confirmation: "token",
  expiresAt: "2026-12-03T10:00:00.000Z",
  authorRename: moved,
  ...over,
});

const fence = (text: string) => `<<${text}>>`;

describe("authorLines", () => {
  it("says nothing for a Field other than authors", () => {
    const { authorRename: _none, ...tagRename } = aPreview();
    expect(authorLines(tagRename, fence)).toEqual([]);
  });

  it("says, for a plain rename, which Books move, that author_sort is computed again, and that the own sort is reset", () => {
    expect(authorLines(aPreview(), fence)).toEqual([
      "Calibre moves the folder and renames the Format files of 1 Book, whose first author changes; the first is Book 3 (http://calibre/3).",
      "Calibre computes author_sort again for each Book it changes, so a hand-set author_sort is lost.",
      'Calibre resets the author\'s own sort (Manage authors) to the one computed for "A. C. Doyle"; its link stays.',
    ]);
  });

  it("counts several moved Books, naming the first without a link when it has none", () => {
    const { firstMovedLink: _link, ...unlinked } = moved;
    const rename = { ...unlinked, movedBookCount: 2 };
    expect(authorLines(aPreview({ authorRename: rename }), fence)[0]).toBe(
      "Calibre moves the folder and renames the Format files of 2 Books, whose first author changes; the first is Book 3.",
    );
  });

  it("splits into several found Books and several other Books, the old author keeping its own sort", () => {
    const change = { ...doyle, query: "series:Holmes" };
    const lines = authorLines(aPreview({ change, bookCount: 2, otherBookCount: 3 }), fence);
    expect(lines[0]).toBe("The author is split: 2 found Books get the new name, 3 other Books keep the old one.");
    expect(lines).toContain(
      '"A. C. Doyle" is a new author with a computed sort; "Arthur Conan Doyle" keeps its own sort and link.',
    );
  });

  it("says no split when the query finds every Book of the author", () => {
    const lines = authorLines(aPreview({ change: { ...doyle, query: "id:3" }, otherBookCount: 0 }), fence);
    expect(lines.join("\n")).not.toContain("split");
    expect(lines).toContain(
      'Calibre resets the author\'s own sort (Manage authors) to the one computed for "A. C. Doyle"; its link stays.',
    );
  });

  it("keeps the merge target's own sort, also when the query splits the author", () => {
    const change = { ...doyle, newName: "Jane Austen", mergesInto: 1, query: "id:10" };
    const rename = { ...moved, ownSort: "kept" } as const;
    const lines = authorLines(aPreview({ change, otherBookCount: 1, authorRename: rename }), fence);
    expect(lines).toContain('The own sort and link of "Jane Austen" in Calibre (Manage authors) are kept.');
  });

  it("fences the new author order of the reordered Books, and counts the ones not listed", () => {
    const reordered = [
      { id: 14, authors: ["Gerald Jay Sussman", "Harold Abelson"] },
      { id: 15, authors: ["Harold Abelson"] },
    ];
    const change = { ...doyle, item: "Julie Sussman", newName: "Harold Abelson", mergesInto: 3 };
    const rename = { ...moved, ownSort: "kept", reordered, reorderedCount: 5 } as const;
    expect(authorLines(aPreview({ change, authorRename: rename }), fence).slice(-3)).toEqual([
      '5 Books carry both names, so "Harold Abelson" takes the place of "Julie Sussman" and the authors become:',
      "<<Book 14: Gerald Jay Sussman, Harold Abelson\nBook 15: Harold Abelson>>",
      "- and 3 more Books.",
    ]);
  });

  it("counts one Book not listed in the singular", () => {
    const reordered = [{ id: 14, authors: ["Gerald Jay Sussman", "Harold Abelson"] }];
    const change = { ...doyle, item: "Julie Sussman", newName: "Harold Abelson", mergesInto: 2 };
    const rename = { ...moved, ownSort: "kept", reordered, reorderedCount: 2 } as const;
    expect(authorLines(aPreview({ change, authorRename: rename }), fence).at(-1)).toBe("- and 1 more Book.");
  });

  // #370 recordings: on a split Calibre writes each found Book through set_field
  it("names the new author order of the Books that carry both names, for a merge with a query", () => {
    const reordered = [{ id: 14, authors: ["Harold Abelson", "Gerald Jay Sussman"] }];
    const change = { ...doyle, item: "Julie Sussman", newName: "Harold Abelson", mergesInto: 1, query: "id:14" };
    const rename: AuthorRenamePreview = { ...moved, ownSort: "kept", reordered, reorderedCount: 1 };
    const preview = aPreview({ change, otherBookCount: 1, authorRename: rename });
    expect(authorLines(preview, fence).slice(-2)).toEqual([
      '1 Book carries both names. The query leaves "Julie Sussman" on other Books, so Calibre writes the found ones one at a time: "Harold Abelson" takes the place of whichever of the two comes first, and the authors become:',
      "<<Book 14: Harold Abelson, Gerald Jay Sussman>>",
    ]);
  });

  it("counts every moved Book of a merge with a query, the Books that carry both names among them", () => {
    const change = { ...doyle, item: "Julie Sussman", newName: "Harold Abelson", mergesInto: 1, query: "id:14" };
    const { firstMovedId: _id, firstMovedLink: _link, ...none } = moved;
    const rename: AuthorRenamePreview = { ...none, movedBookCount: 0, ownSort: "kept", reorderedCount: 1 };
    const preview = aPreview({ change, otherBookCount: 1, authorRename: rename });
    expect(authorLines(preview, fence)).toContain(
      "No Book's folder or Format files move: no Book's first author changes.",
    );
  });

  it.each([
    { title: "a split that reorders no Book", over: { query: "id:10" }, otherBookCount: 1, reorderedCount: 0 },
    {
      title: "a merge without a query that reorders a Book",
      over: { newName: "Jane Austen", mergesInto: 1 },
      otherBookCount: 0,
      reorderedCount: 1,
    },
  ])("counts every moved Book for $title", ({ over, otherBookCount, reorderedCount }) => {
    const preview = aPreview({
      change: { ...doyle, ...over },
      otherBookCount,
      authorRename: { ...moved, reorderedCount },
    });
    expect(authorLines(preview, fence)).toContain(
      "Calibre moves the folder and renames the Format files of 1 Book, whose first author changes; the first is Book 3 (http://calibre/3).",
    );
  });

  it("lists every reordered Book when all are listed", () => {
    const reordered = [{ id: 14, authors: ["Gerald Jay Sussman", "Harold Abelson"] }];
    const change = { ...doyle, item: "Julie Sussman", newName: "Harold Abelson", mergesInto: 1 };
    const rename = { ...moved, ownSort: "kept", reordered, reorderedCount: 1 } as const;
    expect(authorLines(aPreview({ change, authorRename: rename }), fence).at(-1)).toBe(
      "<<Book 14: Gerald Jay Sussman, Harold Abelson>>",
    );
  });
});
