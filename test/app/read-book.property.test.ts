// Property (#21, ADR-0018): for any Book text and window size, following Cursors from the start
// to the end gives the whole text exactly once, in order, and the last window has no Cursor.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { readBook } from "../../src/app/read-book.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const library = aLibrary({ id: "L", name: "L" });

describe("readBook, followed to the end", () => {
  it("returns any Book text exactly once, in order", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          text: fc.string({ unit: "grapheme", minLength: 1, maxLength: 3000 }),
          maxChars: fc.integer({ min: 2, max: 500 }),
        }),
        async ({ text, maxChars }) => {
          const server = new FakeContentServer({ info: { libraries: [library], defaultLibraryId: library.id } });
          const texts = new FakeBookTextSource({ "L/1": { epub: text } });
          let read = "";
          let cursor: string | undefined;
          for (let calls = 0; calls <= text.length; calls++) {
            const window = await readBook(
              { libraries: createLibraryResolver({ server }), texts },
              { id: 1, maxChars, cursor },
            );
            if (!window.ok) throw new Error(JSON.stringify(window.error));
            read += window.value.text;
            if (window.value.nextCursor === null) break;
            cursor = window.value.nextCursor;
          }
          expect(read).toBe(text);
        },
      ),
      { numRuns: 60 },
    );
  });
});
