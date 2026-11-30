// Domain seam (#33): what is read of a file before upload. A title from the file name when the file
// has none (Example 3), the file's own ISBN in its text and never an ad's (#198).
import { describe, expect, it } from "vitest";
import { isbnInText, probeFile, titleFromFileName } from "../../../src/domain/book/file-probe.js";

describe("titleFromFileName", () => {
  it.each([
    ["learning-go-2nd-edition.epub", "Learning Go 2nd Edition"],
    ["advanced-microservices.pdf", "Advanced Microservices"],
    ["ddd_distilled.pdf", "Ddd Distilled"],
    ["building.large.language.models.pdf", "Building Large Language Models"],
    ["Microsoft Word - Report Draft.pdf", "Report Draft"],
  ])("should_turn_the_slug_%s_into_%s", (name, title) => {
    expect(titleFromFileName(name)).toBe(title);
  });

  it.each([
    ["Self-Hosting.epub", "Self-Hosting"],
    ["The Pragmatic Programmer.epub", "The Pragmatic Programmer"],
    ["dune.epub", "dune"],
    ["no-extension", "No Extension"],
  ])("should_keep_%s_as_%s_when_it_is_no_lowercase_slug", (name, title) => {
    expect(titleFromFileName(name)).toBe(title);
  });
});

describe("titleFromFileName on mixed case", () => {
  it("should_keep_the_capitals_of_a_title_that_is_not_all_lower_case", () => {
    expect([titleFromFileName("Microsoft Word - report Draft.pdf"), titleFromFileName("  learning-go .epub")]).toEqual([
      "report Draft",
      "Learning Go",
    ]);
  });
});

describe("isbnInText", () => {
  it("should_find_the_labelled_isbn_of_the_copyright_page", () => {
    expect(isbnInText("Copyright © 2024\nISBN: 978-0-306-40615-7\nAll rights reserved")).toBe("9780306406157");
  });

  it("should_ignore_an_isbn_listed_in_a_back_matter_ad", () => {
    expect(isbnInText("Text\n…\nYou May Be Interested In…\n(218 pages) ISBN: 9781680502442 $45.95")).toBeUndefined();
  });

  it("should_look_at_the_last_pages_when_the_first_have_none", () => {
    const text = `${"front ".repeat(5000)}\n${"middle ".repeat(5000)}\nback cover 9780306406157`;
    expect(isbnInText(text)).toBe("9780306406157");
  });

  it("should_take_a_labelled_isbn_from_the_middle_but_no_bare_digit_run", () => {
    const filler = "z".repeat(25_000);
    expect([
      isbnInText(`${filler}\nISBN 978-0-306-40615-7\n${filler}`),
      isbnInText(`${filler}\n9780306406157\n${filler}`),
    ]).toEqual(["9780306406157", undefined]);
  });

  it("should_find_none_in_an_empty_text", () => {
    expect(isbnInText("")).toBeUndefined();
  });
});

describe("probeFile", () => {
  it("should_prefer_the_embedded_title_and_authors_over_the_file_name", () => {
    expect(
      probeFile({ fileName: "scan-0042.pdf", embedded: { title: " Dune ", authors: ["Frank Herbert"] }, text: "" }),
    ).toEqual({ title: "Dune", authors: ["Frank Herbert"], isbn: undefined });
  });

  it("should_make_the_title_from_the_file_name_when_the_embedded_one_is_blank_or_a_file_name", () => {
    expect([
      probeFile({ fileName: "learning-go.epub", embedded: { title: "  " } }).title,
      probeFile({ fileName: "learning-go.epub", embedded: { title: "learning-go.epub" } }).title,
    ]).toEqual(["Learning Go", "Learning Go"]);
  });

  it("should_drop_blank_and_unknown_authors", () => {
    expect(probeFile({ fileName: "a-b.pdf", embedded: { authors: [" ", "Unknown", "Ann Lee "] } }).authors).toEqual([
      "Ann Lee",
    ]);
  });

  it("should_carry_the_isbn_of_the_text", () => {
    expect(probeFile({ fileName: "a-b.pdf", embedded: {}, text: "ISBN 0-306-40615-2" }).isbn).toBe("0306406152");
  });
});
