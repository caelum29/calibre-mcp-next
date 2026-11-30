// Domain seam: which Library a call means, and what the model reads when it names none it can use.
import { describe, expect, it } from "vitest";
import { chooseLibrary, describeLibraryNotFound } from "../../../src/domain/library/library-choice.js";
import { aLibrary, aLibraryInfo } from "../../fakes/builders.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
// A display name equal to another Library's ID: the ID wins.
const tricky = aLibrary({ id: "Work", name: "My_Books" });
const info = aLibraryInfo({ libraries: [myBooks, tricky], defaultLibraryId: "My_Books" });

describe("chooseLibrary", () => {
  it("takes the default Library when the call names none", () => {
    expect(chooseLibrary(info, undefined)).toEqual({ ok: true, value: "My_Books" });
  });

  it("prefers a Library ID over a display name that spells the same", () => {
    expect(chooseLibrary(info, "My_Books")).toEqual({ ok: true, value: "My_Books" });
  });

  it("has no Library to give when none is named and the default is not served", () => {
    const noDefault = aLibraryInfo({ libraries: [myBooks], defaultLibraryId: "" });
    expect(chooseLibrary(noDefault, undefined)).toEqual({
      ok: false,
      error: { code: "library_not_found", reason: "no_default", libraryId: null, known: ["My_Books"] },
    });
  });
});

describe("describeLibraryNotFound", () => {
  it("offers the served Library IDs", () => {
    expect(
      describeLibraryNotFound({ code: "library_not_found", reason: "unknown", libraryId: "Nope", known: ["A", "B"] }),
    ).toBe(
      'The Content Server serves no Library "Nope". Pass library_id as one of these Library IDs: A, B (calibre_list_libraries lists them with their names).',
    );
  });

  it("says when no Library was named and there is no default to fall back on", () => {
    expect(
      describeLibraryNotFound({ code: "library_not_found", reason: "no_default", libraryId: null, known: [] }),
    ).toMatch(/^No library was named and the Content Server has no default Library it serves\. .*: none /);
  });

  it("says a write changes a Library and must name one of those served (ADR-0026)", () => {
    const known = ["A", "B"];
    expect(
      describeLibraryNotFound({ code: "library_not_found", reason: "write_needs_library", libraryId: null, known }),
    ).toBe(
      "This call changes a Library and the Content Server serves more than one, so it must name which. Pass library_id as one of these Library IDs: A, B (calibre_list_libraries lists them with their names).",
    );
  });
});
