// What a set-fields respelling touches in the fake (#363): only Books whose names change are new
// objects, so a bulk write over a large Library does not clone every Book that shares an item.
import { describe, expect, it } from "vitest";
import { aBook, aLibrary } from "./builders.js";
import { respellItems } from "./category-items.js";
import { FakeContentServer } from "./fake-content-server.js";

const FIELDS = ["tags", "series", "publisher", "authors", "#shelf", "#genre"];

const twin = (id: number, tags: string[]) =>
  aBook({
    id,
    tags,
    series: { name: "Dune", index: id },
    publisher: "Ace",
    authors: ["Frank Herbert", "Brian Herbert"],
    customFields: [
      { key: "#shelf", name: "Shelf", datatype: "text", value: "Desert" },
      { key: "#genre", name: "Genre", datatype: "text", value: ["SF", "Epic"] },
    ],
  });

describe("respellItems (#363)", () => {
  it.each(FIELDS)("hands back every Book as the same object when %s is spelled alike on all", (field) => {
    const written = twin(1, ["Python", "to-check"]);
    const books = [written, twin(2, ["Python"]), twin(3, ["Python", "Epic"])];
    const after = respellItems(books, written, [field]);
    expect(after.map((book, at) => book === books[at])).toEqual([true, true, true]);
  });

  it("makes a new object only of the carriers in another case", () => {
    const written = twin(1, ["python"]);
    const books = [written, twin(2, ["Python", "Epic"]), twin(3, ["python"]), twin(4, ["Epic"]), twin(5, ["PYTHON"])];
    const after = respellItems(books, written, ["tags"]);
    expect(after.map((book) => book.tags)).toEqual([["python"], ["python", "Epic"], ["python"], ["Epic"], ["python"]]);
    expect(after.map((book, at) => book === books[at])).toEqual([true, false, true, true, false]);
  });

  it("has set-fields stamp the Books it respelled, and no other carrier", async () => {
    const library = aLibrary({ id: "lib" });
    const books = [twin(1, ["Epic"]), twin(2, ["Python"]), twin(3, ["python"]), twin(4, ["PYTHON"])];
    const fake = new FakeContentServer({
      info: { libraries: [library], defaultLibraryId: "lib" },
      books: { lib: books },
      now: () => Date.UTC(2030, 0, 2),
    });
    await fake.setFields({ libraryId: "lib", bookId: 1, changes: { tags: ["python"] } });
    const summaries = await fake.bookSummaries("lib", [1, 2, 3, 4]);
    const stamped =
      summaries.ok && summaries.value.map((book) => book.lastModified === "2030-01-02T00:00:00.000+00:00");
    expect(stamped).toEqual([true, true, false, true]);
  });

  it("keeps an item a value names twice once", () => {
    const written = twin(1, ["Python", "Python", "Epic"]);
    expect(respellItems([written], written, ["tags"]).map((book) => book.tags)).toEqual([["Python", "Epic"]]);
  });
});
