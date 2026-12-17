# A reader Widget: facts for the grilling round

Decided in [ADR-0051](../adr/0051-the-reader-draws-a-format-in-the-view-from-bytes-fetched-through-a-handle.md); this note keeps the detail behind it.

Status: research note, 2026-12-17, for [#707](https://github.com/caelum29/calibre-mcp-next/issues/707) (grill: a Reader Widget like pdf-viewer). It gathers the facts behind a choice between
a reader Widget of our own, Calibre's web reader embedded in a Widget, and the desktop viewer opened
at a position. It decides nothing. Basis: `main` at `332e75e0`, Calibre 9.20.0, poppler 26.11.0,
`modelcontextprotocol/ext-apps` at `7ddbd2d` (v2.2.0, 2026-12-16), the installed pdf-viewer extension
v2.0.0, and the Claude MCP Apps docs at claude.com/docs/connectors/building/mcp-apps (fetched
2026-12-17). "Seen" means observed in a run; "read" means read in a source and not run; "inferred" is
neither.

The trigger: the `pdf-viewer` MCP server's `display_pdf` draws an interactive PDF viewer inline in
chat, and one `interact` tool lets the model drive it (navigate, search, highlight, get text, get a
screenshot, read the viewer's state). The question is what of that fits this server.

## 1. How pdf-viewer drives its view

All read in `examples/pdf-server/` of ext-apps unless marked.

- **State lives in the server process's memory.** Module-level Maps hold a command queue per
  `viewUUID`, the waiting polls and the pending model requests. A sweep drops a view idle for 60 s.
  The `viewUUID` is a plain `randomUUID()`, not signed.
- **The model reaches the view by long-poll.** The view loops on the app-only tool
  `poll_pdf_commands`. The server holds each poll up to 30 s and wakes it when `interact` enqueues a
  command.
- **Reads block the model's call.** For `get_text`, `get_screenshot` and `get_viewer_state`,
  `interact` waits up to 45 s for the view to answer through the app-only `submit_*` tools. Navigate,
  zoom, search and annotate return "Queued" at once.
- **A view that never polled fails the call.** After 8 s `interact` throws "Viewer never connected".
  The README says `interact` does not work when model and view reach different instances; it assumes
  Claude Desktop runs one long-lived stdio process.
- **The PDF reaches the view in 512 KB base64 chunks** through the app-only `read_pdf_bytes`.
- **The view tells the model where the human is** with `ui/update-model-context`: page N of M,
  search state, annotations and the current page's text, plus a JPEG when the host allows images.
- v2.2.0 adds tools the view itself registers (MCP Apps "App-Provided Tools"); the installed v2.0.0
  has only the long-poll (seen).

**What it means here.** [ADR-0012](../adr/0012-widgets-resolve-handles-not-caches.md) records that in
Claude Desktop the model's calls and the Widget's calls reached two different server processes
(calibre-mcp#497). If that still holds, an in-memory queue never meets its poll, and `interact` fails
after 8 s on every call (inferred). It also breaks the "no sessions" invariant in `AGENTS.md`. Whether
Desktop still starts two processes today is not documented anywhere found; only #497 says so.

## 2. What MCP Apps and Claude offer

Spec: `specification/2026-01-26/apps.mdx` (SEP-1865), read. Claude: the MCP Apps docs, read.

| View → host               | Spec                                                 | Claude                                                                                |
| ------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `tools/call` (own server) | app-only tools, same server connection only          | works, no prompt                                                                      |
| `ui/update-model-context` | each request overwrites the last; host may defer it  | supported; image support not documented                                               |
| `ui/message`              | host SHOULD add it, MAY ask consent                  | text only, up to 8,000 chars, the human agrees first                                  |
| `ui/request-display-mode` | inline, fullscreen, pip                              | inline and fullscreen (side panel), after a recent click in the view                  |
| `ui/open-link`            |                                                      | confirmation modal every time                                                         |
| App-Provided Tools        | the model calls a tool the view registers            | remote connectors only: "Claude doesn't call the tools of a view from a local server" |
| View per tool call        | a View belongs to one tool call; reuse not forbidden | a new iframe per tool call; no API unmounts older ones                                |

Limits that shape a reader:

- A result over about 150,000 characters is written to a sandbox file and the view never hydrates
  (Claude docs). Text beyond one window goes through app-only tools.
- Claude Desktop hands a Widget only the result's text, not `structuredContent` (calibre-mcp#21);
  this server already carries the Widget handle on a text line for that.
- Claude Desktop caches a view's HTML per `ui://` URI until the app quits (calibre-mcp lessons).

**A view of its own tab.** The side pane in which the Claude desktop app shows pdf-viewer ("Showing
in another pane") is the `fullscreen` display mode. pdf-viewer's view declares it, offers a toggle
button only when the host's `availableDisplayModes` lists `fullscreen`, and sends
`ui/request-display-mode` on the click (read: `src/mcp-app.ts` around `fullscreen-btn` and
`requestDisplayMode`; seen in the Code tab on 2026-12-17). It is a view-side feature and needs no
server state. This server's Cover board and Book card both declare `availableDisplayModes:
["inline"]` (read: `board/boot.js`, `card/card.js`), so neither offers it today.

So a stdio server has **no channel from the model to a view that is already open**: App-Provided
Tools are remote-only, and server-side queues need one process. What a stdio server has is: a new
view per model call, the view's own `tools/call`, `update-model-context` and `ui/message` (inferred
from the rows above).

## 3. Calibre's own viewers

### Web reader in a Widget's iframe

- The reader is the `read_book` mode of the Content Server's single-page app, state in the URL hash:
  `http://host:8080/#book_id=N&fmt=EPUB&library_id=LIB&mode=read_book` (read in
  `src/pyj/read_book/ui.pyj`, `router.pyj`; the exact form not loaded).
- Calibre does not forbid framing: the local Content Server sent no `X-Frame-Options` and no CSP
  header (seen, `curl -D -`), and the srv sources set neither (read).
- **Claude does.** `frameDomains` entries must be `https` origins; IP addresses, private-network names
  and any origin of a local server are refused, and one refused origin keeps the whole view from
  opening (Claude docs, embedded sites page). A stdio server's view cannot frame `localhost:8080`. The same page goes further: a local server's view frames no site at all
  ([calibre-viewer-in-chat.md](calibre-viewer-in-chat.md) §1).
- `connectDomains` with `http://localhost:…` is undocumented; calibre-mcp#21 saw a Widget's `fetch`
  to the Content Server fail even with it, while `<img>` through `resourceDomains` worked.
- Even framed, the reader's position (`bookpos`) is an EPUB CFI, not this server's character offset,
  and saving a read position needs a logged-in user (read: `srv/books.py`).

### Desktop viewer at a position

- `calibre_open_book` opens `calibre://view-book/<lib>/<id>/<FORMAT>` and sets no position (read:
  `src/app/open-in-viewer.ts`).
- Calibre takes `?open_at=` on that link (read: manual, `url_scheme.rst`), with the forms of
  `ebook-viewer --open-at`: `toc:<substring>`, `toc-href:…`, `epubcfi(…)`, `search:<text>`,
  `regex:<re>`, or a fraction of the book (read: `gui2/viewer/ui.py`). Not launched in this research.
- So an Open button can land on a chapter (`toc:` with its Outline title) or a Passage (`search:` with
  its excerpt). Whether `search:` lands on the right occurrence of a repeated phrase is not known.

## 4. What a reader of our own would have to work with

All on `main` at `332e75e0`.

- **Text.** Book text is plain text with a little Markdown, cached per Book and Format in the Data
  directory ([ADR-0004](../adr/0004-extract-book-text-locally.md)). EPUB keeps `#` headings, blank-line
  paragraphs and `+` lists; emphasis is stripped; tables are glued; links and images are dropped (seen
  on a synthetic EPUB). `ebook-convert` can keep them (`--keep-links`, `--keep-image-references`),
  and the server passes neither (read). PDF text from `pdftotext` has no headings; `\f` separates
  pages and stays in the text, so a page number is one plus the `\f` before an offset (read:
  `page-offsets.ts`).
- **Offsets** are JS string indexes into that text. `calibre_read_book` windows are 500 to 12,000
  characters; `calibre_search_in_book` gives `{offset, excerpt}` with no match length, so a view
  finds the term again to highlight it; `calibre_get_book_outline` gives each section's `char_start`
  and `char_end` (read).
- **Untrusted fence.** Every Book-text value is fenced in both channels; a view strips the fence and
  renders with `textContent`, never `innerHTML` (read: `untrusted-fence.ts`; widget rules in
  `src/tools/AGENTS.md`). Text a view hands to the model through `update-model-context` would need the
  fence again (inferred).
- **PDF pages as images.** `pdftoppm` is not looked up or used by this server (read). Installed here,
  it rendered one page at 100 dpi to an 850 × 1100 PNG of 28 KB (seen). Image blocks of about 180 KB
  reached Desktop Widgets intact, transcoded to WebP (calibre-mcp#82, #111).
- **The human's highlights** come from `calibre_search_annotations` with text, note and chapter but
  no position: the parser drops Calibre's `start_cfi` and `spine_index` (read). Placing one in the
  text means finding its highlighted text there, within the section its chapter names (inferred).
- **Calibre's rendered book** (`/book-manifest`, `/book-file`) would give per-chapter HTML with images
  and a TOC, but as undocumented JSON-serialised HTML in another position space, behind endpoints
  [ADR-0024](../adr/0024-content-server-endpoints-map-to-task-tools.md) treats as internal (read).

## 5. Prior art

- `ext-apps/examples/pdf-server`: section 1.
- [a-wallen/epub-reader](https://github.com/a-wallen/epub-reader): an EPUB MCP App bundling epub.js
  into one view, with a stdio server that stores highlights and progress; it targets Antigravity, not
  Claude (read: README, 2026-11-27).
- The old server's figures Widget (calibre-mcp#109, #112, #113): the nearest one of ours to showing
  Book content.

## 6. pdf-viewer itself, fed from the Library

- `display_pdf` takes a local path, a `file://` URL or an `https` URL. A local file must sit under
  an allowed directory: the extension's `pdf_directories` setting (default `~/Documents`) or a
  directory root the client sends. `http://localhost` is refused unless the server runs with
  `PDF_SERVER_ALLOW_LOOPBACK_HTTP` (read: `server.ts` `validateUrl`), so the Content Server's
  `/get/PDF/<id>` link does not work as it stands.
- A Library's PDFs are plain files in its folder (`<Library>/<Author>/<Title> (<id>)/<file>.pdf`).
  Opening one from Claude Code on 2026-12-17 was refused with "Local file not in allowed list": the
  allowed list held the session's folders and `~/Downloads`, not the Library (seen). Adding the
  Library folder to the extension's settings is a change only the human makes.
- This server gives no file path: `calibre_get_book` names the Formats, not where they are on disk
  (read). Finding the path means reading `metadata.db` or the folder, which this server does not do
  ([ADR-0002](../adr/0002-writes-over-content-server-http.md) keeps it on the Content Server).
- PDF only: in the main Library here, 1,069 PDF files and 287 EPUB files (seen, `find`).

## 7. Two processes in Claude Desktop today

Checked 2026-12-17 against Claude Desktop 19.28495.1's logs (`~/Library/Logs/Claude/`) and `ps`;
each Server log record carries its `pid`.

- **Desktop still starts this server twice** on every launch, a second or so apart, both children of
  the Desktop app (seen: `ps`, and paired "listening on stdio" records on 2026-12-01, -08, -11, -12,
  -13 and -16). `main.log` shows two paths: "MCP Server connection requested … Launching", whose
  traffic goes to `mcp-server-calibre-next.log`, and "[LocalMcpServerManager] Connecting", followed by
  "[localMcpBridge] announcing calibre-next: 14 tool(s)": the 17 tools without the 3 app-only ones
  (seen). What the bridge serves is not documented; inferred: the agent surfaces inside Desktop.
- **Which process a call reaches varies.**
  - 2026-12-01 and 2026-12-09: the model's calls (`calibre_find_books`, `calibre_get_book`) in one
    process, the Widgets' calls (`calibre_cover_board`, `calibre_book_card`) in the other (seen: pids
    33290 / 33536 and 80306 / 80243).
  - 2026-12-14: `calibre_find_books` and the Widget's `calibre_cover_board` both in pid 53710; its
    sibling 53630 served no call (seen).
- **pdf-viewer is started twice as well**, as an Electron UtilityProcess rather than `node`: the same
  "Launching" and "[LocalMcpServerManager] Connecting" pair, then "[localMcpBridge] announcing
  pdf-viewer: 3 tool(s)" (seen: `main.log`, 2026-12-16). Its `display_pdf` refusal on 2026-12-17
  listed as allowed directories the folders of about ten different Claude Code sessions: one process
  holds the roots of every Code-tab session, so the bridge process is shared by them (seen). Inferred:
  in the Code tab both the model's calls and the view's calls go through that bridge process, which is
  why `interact` works there; whether it works in the Chat tab is not checked.
- **Live check, 2026-12-17 ~15:17 UTC**, from a Claude session the human ran outside the Code tab
  (its own report: a cloud session linked to the Mac through the desktop app):
  - `calibre_find_books` ran in pid 94926, the bridge process; every `calibre_cover_board` of its
    Widget ran in pid 94842, the chat process (seen: Server log).
  - pdf-viewer: `display_pdf` answered with a viewUUID, and `interact` [navigate, get_viewer_state]
    came back "Queued: navigate to page 20" then "Viewer never connected … (no poll within 8s)"
    (reported by that session). The view itself showed "Tool error: Local file not in allowed list"
    for the PDF (screenshot). Meanwhile the chat process's log (`mcp-server-pdf-viewer.log`) got the
    view's `resources/read` and its `tools/call`s, two of them 30 s apart, the long-poll's hold time
    (seen). So the view read and polled the chat process, whose allowed directories lack the file,
    while the model's command waited in the bridge process (inferred from the two logs).
- **Same PDF, two surfaces, 2026-12-17 ~15:25 UTC** (`~/Downloads/grokking-ai.pdf`):
  - From this research's Code-tab session: `display_pdf`, then `interact` [navigate 20,
    get_viewer_state] answered `currentPage: 20` of 372. The chat process's log got no call (seen).
  - From the human's linked session: `display_pdf` opened it, `interact` came back "Viewer never
    connected … (no poll within 8s)" (reported by that session). The chat process's log got
    `tools/call`s at 15:25:45 and then every 30 s, the long-poll's rhythm (seen); which view sent them
    is not in the log.
  - A copy in `~/Documents/pdf-viewer-test/` was refused by `display_pdf` in both sessions with the
    same allowed list (the Code sessions' folders and `~/Downloads`), so the model's calls of both
    reached the bridge process (seen). Its allowed list lacks the `pdf_directories` default
    `~/Documents`; why is not known.
  - The linked session guessed the view mounts only after the turn ends. In the Code tab, a second
    PDF opened while the first view held the side pane: `interact` in the same turn got "Viewer never
    connected", and the chat process's log got no call either; on the human's next message the same
    viewUUID answered (page 9 of 516, fullscreen), and the app's widget context held its
    `update-model-context` (page text and a page image) (seen). So a view may not start until the
    turn ends or the view is shown, and the first view's same-turn success was not guaranteed
    (inferred).
- So a design that needs one process for the model and its Widget works on some days and fails on
  others; nothing in the logs says what decides it. The "no sessions" invariant still holds for this
  reason (inferred).

## 8. Open questions only a run in Claude Desktop answers

1. What decides whether a view's `tools/call` reaches the model's process or its sibling
   (section 7)? Until that is known, no queue design is safe.
2. Does `ui/update-model-context` reach the model in Desktop, and when: at once or with the next
   human message?
3. Is `http://localhost:…` in `connectDomains` accepted?
4. Does `calibre://view-book/…?open_at=search:…` open the desktop viewer at the right place?
