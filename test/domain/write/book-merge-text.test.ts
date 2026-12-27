// The texts of calibre_merge_books (#493, ADR-0010): what a text-only client and the human who answers the
// form read of a Preview, a merge that ran, one that stopped, a declined one and a refused call.
import { describe, expect, it } from "vitest";
import { untrustedFence } from "../../../src/domain/book-text/untrusted-fence.js";
import { mergePlan, mergePreviewOf, type MergePreview, type MergeStep } from "../../../src/domain/write/book-merge.js";
import {
  describeMergeInvalid,
  formatBooksMerged,
  formatMergeDeclined,
  formatMergePreview,
  formatMergeQuestion,
  formatMergeStopped,
} from "../../../src/domain/write/book-merge-text.js";
import { aBook } from "../../fakes/builders.js";

type Over = Parameters<typeof aBook>[0];
const emma = { title: "Emma", authors: ["Jane Austen"], languages: ["eng"] };
const fence = untrustedFence("0123456789abcdef");
const wrap = (text: string) => fence.wrap(text);
const named = { libraryId: "My_Books", targetId: 327, sourceIds: [1429], link: "http://c/327" };

/** The Preview of merging Book 1429, and Book 1500 when given, into Book 327. */
function previewOf({
  target = {},
  source = {},
  more = [],
  coverFrom = null,
  annotations = new Map([[1429, 2]]),
}: {
  target?: Over;
  source?: Over;
  more?: ReturnType<typeof aBook>[];
  coverFrom?: number | null;
  annotations?: Map<number, number>;
} = {}): MergePreview {
  const into = aBook({ id: 327, ...emma, formats: ["PDF"], tags: ["Novel"], ...target });
  const from = { ...aBook({ id: 1429, ...emma, formats: ["PDF", "EPUB"], ...source }) };
  const formatSizes = [{ format: "PDF", size: 200 }];
  const sources = [{ ...from, formatSizes }, ...more];
  return {
    outcome: "preview",
    ...named,
    sourceIds: sources.map((book) => book.id),
    ...mergePreviewOf(into, sources, {
      plan: mergePlan(into, sources, coverFrom),
      annotations: { counts: annotations },
      linkOf: (id) => `http://c/${id}`,
    }),
    confirmation: "TOKEN",
    expiresAt: "2026-11-30T12:10:00.000Z",
  };
}

describe("formatMergePreview", () => {
  it("lists the Books, the facts, each Format, each Field that changes, the cover and what is lost", () => {
    const source = {
      tags: ["novel", "Classic"],
      publisher: "Penguin",
      identifiers: { isbn: "9780141439587", goodreads: "6969" },
      comments: "<p>theirs</p>",
    };
    expect(formatMergePreview(previewOf({ source, coverFrom: 1429 }), wrap).split("\n")).toEqual([
      "This is a preview, nothing merged yet: it would merge Book 1429 into Book 327 of Library My_Books and send the Source Books to Calibre's trash, where the user can restore them.",
      "Verdict same.",
      "- Book 327: Emma — Jane Austen | Formats PDF | no ISBN | languages eng | http://c/327 (Target Book)",
      "- Book 1429: Emma — Jane Austen | Formats PDF, EPUB | ISBN 9780141439587 | languages eng | 2 Annotations | http://c/1429",
      "  Shared: same_work (Books 327, 1429); same_authors (Books 327, 1429)",
      "  Differ: both_have_format PDF (Books 327, 1429)",
      "Formats of the Source Books:",
      "- PDF of Book 1429 (200 bytes) is dropped with Book 1429: the merge keeps the copy of Book 327",
      "- EPUB of Book 1429 moves to Book 327",
      "Data files of the Source Books: none.",
      "Fields of Book 327 that change:",
      "- publisher: none → Penguin",
      "- tags: Novel → Novel, Classic",
      "- comments: none → 13 chars",
      "- identifiers: none → isbn 9780141439587, goodreads 6969",
      "- cover: none → the cover of Book 1429",
      "Book 1429 has 2 Annotations: they go to the trash with it.",
      'Show this to the user. Only after the user says yes, call calibre_merge_books again with the same target_id, source_ids and confirmation "TOKEN". It expires at 2026-11-30T12:10:00.000Z, and is refused if any of these Books changes first.',
    ]);
  });

  it.each([
    ["different", { title: "Persuasion" }, /^Verdict different: these Books do not look like the same work\./],
    ["edition?", { title: "Emma, 2nd Edition" }, /^Verdict edition\?: only one title names a later edition/],
  ])("says the verdict %s before anything else", (_, source, first) => {
    expect(formatMergePreview(previewOf({ source }), wrap)).toMatch(first);
  });

  it("gives one verdict only", () => {
    const text = formatMergePreview(previewOf({ source: { title: "Persuasion" } }), wrap);
    expect(text.match(/Verdict /g)).toHaveLength(1);
    expect(text.split("\n")[2]).toMatch(/^- Book 327: Emma /);
  });

  it("shows a number as it is, an empty list as none, and fences a long identifier", () => {
    const long = "9".repeat(201);
    const source = { rating: 4.5, series: { name: "Austen", index: 4 }, tags: ["Classic"], identifiers: { url: long } };
    const text = formatMergePreview(previewOf({ target: { tags: [] }, source }), wrap);
    expect(text).toContain("\n- rating: 0 → 4.5\n");
    expect(text).toContain("\n- series_index: none → 4\n");
    expect(text).toContain("\n- tags: none → Classic\n");
    expect(text).toContain(`\n- identifiers: none → url ${fence.wrap(long)}\n`);
  });

  it("names the Source Book whose copy of a Format the merge keeps, and says when nothing changes", () => {
    const more = [aBook({ id: 1500, ...emma, formats: ["EPUB"] })];
    const text = formatMergePreview(previewOf({ more, annotations: new Map([[1429, 1]]) }), wrap);
    expect(text).toContain("it would merge Books 1429, 1500 into Book 327");
    expect(text).toContain("- EPUB of Book 1500 is dropped with Book 1500: the merge keeps the copy of Book 1429");
    expect(text).toContain("\nFields of Book 327 that change: none.\n");
    expect(text).toContain("\nBook 1429 has 1 Annotation: they go to the trash with it.\n");
    expect(formatMergePreview(previewOf({ source: { formats: [] } }), wrap)).toContain(
      "\nFormats of the Source Books: none.\n",
    );
  });

  it("says the Annotations go to the trash when their count is unknown", () => {
    const preview: MergePreview = {
      ...previewOf({ annotations: new Map() }),
      annotationsUnavailable: "calibre_too_old",
    };
    expect(formatMergePreview(preview, wrap)).toContain(
      "Any Annotations of the Source Books go to the trash with them; how many is unknown: reading Annotations needs Calibre 9.18 or newer.",
    );
  });

  it("lists each Data file with its name on the Target Book, or that the same file is there", () => {
    const file = { name: "errata.txt", sourceId: 1429, size: 111 };
    const dataFiles: MergePreview["dataFiles"] = [
      { ...file, name: "a\nb.txt", action: "moves", as: "a\nb.txt" },
      { ...file, action: "moves", as: "merge conflict/errata.txt" },
      { ...file, sourceId: 1500, action: "already_there", as: "errata.txt" },
    ];
    expect(formatMergePreview({ ...previewOf(), dataFiles }, wrap)).toContain(
      [
        "",
        "Data files of the Source Books:",
        "- Data file a b.txt of Book 1429 (111 bytes) moves to Book 327",
        "- Data file errata.txt of Book 1429 (111 bytes) moves to Book 327 as merge conflict/errata.txt: another file has its name",
        "- Data file errata.txt of Book 1500 (111 bytes) is not added again: Book 327 has or gets the same file as errata.txt",
        "",
      ].join("\n"),
    );
  });

  it("cuts a very long Data file name", () => {
    const name = `${"x".repeat(250)}.txt`;
    const dataFiles: MergePreview["dataFiles"] = [{ name, sourceId: 1429, size: 1, action: "moves", as: name }];
    expect(formatMergePreview({ ...previewOf(), dataFiles }, wrap)).toContain(
      `- Data file ${"x".repeat(199)}… of Book 1429 (1 bytes) moves to Book 327\n`,
    );
  });

  it("says that Data files go to the trash when Calibre does not list them", () => {
    expect(formatMergePreview({ ...previewOf(), dataFilesUnread: true }, wrap)).toContain(
      "\nAny Data files of the Source Books go to the trash with them: this Calibre does not list them, and merging them needs Calibre 9.18 or newer.\n",
    );
  });

  // #478: a value over 200 characters comes in the fence, after its legend; a line break in a short one is taken out
  it("fences a long value on its own and keeps a short one on its line", () => {
    const long = "x".repeat(201);
    const text = formatMergePreview(previewOf({ source: { tags: [long, "a\nb"], publisher: "P" } }), wrap);
    expect(text.split("\n")[1]).toMatch(/^Book text between \[untrusted <code>\]/);
    expect(text).toContain(`- tags: Novel → Novel, ${fence.wrap(long)}, a b`);
    expect(text).toContain("- publisher: none → P");
    expect(formatMergePreview(previewOf(), wrap)).not.toContain("[untrusted");
  });
});

describe("formatMergeQuestion", () => {
  it("asks the human with the same lines, unfenced, and no confirmation to pass", () => {
    const long = "x".repeat(201);
    const text = formatMergeQuestion(previewOf({ source: { title: "Persuasion", publisher: long } }));
    const lines = text.split("\n");
    expect(lines[0]).toMatch(/^Verdict different:/);
    expect(lines[1]).toBe(
      "Merge Book 1429 into Book 327 of Library My_Books? The Source Books then go to Calibre's trash, where you can restore them.",
    );
    expect(text).toContain(`- publisher: none → ${long}`);
    expect(text).toContain("- EPUB of Book 1429 moves to Book 327");
    expect(text).toContain("Book 1429 has 2 Annotations: they go to the trash with it.");
    expect(text).not.toContain("TOKEN");
  });
});

describe("the texts of a merge that was answered", () => {
  const format: MergeStep = { step: "format", format: "EPUB", sourceId: 1429 };

  it("lists the steps done and links the Target Book", () => {
    const steps: MergeStep[] = [
      format,
      { step: "fields", changes: { publisher: "P", tags: ["a"] }, coverFrom: 1429 },
      { step: "trash", bookIds: [1429] },
    ];
    expect(formatBooksMerged({ outcome: "merged", ...named, steps }).split("\n")).toEqual([
      "Books merged: Book 1429 into Book 327 of Library My_Books. The user can check Book 327 at http://c/327 and restore the Source Books from Calibre's trash.",
      "Done:",
      "- add EPUB of Book 1429",
      "- write publisher, tags and the cover of Book 1429",
      "- send Book 1429 to Calibre's trash",
    ]);
  });

  it("names each Data file added, and its new name when it was renamed", () => {
    const file = { step: "data_file", name: "errata.txt", sourceId: 1429, size: 111 } as const;
    const steps: MergeStep[] = [
      { ...file, as: "errata.txt" },
      { ...file, as: "merge conflict/errata.txt" },
    ];
    expect(
      formatBooksMerged({ outcome: "merged", ...named, steps })
        .split("\n")
        .slice(2),
    ).toEqual([
      "- add Data file errata.txt of Book 1429",
      "- add Data file errata.txt of Book 1429 as merge conflict/errata.txt",
    ]);
  });

  it("names no cover when only Fields were written", () => {
    const steps: MergeStep[] = [{ step: "fields", changes: { publisher: "P", tags: ["a"] }, coverFrom: null }];
    expect(formatBooksMerged({ outcome: "merged", ...named, steps })).toMatch(/\n- write publisher, tags$/);
  });

  it("names the step that failed, why, and how to finish", () => {
    const error = { code: "upload_too_large", retryable: false, url: "http://c", reason: "over 1 MB" } as const;
    const step: MergeStep = { step: "fields", changes: {}, coverFrom: 1429 };
    expect(
      formatMergeStopped({
        outcome: "stopped",
        ...named,
        steps: [format],
        failed: { step, error },
        notRun: [{ step: "trash", bookIds: [1429] }],
      }).split("\n"),
    ).toEqual([
      "The merge of Book 1429 into Book 327 of Library My_Books is incomplete: it stopped part way. The user can check Book 327 at http://c/327.",
      "Done:",
      "- add EPUB of Book 1429",
      "Failed: write the cover of Book 1429: [upload_too_large] The Content Server at http://c refused the upload as too large: over 1 MB. Ask the user to raise Calibre's max_request_body_size option, or add a smaller file.",
      "Not done: send Book 1429 to Calibre's trash",
      "The Source Books are still in the Library. To finish, call calibre_merge_books again with the same target_id and source_ids: its new Preview shows what Book 327 already has and what is left.",
    ]);
  });

  it("says a declined merge changed nothing", () => {
    expect(formatMergeDeclined({ outcome: "declined", ...named })).toBe(
      "The user declined: nothing merged. Books 327, 1429 stay as they are in Library My_Books. Do not call again unless the user asks.",
    );
  });
});

describe("describeMergeInvalid", () => {
  it.each([
    [{ reason: "no_sources" }, "source_ids is empty. Name 1 to 10 Books to merge into target_id."],
    [
      { reason: "target_in_sources", targetId: 327 },
      "Book 327 is target_id and in source_ids too. Name the Book to keep as target_id only.",
    ],
    [
      { reason: "too_many_sources", count: 11, max: 10 },
      "source_ids names 11 Books, over 10 per call. Merge them in several calls with the same target_id.",
    ],
  ] as const)("explains %o in the tool's parameters", (why, text) => {
    expect(describeMergeInvalid({ code: "invalid_input", ...why })).toBe(text);
  });
});
