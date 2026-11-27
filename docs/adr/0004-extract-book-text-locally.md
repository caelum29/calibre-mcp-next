---
status: accepted
date: 2026-11-25
---

# Extract Book text locally after downloading the format from the Content Server

Book text comes from downloading the Format over the Content Server (GUI-safe) and converting it
locally: `pdftotext` (poppler) for PDF, else Calibre's `ebook-convert`; `ebook-convert` for EPUB and
other formats. The result is normalised and cached in the server's persistent data directory, so a
Cursor walking a book does not reconvert it and the cache survives restarts. Extraction sits behind a
`TextExtractor` port, so another source can be added without touching use-cases. The old server's
PyMuPDF bridge is dropped: it added Python to the runtime for a fallback, and the status tool names a
missing converter instead (not built yet: [#111](https://github.com/caelum29/calibre-mcp-next/issues/111);
until then a read of a Book whose converter is missing returns `converter_missing`).

## Considered options

- **The Content Server's `/book-manifest` (the web reader's conversion):** needs nothing installed
  locally, but it is asynchronous (queue a job, then poll), its spine files are HTML serialised to JSON
  by a Calibre C extension (`html_as_json`, versioned by `RENDER_VERSION`, undocumented), Calibre evicts
  a rendered book after 24 hours unread, and PDF goes through Calibre's own converter. Checked in
  calibre `src/calibre/srv/books.py` and `render_book.py` on master, 2026-11-25. A possible second
  adapter if a server without local Calibre is ever needed.

## Consequences

The server must run where `ebook-convert` (and, for good PDF text, poppler) is installed, normally the
machine that runs Calibre.
