// Domain seam (#34): the text of a removal's Preview, its form question, the removal and its
// refusals. Titles and authors are Calibre metadata, so the model sees them only inside the fence;
// the form for the human shows them plainly. Every text says the Books go to Calibre's trash.
import { describe, expect, it } from "vitest";
import {
  describeConfirmationRefused,
  describeNoBookFound,
  describeRemovalUnconfirmed,
  formatRemoval,
  formatRemovalDeclined,
  formatRemovalPreview,
  formatRemovalQuestion,
  isRemovalUnconfirmed,
  removalBookIds,
  type RemovalBook,
} from "../../../src/domain/write/removal.js";
import { UNTRUSTED_FENCE_LEGEND } from "../../../src/domain/book-text/untrusted-fence.js";

const url = "http://localhost:8080";
const link = (id: number) => `${url}/#book_id=${id}&library_id=lib&panel=book_details`;
const wrap = (text: string) => `<<\n${text}\n>>`;

const holmes: RemovalBook = { id: 3, title: "Holmes", authors: ["Doyle"], link: link(3) };
const anonymous: RemovalBook = { id: 4, title: "Beowulf", authors: [], link: link(4) };

const preview = {
  outcome: "preview" as const,
  libraryId: "lib",
  books: [holmes, anonymous],
  notFound: [999],
  confirmation: "tok.sig",
  expiresAt: "2026-11-30T12:10:00.000Z",
};

describe("formatRemovalPreview", () => {
  it("lists the links, fences the titles and authors, and says how to confirm", () => {
    expect(formatRemovalPreview(preview, wrap)).toBe(
      [
        "This is a preview, nothing removed yet: 2 Books of Library lib would go to Calibre's trash, where the user can restore them.",
        `- Book 3: ${link(3)}`,
        `- Book 4: ${link(4)}`,
        `${UNTRUSTED_FENCE_LEGEND} Titles and authors as Calibre stores them:`,
        "<<\nBook 3: Holmes, by Doyle\nBook 4: Beowulf\n>>",
        "Not found in Library lib, so left out: 999.",
        'Show this list to the user. Only after the user says yes, call calibre_remove_books again with the same book_ids and confirmation "tok.sig". It expires at 2026-11-30T12:10:00.000Z, and is refused if any of these Books changes first.',
      ].join("\n"),
    );
  });

  it("counts one Book in the singular and leaves out the not-found line when every id is a Book", () => {
    const text = formatRemovalPreview({ ...preview, books: [holmes], notFound: [] }, wrap);
    expect(text.split("\n")[0]).toContain(": 1 Book of Library lib");
    expect(text).not.toContain("Not found");
  });
});

describe("formatRemovalQuestion", () => {
  it("shows the human each Book by title and authors with its link, and where they go", () => {
    expect(formatRemovalQuestion(preview)).toBe(
      [
        "Remove 2 Books from Library lib? They go to Calibre's trash, where you can restore them.",
        `- Book 3: Holmes, by Doyle (${link(3)})`,
        `- Book 4: Beowulf (${link(4)})`,
        "Not found in Library lib, so left out: 999.",
      ].join("\n"),
    );
  });
});

describe("formatRemoval", () => {
  const removal = {
    outcome: "removed" as const,
    libraryId: "lib",
    books: [holmes],
    notFound: [],
    confirmedByReRead: false,
  };

  it("says where the Books went, with their links and fenced titles", () => {
    expect(formatRemoval(removal, wrap)).toBe(
      [
        "Removed 1 Book (in Calibre's trash) from Library lib. The user can restore removed Books there.",
        `- Book 3: ${link(3)}`,
        `${UNTRUSTED_FENCE_LEGEND} Titles and authors as Calibre stores them:`,
        "<<\nBook 3: Holmes, by Doyle\n>>",
      ].join("\n"),
    );
  });

  it("adds that a read confirmed it when Calibre's answer was lost", () => {
    expect(
      formatRemoval({ ...removal, confirmedByReRead: true }, wrap)
        .split("\n")
        .at(-1),
    ).toBe("Calibre's answer was lost; a read afterwards found the Books gone.");
  });
});

describe("formatRemovalDeclined", () => {
  it("says nothing was removed and not to ask again unprompted", () => {
    expect(formatRemovalDeclined({ outcome: "declined", libraryId: "lib", bookIds: [3, 4] })).toBe(
      "The user declined: nothing removed. Books 3, 4 stay in Library lib. Do not call again unless the user asks.",
    );
  });
});

describe("removalBookIds", () => {
  it("names the previewed or removed Books, or the ones a declined call keeps", () => {
    expect([removalBookIds(preview), removalBookIds({ outcome: "declined", libraryId: "lib", bookIds: [7] })]).toEqual([
      [3, 4],
      [7],
    ]);
  });
});

describe("describeConfirmationRefused", () => {
  const next =
    "Nothing was removed. Call calibre_remove_books without confirmation for a new Preview, and show it to the user again.";

  it.each([
    ["unreadable", "The confirmation is not one this server issued, or it was altered."],
    ["expired", "The confirmation has expired."],
    ["other_call", "The confirmation is for other book_ids or another Library than this call names."],
  ] as const)("explains %s and asks for a new Preview", (reason, cause) => {
    expect(describeConfirmationRefused({ code: "confirmation_invalid", reason })).toBe(`${cause} ${next}`);
  });

  it("names the Books that changed and the Books that are gone", () => {
    expect(
      describeConfirmationRefused({
        code: "confirmation_invalid",
        reason: "books_changed",
        changed: [4],
        gone: [3, 5],
      }),
    ).toBe(`Books changed since the Preview: 4. Books no longer in the Library: 3, 5. ${next}`);
  });

  it("names only the gone Books when none changed", () => {
    expect(
      describeConfirmationRefused({ code: "confirmation_invalid", reason: "books_changed", changed: [], gone: [3] }),
    ).toBe(`Books no longer in the Library: 3. ${next}`);
  });

  it("names only the changed Books when none is gone", () => {
    expect(
      describeConfirmationRefused({ code: "confirmation_invalid", reason: "books_changed", changed: [4], gone: [] }),
    ).toBe(`Books changed since the Preview: 4. ${next}`);
  });
});

describe("describeNoBookFound", () => {
  it("names the Library and the ids, and where to look them up", () => {
    expect(describeNoBookFound({ code: "book_not_found", ids: [998, 999], libraryId: "lib" })).toBe(
      "Library lib has no Book with id 998, 999. Look the ids up with calibre_find_books.",
    );
  });
});

describe("describeRemovalUnconfirmed", () => {
  const base = { code: "write_unconfirmed" as const, retryable: false as const, url };

  it("names the Books gone and still there after a 500", () => {
    expect(describeRemovalUnconfirmed({ ...base, status: 500, gone: [3], remaining: [4] })).toBe(
      `The Content Server at ${url} answered the removal with HTTP 500, and a read afterwards still finds Books 4. Gone, so in Calibre's trash: Books 3. Check the Books still there in Calibre before calling again.`,
    );
  });

  it("says no answer came, and leaves out the gone line when none went", () => {
    expect(describeRemovalUnconfirmed({ ...base, gone: [], remaining: [3, 4] })).toBe(
      `The Content Server at ${url} sent no answer to the removal, and a read afterwards still finds Books 3, 4. Check the Books still there in Calibre before calling again.`,
    );
  });

  it("is told apart from a write_unconfirmed with no read behind it", () => {
    expect([isRemovalUnconfirmed({ ...base, gone: [], remaining: [3] }), isRemovalUnconfirmed(base)]).toEqual([
      true,
      false,
    ]);
  });
});
