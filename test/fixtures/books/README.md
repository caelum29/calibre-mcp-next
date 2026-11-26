# Synthetic test books

PDFs and EPUBs built in code, clean and broken, for the tests of text extraction (ADR-0004). Nothing
generated is committed: `variants.ts` lists every book, `pnpm books:dump` writes them to
`assets/synthetic-books/` (gitignored) to try by hand in Calibre.

- `pdf.ts`, `epub.ts` (with `zip.ts`), `image.ts`: builders. `bytes.ts`: byte-level breakers.
- `variants.ts`: one row per book. `kind` is `clean` (text must come out), `recovered` (damaged, text
  still comes out) or `broken` (no text; say why). `expect` says it in words; a `broken` row also
  names the ErrorCode extraction gives it in `code`.
- `font/`: a Liberation Sans subset (Latin, Cyrillic, the fi and fl ligatures), SIL OFL 1.1, the only
  committed binary. Made with `pyftsubset` (fonttools) from Liberation Sans 2.1.5.
- `variants.test.ts` checks the catalog; with `pdftotext` installed it runs every PDF through it, and
  `RUN_CALIBRE_TESTS=1` adds every EPUB through `ebook-convert`. `test/app/book-text-converters.test.ts`
  runs the rows through the Book text use-case with the real converters and checks each `code`.
- Add a book by adding a row. Never change an existing id: tests name rows by id.
