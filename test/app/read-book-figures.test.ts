// Use-case seam (#969): the Figures a window of a Book text names, each with the Handle calibre_list_figures gives it:
// those whose place is inside the window, none when they cannot be read. Over in-memory fakes.
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { listFigures } from "../../src/app/list-figures.js";
import { readBook, type ReadBookRequest } from "../../src/app/read-book.js";
import type { BookWindow } from "../../src/domain/reading/book-window.js";
import type { Figure } from "../../src/domain/figures/book-figures.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeFigureInventorySource } from "../fakes/fake-figure-inventory-source.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

const TEXT = [
  "A word before it all.\n",
  "Ferries\nFigure 1.1. The first ferry.\nFigure 1.2. A lantern.\n",
  "Harbours\nFigure 2.1. The pier at noon.\n",
]
  .map((page) => `${page}\f`)
  .join("");
const at = (words: string): number => TEXT.indexOf(words);

const FERRY = { index: 0, page: 2, label: "1.1", caption: "The first ferry.", offset: at("Figure 1.1") };
const LANTERN = { index: 2, page: 2, label: "1.2", caption: "A lantern.", offset: at("Figure 1.2") };
// its Caption is lost in the Book text
const ROPE = { index: 3, page: 2, label: "1.3", caption: "A coil of rope." };
const PIER = { index: 5, page: 3, label: "2.1", caption: "The pier at noon.", offset: at("Figure 2.1") };

function setup(figures: Figure[] = [FERRY, LANTERN, ROPE, PIER]) {
  const server = new FakeContentServer({ info: { libraries: [myBooks], defaultLibraryId: myBooks.id } });
  const texts = new FakeBookTextSource({ "My_Books/1": { pdf: TEXT, epub: TEXT } });
  const inventories = new FakeFigureInventorySource(texts, { "My_Books/1": { figures } });
  const ports = { libraries: createLibraryResolver({ server }), texts, inventories };
  const read = async (request: Partial<ReadBookRequest> = {}): Promise<BookWindow> => {
    const result = await readBook(ports, { id: 1, ...request });
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const handles = async (): Promise<string[]> => {
    const list = await listFigures(ports, { id: 1, limit: 100 });
    return list.ok ? list.value.figures.map((f) => f.handle) : [];
  };
  return { inventories, read, handles };
}

const labels = ({ figures }: BookWindow): string[] | undefined => figures?.listed.map((f) => f.label);

describe("the Figures of a window", () => {
  it("names those placed in it, with the Handles calibre_list_figures gives them", async () => {
    const { read, handles } = setup();
    const [ferry, lantern] = await handles();
    const window = await read({ offset: at("Ferries"), until: at("Harbours") });
    expect(window.figures).toEqual({
      listed: [
        { handle: ferry, label: "1.1", caption: "The first ferry." },
        { handle: lantern, label: "1.2", caption: "A lantern." },
      ],
      unlisted: 0,
    });
  });

  it("takes a Figure at the window's first character and leaves the one at its end", async () => {
    const { read } = setup();
    expect(labels(await read({ offset: at("Figure 1.2"), until: at("Figure 2.1") }))).toEqual(["1.2"]);
  });

  it("names none in a window without one", async () => {
    const { read } = setup();
    expect((await read({ until: at("Ferries") })).figures).toBeUndefined();
  });

  it("names none in a Format without an inventory", async () => {
    const { read } = setup();
    expect((await read({ format: "epub" })).figures).toBeUndefined();
  });

  it("asks for no inventory of a Format that has none", async () => {
    const { read, inventories } = setup();
    await read({ format: "epub" });
    expect(inventories.requests).toEqual([]);
  });

  it("reads the window all the same when the Figures cannot be read", async () => {
    const { read, inventories } = setup();
    inventories.failWith({ code: "extraction_failed", retryable: false, format: "pdf", detail: "broken" });
    const window = await read();
    expect([window.text, window.figures]).toEqual([TEXT, undefined]);
  });

  it("says that the Figures could not be read, so that the window is not taken for one without any", async () => {
    const { read, inventories } = setup();
    inventories.failWith({ code: "extraction_failed", retryable: false, format: "pdf", detail: "broken" });
    expect(await read()).toMatchObject({ figuresUnread: true });
  });

  it("says so for an inventory of another Book text too", async () => {
    const { read, inventories } = setup();
    inventories.ofAnotherText();
    expect(await read()).toMatchObject({ figuresUnread: true });
  });

  it("does not say so of a window that has no Figure, nor of a Format that has no inventory", async () => {
    const { read } = setup();
    expect(await read({ until: at("Ferries") })).not.toHaveProperty("figuresUnread");
    expect(await read({ format: "epub" })).not.toHaveProperty("figuresUnread");
  });

  it("gives a Figure inventory that is not cached 5 seconds to be read, so that reading does not wait for it", async () => {
    const { read, inventories } = setup();
    await read();
    expect(inventories.requests.at(-1)?.figuresMs).toBe(5000);
  });

  it("names none of an inventory of another Book text, whose offsets point elsewhere", async () => {
    const { read, inventories } = setup();
    inventories.ofAnotherText();
    expect((await read()).figures).toBeUndefined();
  });

  it("names the first 10 and counts the others", async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ ...FERRY, index: i, label: `1.${i}` }));
    const { read } = setup(many);
    const { figures } = await read();
    expect([figures?.listed.map((f) => f.label).at(-1), figures?.listed.length, figures?.unlisted]).toEqual([
      "1.9",
      10,
      2,
    ]);
  });

  it("gives a long Caption on one line, cut at 100 characters", async () => {
    const { read } = setup([{ ...FERRY, caption: `A\n${"b".repeat(200)}` }]);
    const { figures } = await read();
    expect(figures?.listed[0]?.caption).toBe(`A ${"b".repeat(97)}…`);
  });
});
