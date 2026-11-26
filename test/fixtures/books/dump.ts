// Writes every synthetic book to disk, to open in Calibre or run a converter on by hand:
// `pnpm books:dump [dir]`, default `assets/synthetic-books/` (gitignored). Also writes an index.tsv
// with each file's kind and what a reader should do with it.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { BOOK_VARIANTS } from "./variants.js";

const out = resolve(process.argv[2] ?? join(import.meta.dirname, "../../../assets/synthetic-books"));
mkdirSync(out, { recursive: true });

const index = ["file\tkind\texpect"];
for (const variant of BOOK_VARIANTS) {
  const file = `${variant.id}.${variant.format}`;
  writeFileSync(join(out, file), await variant.build());
  index.push(`${file}\t${variant.kind}\t${variant.expect}`);
}
writeFileSync(join(out, "index.tsv"), `${index.join("\n")}\n`);
process.stdout.write(`Wrote ${BOOK_VARIANTS.length} books to ${out}\n`);
