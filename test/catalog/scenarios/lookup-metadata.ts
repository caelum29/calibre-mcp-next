// Catalog scenarios of calibre_lookup_metadata; the order is the one the catalog property takes (its first is used).
import { TEXT_EXTRACTOR } from "../../../src/app/ports/converters.js";
import { aBook } from "../../fakes/builders.js";
import { FakeContentServer } from "../../fakes/fake-content-server.js";
import { FakeTextExtractor } from "../../fakes/fake-text-extractor.js";
import { fakeSettings } from "../../helpers.js";
import { myBooks, work, MY } from "../shelves.js";
import type { Scenario } from "./scenario.js";

const ISBN = "9780306406157";

/** My_Books holds a Book found by ISBN (201), one found by its slug title (202), one with no key (203) and one no source knows (204). */
const lookupShelf = () =>
  new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    books: {
      [myBooks.id]: [
        aBook({ id: 201, title: "215479-01", authors: ["Unknown"], identifiers: { isbn: ISBN } }),
        aBook({ id: 202, title: "modular-monoliths", authors: ["Unknown"], formats: [] }),
        aBook({ id: 203, title: "795731065", formats: [] }),
        aBook({ id: 204, title: "Qzxv Wplkj", formats: [] }),
      ],
    },
    lookups: {
      [myBooks.id]: [
        {
          bookId: 201,
          query: { identifiers: { isbn: ISBN } },
          found: {
            candidates: [
              {
                title: "Error-Correction Coding",
                authors: ["George C. Clark", "J. Bibb Cain"],
                publisher: "Springer",
                published: "1981-06-30",
                series: { name: "Applications of Communications Theory", index: 2 },
                identifiers: { isbn: ISBN, google: "gB_0" },
              },
            ],
            ignoredFields: [],
          },
        },
        {
          bookId: 202,
          query: { title: "modular monoliths" },
          found: { candidates: [{ title: "Modular Monoliths", publisher: "Pragmatic" }], ignoredFields: [] },
        },
      ],
    },
  });

const ports = () => [{ token: TEXT_EXTRACTOR, value: new FakeTextExtractor() }];

const lookup = (title: string, bookId: number, over: Partial<Scenario> = {}): Scenario => ({
  title,
  tool: "calibre_lookup_metadata",
  args: { book_id: bookId },
  server: lookupShelf,
  ports,
  logged: { ...MY, bookIds: [bookId] },
  ...over,
});

export const lookupMetadataScenarios: Scenario[] = [
  lookup("a proposal by the stored ISBN, writes off", 201),
  lookup("a proposal by a de-slugged title, writes on", 202, { settings: { ...fakeSettings, writeEnabled: true } }),
  lookup("nothing to look the Book up by", 203),
  lookup("a Book no source knows", 204),
  lookup("unknown id", 9999),
  lookup("unknown Library", 201, { args: { book_id: 201, library_id: "Nope" }, logged: { bookIds: [201] } }),
];
