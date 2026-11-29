// Seam (#193, ADR-0026): the one LibraryResolver over FakeContentServer decides which Library ID a
// Read or Write call means. Every outcome has one case here; the use-case tests characterise how
// each Read use-case maps the outcomes.
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const work = aLibrary({ id: "Work", name: "Work" });
const unreachable: ContentServerError = { code: "unreachable", retryable: true, url: "http://localhost:8080" };

/** A resolver over a Content Server that serves My_Books ("My Books", the default) and Work. */
function twoLibraries() {
  const server = new FakeContentServer({ info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id } });
  return { server, libraries: createLibraryResolver({ server }) };
}

describe("LibraryResolver", () => {
  it("chooses the Library a call names by display name, as its Library ID", async () => {
    const { libraries } = twoLibraries();
    expect(await libraries.resolve({ requested: "My Books", purpose: "read" })).toEqual({
      ok: true,
      value: "My_Books",
    });
  });

  it("prefers a Library ID over a display name that spells the same", async () => {
    // Work's display name spells the other Library's ID
    const tricky = aLibrary({ id: "Work", name: "My_Books" });
    const server = new FakeContentServer({ info: { libraries: [tricky, myBooks], defaultLibraryId: tricky.id } });
    const resolved = await createLibraryResolver({ server }).resolve({ requested: "My_Books", purpose: "read" });
    expect(resolved).toEqual({ ok: true, value: "My_Books" });
  });

  it("reads the Default Library when a read names none", async () => {
    const { libraries } = twoLibraries();
    expect(await libraries.resolve({ purpose: "read" })).toEqual({ ok: true, value: "My_Books" });
  });

  it("refuses a write that names no Library while more than one is served, listing the Library IDs", async () => {
    const { libraries } = twoLibraries();
    expect(await libraries.resolve({ purpose: "write" })).toEqual({
      ok: false,
      error: { code: "library_not_found", reason: "write_needs_library", libraryId: null, known: ["My_Books", "Work"] },
    });
  });

  it("lets a write that names no Library go ahead when only one is served", async () => {
    const server = new FakeContentServer({ info: { libraries: [myBooks], defaultLibraryId: myBooks.id } });
    const resolved = await createLibraryResolver({ server }).resolve({ purpose: "write" });
    expect(resolved).toEqual({ ok: true, value: "My_Books" });
  });

  it("counts a Library a Cursor is bound to as named by a write", async () => {
    const { libraries } = twoLibraries();
    expect(await libraries.resolve({ boundLibraryId: "Work", purpose: "write" })).toEqual({ ok: true, value: "Work" });
  });

  it("lets a write that names its Library by argument go ahead", async () => {
    const { libraries } = twoLibraries();
    expect(await libraries.resolve({ requested: "Work", purpose: "write" })).toEqual({ ok: true, value: "Work" });
  });

  it("takes a bound Library named again by its display name as the same Library", async () => {
    const { libraries } = twoLibraries();
    const resolved = await libraries.resolve({ requested: "My Books", boundLibraryId: "My_Books", purpose: "read" });
    expect(resolved).toEqual({ ok: true, value: "My_Books" });
  });

  it("refuses a bound Library other than the one the call names", async () => {
    const { libraries } = twoLibraries();
    const resolved = await libraries.resolve({ requested: "My Books", boundLibraryId: "Work", purpose: "read" });
    expect(resolved).toEqual({ ok: false, error: { code: "bound_to_other_library" } });
  });

  it("refuses a named Library the Content Server does not serve, as unknown", async () => {
    const { libraries } = twoLibraries();
    expect(await libraries.resolve({ requested: "Nope", purpose: "read" })).toEqual({
      ok: false,
      error: { code: "library_not_found", reason: "unknown", libraryId: "Nope", known: ["My_Books", "Work"] },
    });
  });

  it("refuses a call that names none when the Default Library is not served, as no_default", async () => {
    const server = new FakeContentServer({ info: { libraries: [myBooks], defaultLibraryId: "" } });
    expect(await createLibraryResolver({ server }).resolve({ purpose: "read" })).toEqual({
      ok: false,
      error: { code: "library_not_found", reason: "no_default", libraryId: null, known: ["My_Books"] },
    });
  });

  it("passes a library info failure through, naming no Library when the call is bound to none", async () => {
    const { server, libraries } = twoLibraries();
    server.failWith(unreachable);
    expect(await libraries.resolve({ requested: "Work", purpose: "read" })).toEqual({ ok: false, error: unreachable });
  });

  it("adds no libraryId key at all to a library info failure of a call bound to none", async () => {
    const { server, libraries } = twoLibraries();
    server.failWith(unreachable);
    // toStrictEqual: a `libraryId: undefined` key would still be a Library the line could read
    expect(await libraries.resolve({ purpose: "read" })).toStrictEqual({ ok: false, error: unreachable });
  });

  it("names the bound Library on a library info failure, so the tool call line can", async () => {
    const { server, libraries } = twoLibraries();
    server.failWith(unreachable);
    expect(await libraries.resolve({ boundLibraryId: "Work", purpose: "read" })).toEqual({
      ok: false,
      error: { ...unreachable, libraryId: "Work" },
    });
  });

  it("asks the Content Server again on every call, caching no library info", async () => {
    const { server, libraries } = twoLibraries();
    await libraries.resolve({ purpose: "read" });
    server.failWith(unreachable);
    expect(await libraries.resolve({ purpose: "read" })).toEqual({ ok: false, error: unreachable });
  });
});
