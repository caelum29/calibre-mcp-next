// Tool seam (#24): calibre_open_book, the app-only tool behind the Widgets' Open button, opens the Book
// in the local Calibre viewer and stays out of the model-facing catalog.
import { afterEach, describe, expect, it } from "vitest";
import { BOOK_VIEWER } from "../../src/app/ports/runtime.js";
import { modelFacingTools } from "../catalog/catalog-lint.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeBookViewer } from "../fakes/fake-book-viewer.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

async function connect(viewer: FakeBookViewer) {
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [aBook({ id: 42, formats: ["EPUB", "PDF"] })] },
  });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    providerOverrides: [{ token: BOOK_VIEWER, value: viewer }],
  });
  open.push(connected);
  return connected.client;
}

describe("calibre_open_book", () => {
  it("opens the Book in the Calibre viewer and says so in both channels", async () => {
    const viewer = new FakeBookViewer();
    const client = await connect(viewer);
    const result = await client.callTool({
      name: "calibre_open_book",
      arguments: { book_id: 42, library_id: "My_Books", format: "PDF" },
    });
    expect(result.isError).toBeFalsy();
    expect(result.content).toEqual([
      {
        type: "text",
        text: "Opened Book 42 (PDF) of Library My_Books in the Calibre viewer: calibre://view-book/My_Books/42/PDF",
      },
    ]);
    expect(result.structuredContent).toEqual({
      library_id: "My_Books",
      book_id: 42,
      format: "PDF",
      url: "calibre://view-book/My_Books/42/PDF",
    });
    expect(viewer.opened).toEqual(["calibre://view-book/My_Books/42/PDF"]);
  });

  it("answers a viewer that cannot be launched with viewer_unavailable", async () => {
    const viewer = new FakeBookViewer();
    viewer.failWith("open exited with code 1");
    const client = await connect(viewer);
    const result = await client.callTool({ name: "calibre_open_book", arguments: { book_id: 42 } });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([
      {
        type: "text",
        text: "[viewer_unavailable] Could not open the Calibre viewer: open exited with code 1. Is Calibre installed on this computer? Its installer registers the calibre:// links the viewer opens.",
      },
    ]);
  });

  it("is app-only, so the model never sees it", async () => {
    const client = await connect(new FakeBookViewer());
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === "calibre_open_book")?._meta?.["ui"]).toEqual({ visibility: ["app"] });
    expect(modelFacingTools(tools).map((t) => t.name)).not.toContain("calibre_open_book");
  });
});

describe("calibre_open_book failures (#24 survivors)", () => {
  it("answers a Format the Book lacks with format_not_found naming the ones it has", async () => {
    const client = await connect(new FakeBookViewer());
    const result = await client.callTool({ name: "calibre_open_book", arguments: { book_id: 42, format: "MOBI" } });
    expect(result.content).toEqual([
      { type: "text", text: "[format_not_found] Book 42 has no MOBI Format; it has EPUB, PDF." },
    ]);
  });

  it("answers a Library the Content Server does not serve with library_not_found naming it", async () => {
    const client = await connect(new FakeBookViewer());
    const result = await client.callTool({ name: "calibre_open_book", arguments: { book_id: 42, library_id: "Nope" } });
    expect(result.content).toEqual([
      expect.objectContaining({ text: expect.stringMatching(/^\[library_not_found\] .*"Nope"/) }),
    ]);
  });
});
