# One pdfinfo run per added PDF

`calibre_add_books` keeps two pdfinfo runs and two temporary copies per PDF it probes: one by the
`MetadataReader` (title and authors for the duplicate check), one by the `TextExtractor` (the page
count that bounds the ISBN scan, #233). The project does not merge them into one probe.

## Why this is out of scope

The duplicate costs about 47 ms of CPU and one extra temp write per PDF, measured on a 65 MB,
878-page PDF (#260), and adds almost no wall time because `probeOf` in `src/app/add-books.ts` runs
both reads in parallel. A call adds at most 20 files (`MAX_FILES` in `src/tools/add-books.tool.ts`).
Removing the duplicate changes a port contract for a saving no call notices: a probe port that
returns title, authors and page count, or an extractor bound that takes a page count from outside,
or a text extractor that also reports metadata, which mixes two concerns in one port. Sharing only
the temp copy saves the write but not the second run, and ties two adapters' temp files together.

## Reopen if

- A path runs both reads per file over many files (a Library-wide recovery scan, #238), so the
  duplicate scales with the Library instead of a 20-file call.
- A profile of `calibre_add_books` shows pdfinfo, or the temp writes of large files, as a
  measurable share of a call's wall time.

## Prior requests

- #260: "Add path runs pdfinfo twice per PDF (metadata and page count)"
- #261: duplicate of #260
