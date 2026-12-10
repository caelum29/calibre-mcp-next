// The import folder (#571, ADR-0047): a small folder of ebook files and of every entry folder mode
// skips, for the LocalFiles walk contract, the calibre_add_books tool test and the later folder
// tickets. Built in code like the other synthetic books (README there): nothing generated is
// committed. `writeImportFolder` puts it on disk; the fake reads the same tree.
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { SkipCounts } from "../../../src/domain/write/add-folder.js";
import { buildEpub } from "../books/epub.js";
import { buildPdf } from "../books/pdf.js";

/** The folder's entries, by path relative to it, and the files its links lead to outside the Add root. */
export interface ImportFolderTree {
  files: Record<string, Uint8Array>;
  /** A link's path relative to the folder, to the name of a file in the `outside` folder. */
  linksOut: Record<string, string>;
  outside: Record<string, Uint8Array>;
}

const text = (content: string): Uint8Array => new TextEncoder().encode(content);

/** The Library Book `Fiction/The Time Machine.epub` duplicates: Test library Book 9. */
export const TIME_MACHINE = { bookId: 9, title: "The Time Machine", authors: ["H. G. Wells"] } as const;

const PRACTICE_TEXT = [
  "Go in Practice",
  "Matt Butcher and Matt Farina",
  "ISBN 978-0-306-40615-7",
  "Chapter 1. Getting into Go: the language, its tooling and the way its programs are laid out.",
  "Chapter 2. A solid foundation: command-line applications, configuration and working with servers.",
  "Chapter 3. Concurrency in Go: goroutines, channels and the patterns that keep them under control.",
];

/** The tree, built fresh: two PDFs and three EPUBs to add, and one entry of each kind to skip. */
export async function importFolderTree(): Promise<ImportFolderTree> {
  const lighthouse = buildEpub({ id: "lighthouse", title: "The Lighthouse", author: "Test Author" });
  return {
    files: {
      // a PDF with a text layer and an ISBN
      "go-in-practice.pdf": await buildPdf({ title: "Go in Practice", pages: [{ lines: PRACTICE_TEXT }] }),
      // a scan: one page that holds only an image, so no text layer
      "scan-0001.pdf": await buildPdf({ title: "", pages: [{ image: true }] }),
      // the same bytes under two names (#573 tells them apart)
      "the-lighthouse.epub": lighthouse,
      "the-lighthouse (1).epub": lighthouse,
      // in a sub-folder, and a duplicate of a Test library Book
      "Fiction/The Time Machine.epub": buildEpub({
        id: "time-machine",
        title: TIME_MACHINE.title,
        author: TIME_MACHINE.authors[0],
      }),
      ".DS_Store": text("Finder settings"),
      ".hidden.epub": lighthouse,
      ".cache/cached.pdf": text("a cached copy"),
      "big-download.pdf.part": text("half of a PDF"),
      "novel.epub.crdownload": text("half of an EPUB"),
      "empty.pdf": new Uint8Array(),
      "notes.txt": text("books to read next"),
    },
    linksOut: { "escape.pdf": "secret.pdf" },
    outside: { "secret.pdf": text("a private file") },
  };
}

/** What a walk of the import folder finds: its ebook files in path order, and the skipped counts. */
export const IMPORT_FOLDER_WALK = {
  files: [
    "Fiction/The Time Machine.epub",
    "go-in-practice.pdf",
    "scan-0001.pdf",
    "the-lighthouse (1).epub",
    "the-lighthouse.epub",
  ],
  skipped: { hidden: 3, partial: 2, not_ebook: 1, empty: 1, link_out_of_root: 1 } satisfies SkipCounts,
};

/** Where the folder lies: `root` is the Add root, `folder` the import folder in it, `outside` no root. */
export interface ImportFolderPlaces {
  root: string;
  folder: string;
  outside: string;
}

/** The places under `base`: base/books is the Add root, base/books/Scans the folder, base/private outside. */
export const importFolderPlaces = (base: string): ImportFolderPlaces => ({
  root: `${base}/books`,
  folder: `${base}/books/Scans`,
  outside: `${base}/private`,
});

/** Writes `bytes` at `path`, making its folders. */
function write(path: string, bytes: Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
}

/** Writes the tree under `base` (an existing, empty folder) and says where it lies. */
export function writeImportFolder(base: string, tree: ImportFolderTree): ImportFolderPlaces {
  const places = importFolderPlaces(base);
  for (const [relative, bytes] of Object.entries(tree.files)) write(join(places.folder, relative), bytes);
  for (const [name, bytes] of Object.entries(tree.outside)) write(join(places.outside, name), bytes);
  for (const [relative, name] of Object.entries(tree.linksOut)) {
    symlinkSync(join(places.outside, name), join(places.folder, relative));
  }
  return places;
}
