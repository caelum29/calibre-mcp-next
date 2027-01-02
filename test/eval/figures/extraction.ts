// The interface an extraction of Figures is measured through, and its two kinds: one that reads the Book files,
// and one that repeats answers recorded before, which is how the Old server is scored here.

import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";

import { box, type GoldenBook } from "./golden-set.js";

// an answer is recorded as it came, so its Caption may hold what the golden set refuses
const answer = { label: z.string(), caption: z.string() };
const extractedFigure = z.union([
  // no box: the extraction placed no crop; tokens: what its image costs at the standard size
  z.strictObject({ ...answer, page: z.number().int(), box: box.optional(), tokens: z.number().int().optional() }),
  z.strictObject({ ...answer, document: z.string(), image: z.string() }),
]);
const recorded = z.object({
  books: z.array(z.object({ library: z.string(), book: z.number().int(), figures: z.array(extractedFigure) })),
});

/** One captioned Figure an extraction returned; a PDF's has a page, an EPUB's a document and an image file. */
export type ExtractedFigure = z.infer<typeof extractedFigure>;

/** A Book file of the golden set, its path resolved. */
export type BookFile = Pick<GoldenBook, "library" | "book" | "format"> & {
  path: string;
  /** The pages of its Golden figures, the only ones a box is asked for; none for an EPUB. */
  pages: ReadonlySet<number>;
};

/** An extraction of Figures, as the runner asks it. */
export interface Extraction {
  /** Why it cannot read this Book file, or undefined when it can; the whole tier is skipped for one. */
  missing(file: BookFile): string | undefined;
  /** Why it has no Figures code for this kind of Book file yet; the tier runs without such a Book. */
  unsupported(file: BookFile): string | undefined;
  /** Every captioned Figure of the file. */
  figuresOf(file: BookFile): Promise<ExtractedFigure[]>;
}

const nameOf = ({ library, book }: Pick<BookFile, "library" | "book">) => `${library} ${book}`;

const supportsAll = () => undefined;

/** An extraction that reads the Book files with `read`; undefined while no Figures code is connected. */
export function fromBookFiles(
  read: Extraction["figuresOf"] | undefined,
  unsupported: Extraction["unsupported"] = supportsAll,
): Extraction {
  const missing = (file: BookFile) => {
    if (!existsSync(file.path)) return `no book file of ${nameOf(file)} at ${file.path}`;
    return read === undefined ? "no Figures code is connected yet" : undefined;
  };
  return { missing, unsupported, figuresOf: (file) => read?.(file) ?? Promise.reject(new Error(missing(file))) };
}

/** An extraction that repeats the answers recorded in the JSON files at `paths`. */
export function fromAnswers(paths: readonly string[]): Extraction {
  const books = paths.flatMap((path) => recorded.parse(JSON.parse(readFileSync(path, "utf8"))).books);
  const answers = new Map(books.map((book) => [nameOf(book), book.figures]));
  const missing = (file: BookFile) =>
    answers.has(nameOf(file)) ? undefined : `the recorded answers hold no ${nameOf(file)}`;
  return { missing, unsupported: supportsAll, figuresOf: (file) => Promise.resolve(answers.get(nameOf(file)) ?? []) };
}
