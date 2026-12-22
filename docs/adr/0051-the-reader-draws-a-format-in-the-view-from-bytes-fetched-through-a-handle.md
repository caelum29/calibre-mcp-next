---
status: accepted
date: 2026-12-17
---

# The Reader draws a Format in the view from bytes fetched through a Handle

Amended by [#715](https://github.com/caelum29/calibre-mcp-next/issues/715): the text content of
`calibre_show_book` carries the section name and, opened at an offset, the quote there, both inside the
Untrusted fence.

Amended with Artem on 2026-12-22, after an architecture review: the Handle names the opened place too,
and the view takes that place from an app-only tool, never from the text written for the model. See
"The place comes through the Handle" below.

Decided with Artem on 2026-12-17, grilling [#707](https://github.com/caelum29/calibre-mcp-next/issues/707)
(rounds 1 and 2).

Artem asked for a [Reader](../../GLOSSARY.md): a Widget like the `pdf-viewer` MCP App, which the model opens
at a place in a Book of the Library, the human reads beside the chat, and which tells the model where the
human is and what they selected. The first choice was whether the Reader is Calibre's own viewer or one of
ours. Calibre's viewers cannot be drawn in a view of this server: Claude lets a local server's view frame no
site at all, so the Content Server's web reader stays out, and the desktop viewer is a native window
([calibre-viewer-in-chat.md](../research/calibre-viewer-in-chat.md) §1, §8). Framing the web reader would
need this server as a remote connector behind a public tunnel, a feature Claude offers custom connectors
only for some organizations, and `--enable-local-write` would then trust every tunnelled request
(§2). Bundling Calibre's compiled reader into our view would make the view GPL (§9). So the Reader is ours,
and Calibre is where its bytes, Fields and Outline come from. Target: the Code tab of the Claude desktop app;
whatever works elsewhere is a bonus.

## Decision

- **The view draws the Format itself.** A PDF is drawn by pdf.js (Apache-2.0), page by page as printed.
  v1 shows PDF only; the next step adds [foliate-js](https://github.com/johnfactotum/foliate-js) (MIT) for
  EPUB, AZW3/MOBI, FB2 and CBZ, while PDF stays on pdf.js, whose foliate-js adapter is experimental. A
  Book with no PDF in v1 gets an error that points to `calibre_read_book`. pdf.js is inlined in the view's
  HTML, so the Reader works offline and its version is pinned; no script comes from a CDN.
- **Bytes come through an app-only tool that resolves a signed Handle**, as every Widget's data does
  ([ADR-0012](0012-widgets-resolve-handles-not-caches.md)). The Handle names the Library, the Book, the
  Format and the file's version; a chunk asked for after the file changed is refused with a message to open
  the Book again, never a mix of two versions. Each chunk is one HTTP Range request to the Content Server's
  `/get/<FORMAT>` route, so the first page shows after the file's end and that page's bytes, pdf.js fetches
  the rest in the background for instant paging and search, and the server keeps nothing between calls.
  No copy of the file in the Data directory.
- **A new model tool, `calibre_show_book(book_id, page?, offset?, highlight?)`, opens it**, in a new
  Toolset `reader`, on by default, so a client that draws no Widgets can turn it off (`reading` is the
  Toolset of the text tools; the two are separate on purpose). `offset` is a character offset as a Passage
  or an Outline section gives it; the server turns it into a PDF page through the page breaks of the PDF's
  Book text. `highlight` is a quote the Reader marks on that page for the moment; nothing is saved. Not
  `_meta.ui` on `calibre_read_book`, which the agent calls in loops and would draw a Reader per window.
- **The text result is complete without the Widget** ([ADR-0010](0010-results-readable-in-both-channels.md))
  and short: the Book, the Format, "PDF page N of M", the section's title, and how to read that place with
  `calibre_read_book`. No page text: the agent usually opens a place it has already read.
- **Reader state goes to the model through `ui/update-model-context`**: the Book, the PDF page, the
  section, the search, and the human's selected text (at most 2,000 characters, with 200 before and after)
  as Book text inside the Untrusted fence. Sent after the human pauses, not on every change. No page image
  and no page text on every turn.
- **The model does not drive a Reader that is already open.** To show another place it calls
  `calibre_show_book` again and Claude draws a new view. Driving an open Reader (pdf-viewer's `interact`)
  needs one place both server processes of the Claude desktop app see, a queue in the Data directory, which
  is state between calls: its own grilling and ADR, after this one has been used.
- **Highlights and bookmarks are not saved**, in Calibre or here.
  [ADR-0024](0024-content-server-endpoints-map-to-task-tools.md) keeps writing Annotations out of this
  server, and that stands. The human's Calibre highlights in the Reader wait for #173.
- **The pane.** The Reader offers `fullscreen`, which the Claude desktop app shows as a pane beside the
  chat. The Cover board and the Book card get it in a ticket of their own.

## The place comes through the Handle

Claude Desktop hands a view the result's text without `structuredContent`, but gives the view's own tool
calls their whole answer ([ADR-0012](0012-widgets-resolve-handles-not-caches.md)). The Cover board and the
Book card take only the Handle from the text. The Reader also read the PDF page, the offset, the Library,
the Book, the section and the highlight out of the model's sentences, so Book text that looked like such a
sentence could pass for it (three fixes in
[#764](https://github.com/caelum29/calibre-mcp-next/pull/764)), and a reworded sentence could break the view.

- **The Handle names what was opened**: beside the file and its version, the PDF page, the offset and the
  highlight when given, and whether the PDF had Book text, so that a scan is not converted again. The view
  reads nothing else from the result. The highlight makes the Handle longer, by about 830 characters at worst.
- **`calibre_reader` answers the place**: its page, its section and the quote to mark. The view asks for it
  while pdf.js opens the file. When it fails, the Reader shows its error with "Try again" instead of pages
  with no header, since it fails mostly when Calibre does not answer and the bytes fail with it.
- **Opened at an offset with no highlight, the Reader marks the Book text there.** The text result says so.
  The Reader state tells that mark when it was made, and `Highlight: none.` when the quote was not found,
  as the model did not ask for one.
- **The mark is the match nearest to the offset**, or the first one when opened by page. Letters and digits
  are compared, so that ligatures and line ends do not matter. When the whole quote is not on the page, its
  first 40 characters are looked for, and the Reader state says that only its start is marked.
- **Opened at an offset, the section is the one that holds it** in the sidebar and the Reader state too, until
  the human turns the page. After that, or opened by page, it is the last section that starts on the page or
  before it.

The place is not decided in the view from the parts of the result: that needs either `structuredContent`,
which is stripped, or the sentences.

## Considered options

- **Calibre's web reader framed in the view**: refused by Claude for a local server; possible only as a
  remote connector through a tunnel, with organization gating and a write hole (above).
- **Calibre's desktop viewer driven from outside** (a companion launched with `calibre-debug -e`, a Content
  server plugin, a Lookup source pointing at this server, Chrome DevTools Protocol): it keeps every Calibre
  feature, but the window stays beside the chat, the companion is GPL and depends on the viewer's internals.
  A possible add-on later, not the Reader.
- **Book text or page images instead of pdf.js**: plain text loses the page as printed; images lose
  selection and search.
- **The whole file per open, or a cached copy**: the first is slow to the first page of a large PDF, the
  second is a cache to size and evict.
