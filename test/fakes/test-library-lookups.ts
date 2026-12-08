// What Calibre 9.20 metadata sources found for the Test library lookups #457 recorded
// (test/fixtures/content-server/post-metadata-download-status-*), as the HTTP adapter reads them: the
// FakeContentServer answers the same lookups with them, so the contract holds for both.
import type { MetadataLookup } from "../../src/domain/curation/metadata-lookup.js";
import type { FakeLookup } from "./fake-content-server.js";
import { LOOKUP_BY_ISBN, LOOKUP_BY_TITLE, LOOKUP_NOTHING } from "./record-targets.js";

const BY_ISBN: MetadataLookup = {
  candidates: [
    {
      title: "Structure and Interpretation of Computer Programs - 2nd Edition",
      authors: ["Harold Abelson", "Gerald Jay Sussman", "Julie Sussman"],
      publisher: "MIT Press",
      published: "1996-07-25",
      rating: 5,
      tags: ["Computers", "Computer Science", "Programming", "Algorithms", "Compilers"],
      identifiers: {
        google: "iL34DwAAQBAJ",
        isbn: "9780262510875",
        amazon: "0262510871",
      },
      languages: ["English"],
      comments:
        "<p><em>Structure and Interpretation of Computer Programs</em> has had a dramatic impact on computer science curricula over the past decade. This long-awaited revision contains changes throughout the t… (shortened by the recorder)",
    },
    {
      title: "[0262510871] [9780262510875] Structure and Interpretation of Computer Programs - 2nd Edition-Paperback",
      authors: ["Unknown Author"],
      identifiers: {
        amazon: "B07L6PGYBN",
      },
      languages: ["English"],
    },
  ],
  ignoredFields: ["tags"],
};

const BY_TITLE: MetadataLookup = {
  candidates: [
    {
      title: "Discrete Mathematics: An Open Introduction",
      authors: ["Oscar Levin"],
      publisher: "Independently published",
      published: "2018-12-31",
      rating: 4,
      identifiers: {
        amazon: "1792901690",
        isbn: "9781792901690",
      },
      languages: ["English"],
      comments:
        '<p><strong>Note: This is the 3rd edition</strong>. If you need the 2nd edition for a course you are taking, it can be found as a "other format" on amazon, or by searching its isbn: 1534970746</p>\n<p>T… (shortened by the recorder)',
    },
    {
      title: "An Introduction to Discrete Mathematics",
      authors: ["Dalton Kozak"],
      published: "2025-03-20",
      identifiers: {
        amazon: "B0F24TR6SJ",
      },
      languages: ["English"],
      comments:
        "<p>Discrete mathematics forms the backbone of modern computer science, cryptography, combinatorics, and logic. Whether you're a student, educator, or professional seeking a deeper understanding of the… (shortened by the recorder)",
    },
    {
      title: "Discrete Mathematics: An Open Introduction for Teachers",
      authors: ["Oscar Levin"],
      publisher: "CreateSpace Independent Publishing Platform",
      published: "2018-07-30",
      rating: 5,
      identifiers: {
        amazon: "1724572636",
        isbn: "9781724572639",
      },
      languages: ["English"],
      comments:
        "<p>Note: This is a custom edition of Levin's full Discrete Mathematics text, arranged specifically for use in a discrete math course for future elementary and middle school teachers. (It is NOT a new … (shortened by the recorder)",
    },
    {
      title: "Discrete Mathematics",
      authors: ["Oscar Levin"],
      publisher: "Chapman and Hall/CRC",
      published: "2025-03-05",
      rating: 4,
      identifiers: {
        amazon: "1032966165",
        isbn: "9781032966168",
      },
      languages: ["English"],
      comments:
        "<p>Discrete Mathematics: An Open Introduction, Fourth Edition aims to provide an introduction to select topics in discrete mathematics at a level appropriate for first or second year undergraduate mat… (shortened by the recorder)",
    },
  ],
  ignoredFields: ["tags"],
};

const NOTHING: MetadataLookup = {
  candidates: [],
  ignoredFields: ["tags"],
};

/** The lookups of the Test library: Book 14 by ISBN, Book 12 by title and author, Book 9 finding nothing. */
export const TEST_LIBRARY_LOOKUPS: readonly FakeLookup[] = [
  { bookId: 14, query: LOOKUP_BY_ISBN, found: BY_ISBN },
  { bookId: 12, query: LOOKUP_BY_TITLE, found: BY_TITLE },
  { bookId: 9, query: LOOKUP_NOTHING, found: NOTHING },
];
