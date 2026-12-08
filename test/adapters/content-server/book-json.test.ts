// How /ajax/book's custom column of datatype comments says what its text is (#472): Calibre's
// `display.interpret_as`, which decides whether the text is HTML to convert or shown as it is.
import { describe, expect, it } from "vitest";
import { parseBookJson } from "../../../src/adapters/content-server/book-json.js";
import { asTextIfUnknown } from "../../../src/adapters/content-server/datatype.js";

/** One Book with one custom column `#review` of `datatype`, its `display` as given. */
function bookWith(datatype: string, display: unknown) {
  const column = { name: "Review", datatype, "#value#": "Dense but clear", display };
  const json = {
    title: "Discrete Mathematics",
    uuid: "0d6f0a3e-8a0e-4c1b-9a37-1f2e3d4c5b6a",
    authors: ["Oscar Levin"],
    formats: ["pdf"],
    last_modified: "2026-03-01T10:00:00+00:00",
    timestamp: "2026-03-01T10:00:00+00:00",
    user_metadata: { "#review": column },
  };
  return parseBookJson(json, 12, asTextIfUnknown);
}

describe("parseBookJson, a long-text column's interpret_as", () => {
  it.each(["html", "markdown", "long-text", "short-text"])("reads %s", (form) => {
    expect(bookWith("comments", { interpret_as: form })?.customFields[0]).toMatchObject({ interpretAs: form });
  });

  it.each([
    ["no display", undefined],
    ["a display without interpret_as", { heading_position: "hide" }],
    ["a form Calibre may add later", { interpret_as: "rich-text" }],
  ])("reads %s as HTML, Calibre's default", (_name, display) => {
    expect(bookWith("comments", display)?.customFields[0]).toMatchObject({ interpretAs: "html" });
  });

  it("gives a column of another datatype no interpret_as", () => {
    expect(bookWith("text", { interpret_as: "markdown" })?.customFields[0]).not.toHaveProperty("interpretAs");
  });
});
