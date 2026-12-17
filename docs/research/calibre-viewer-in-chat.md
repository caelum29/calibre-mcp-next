# Calibre's own viewer in chat: every path, and what each costs

Decided in [ADR-0051](../adr/0051-the-reader-draws-a-format-in-the-view-from-bytes-fetched-through-a-handle.md); this note keeps the detail behind it.

Status: research note, 2026-12-17, for [#707](https://github.com/caelum29/calibre-mcp-next/issues/707) (grill: a
Reader Widget like pdf-viewer). It follows [reader-widget.md](reader-widget.md) and does not repeat it;
it asks whether a view can show Calibre's own e-book viewer (web or desktop) with all its features, and whether the
model can drive it: navigate, search, read where the human is and what they selected. It sets aside this server's
current limits (stdio, no sessions, no HTTP) and decides nothing.

Basis: Calibre `master` at `929873c` (2026-12-17, `numeric_version = (9, 20, 0)`); paths below are under
`src/` of that tree. Claude's MCP Apps docs at `claude.com/docs/connectors/building/` (pages `mcp-apps/embedded-sites`,
`mcp-apps/app-tools`, `mcp-apps/getting-started`, `mcp-apps/troubleshooting`, `testing`), the MCP Apps spec
`specification/2026-01-26/apps.mdx` of `modelcontextprotocol/ext-apps` at `26ea01c`, Qt's "Qt WebEngine Debugging and
Profiling", the Tailscale Funnel, Cloudflare Quick Tunnel and ngrok free-plan pages, and the GPL v3 text in Calibre's
`LICENSE`; all fetched 2026-12-17 (gnu.org was unreachable from the research environment). Nothing was run, so no claim is
"seen": "read" means read in a source, "inferred" reasoned from what was read.

## 1. What Claude lets a view frame

- **A local server's view frames nothing.** The embedded-sites page's table: "Local server: Claude blocks the
  origin. A server on your own machine that Claude reaches through a tunnel URL is a custom connector" (read). This
  is wider than reader-widget.md's finding (localhost refused): a stdio server gets no `frameDomains` at all, public
  https or not (inferred from that table).
- **A custom connector** (added by URL) frames a site "only after the user allows the origin in a conversation",
  and only for "a limited set of organizations, and not in every conversation"; elsewhere Claude blocks the origins
  silently and the view opens without the site (read). The test steps name Claude on the web with the "unified
  Claude experience"; nothing names the desktop app's Code tab (read).
- **A directory connector** frames only what its Verified listing allows (read).
- **Accepted entries**: `https://host`, `https://host:port`, `https://*.example.com`; for a custom connector, no
  wildcard. Refused in any form: IP addresses, private-network names, shared suffixes; "If a single origin is
  refused, the whole view doesn't open" (read).
- **The spec** puts `frameDomains` into the view's CSP `frame-src`; empty means `frame-src 'none'`; the sandbox
  proxy has `allow-scripts allow-same-origin` (read: `apps.mdx` §Sandbox proxy, items 2 and 5).
- **The framed site** "inherits the sandbox of the view" and is a third-party frame: `window.open()` and
  `target=_blank` do nothing, `alert/prompt/print` do nothing, `confirm()` is false, downloads do not start,
  `requestFullscreen()` may fail (read).
- **Sessions**: "Claude passes no session to the site", `requestStorageAccess()` is rejected; `localStorage` in the
  frame and cookies (`SameSite=None; Secure; Partitioned`) need a fixed `ui.domain`, and a stdio server cannot have
  one ("local connectors have no URL to hash", troubleshooting page) (read). The site's `frame-ancestors`, if it
  sends one, must name `https://claude.ai` and the exact `*.claudemcpcontent.com` sandbox host (read).
- **Sign-in**, as Claude documents it: an app-only tool returns a short-lived token, the view `postMessage`s it to
  the frame, the site trades it for a session (read). Calibre's reader cannot receive it (section 3); a proxy would
  have to (inferred).
- **App tools** (tools a view registers, which the model calls) need a remote connector; "Claude doesn't call the
  tools of a view from a local server" (read, app-tools page). Each call needs the human's approval unless they chose
  "Always allow" (read).

## 2. Giving the Content Server a public https origin

| Tunnel                  | Host it gives                               | Limits that matter here                                                                                                                        | Source (read)                                 |
| ----------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Tailscale Funnel        | `https://<device>.<tailnet>.ts.net`         | ports 443, 8443, 10000; valid certs; open to "anyone"; beta; unpublished bandwidth limits; needs MagicDNS, HTTPS and a `funnel` node attribute | tailscale.com/kb/1223/funnel                  |
| Cloudflare Quick Tunnel | random `*.trycloudflare.com` per connection | "testing and development only", 200 in-flight requests, no SSE; a named tunnel on an own domain lifts these                                    | developers.cloudflare.com, TryCloudflare page |
| ngrok free              | one fixed `*.ngrok-free.app`                | an interstitial page before browser HTML until the visitor clicks "Visit" (cookie, 7 days); 1 GB and 20,000 HTTP requests a month              | ngrok.com free-plan limits                    |

- A frame cannot send ngrok's `ngrok-skip-browser-warning` header, so the reader would load behind the warning page,
  and its 7-day cookie is a third-party cookie in a partitioned frame (inferred).
- The reader fetches a book file by file (`read_book/ui.pyj` `start_load`), against ngrok's 20,000 requests a month
  (inferred).

**Auth through a tunnel and a frame.**

- The Content Server authenticates with HTTP basic or digest (`--auth-mode auto|basic|digest`; "basic" if behind an
  SSL proxy), plus a path-bound cookie only for Android clients (read: `calibre/srv/opts.py` `auth_mode`,
  `calibre/srv/auth.py` around 247-345). No token login exists.
- Whether Claude's frame shows the browser's basic-auth prompt for a cross-origin frame (Electron needs its app to
  answer a `login` event) is unknown (open question 3).
- **Local write leaks through a tunnel.** `--enable-local-write` trusts any connection whose socket peer is loopback
  (read: `calibre/srv/loop.py` 224-257, `is_trusted_ip`; `X-Forwarded-For` is only recorded, `http_request.py` 430).
  Tunnel agents (`cloudflared`, `tailscale serve`, `ngrok`) connect to the server from 127.0.0.1, so every internet
  visitor of the tunnel would get write access (inferred). [write-path.md](write-path.md) names local write on
  localhost as one way this server gets write access. A tunnel needs a second Content Server on another
  port without local write, or an authenticating proxy (inferred).

## 3. How the web reader is built

All read under `pyj/`.

- **One SPA, state in the hash.** `book_list/router.pyj` `open_book_url_in_library` builds
  `<base>#book_id=N&fmt=EPUB&library_id=LIB&mode=read_book`. The only position parameter the reader reads is
  `bookpos`, and only when it starts with `epubcfi(/` (`read_book/view.pyj` 1031-1036). There is no `toc:`,
  `search:` or fraction form on the web side; those are the desktop viewer's `--open-at` forms.
- **It writes the position back into its own URL.** Each `update_cfi` from the book frame calls
  `ui_operations.update_url_state` → `push_state(url_data)` with `bookpos=<cfi>` (`view.pyj` `on_update_cfi` 1404,
  `read_book/ui.pyj` `url_data` and `update_url_state`).
- **It follows URL changes** only through `window.onpopstate` (`book_list/main.pyj` 88) → `apply_url` → the
  `read_book` handler `apply_url_state` (`main.pyj` 126, `ui.pyj` 824): same book and a new `bookpos` → `goto_cfi`;
  another book → `load_book`. Nothing listens to `hashchange` (grep).
- Whether a parent's fragment-only change of the frame's `src` fires `popstate` is open (MDN's popstate page does not
  say; open question 4). Changing more than the fragment (`?r=2#…`) reloads the SPA at `bookpos` (inferred: `view.pyj`
  1034).
- **Two frames inside.** The outer page (the SPA) holds a sandboxed book frame
  (`sandbox="allow-popups allow-scripts allow-popups-to-escape-sandbox"`, no `allow-same-origin`, `view.pyj` 301)
  built from `srcdoc` with the reader's own JS. The two talk by `postMessage`, encrypted with AES-GCM under a
  64-byte secret the parent draws from `crypto.getRandomValues` after the frame says `ready` (`iframe_comm.pyj`
  `Messenger` 33, `on_iframe_ready`). The selected text, the current CFI and search results live in that frame and
  cross only as encrypted messages (`view.pyj` `on_selection_change` 636, `on_report_cfi`).
- **No message API for a parent.** The SPA's window `message` listener (`ui.pyj` 853) answers only windows it
  registered itself, the edit-metadata frame (`overlay.pyj` 1324).
- **No globals.** The SPA is compiled with RapydScript's `private_scope` on (`calibre/utils/rapydscript.py`
  `compile_srv` 710 → `compile_fast`, default `private_scope=True`, 414). `ui_operations`, the `View` and the
  overlays sit in a closure; the only `window.*` names it sets are sidebar and cover-grid hooks
  (`cs_update_sidebar_active`, …) (grep of `window.x =`).
- **Storage.** The reader keeps the whole book in IndexedDB and refuses to read without it: "You must allow calibre to
  use IndexedDB storage in your browser to read books" (`read_book/db.pyj` 106-128).
- **Position to the library.** On each CFI update it POSTs `/book-set-last-read-position/<lib>/<id>/<fmt>`
  `{device, cfi, pos_frac}` (`view.pyj` 1419). The server refuses it without a logged-in user: "Last read positions
  are only saved for logged in users" (`calibre/srv/books.py` 322-342). Reading it back is
  `/book-get-last-read-position/<lib>/<id>-<fmt>`, logged-in only and filtered to that user (`books.py` 297-318).
- **Highlights to the library.** Every change POSTs the annotations map to `/book-update-annotations/…`
  (`ui.pyj` `annots_changed` 334); the server stores them as `user_type='web'`, user = the login or `*`, and the route
  needs write access (`books.py` 371-391, `needs_db_write=True`). So an anonymous reader's highlights reach the library
  only with local write or a trusted IP (inferred). This server already reads every user's highlights through `/cdb`
  `annotations` (`src/adapters/content-server/annotations-command.ts`).

## 4. Controlling or reading a framed reader from our view

- **Cross-origin**, the view can set the frame's `src` (navigate) and nothing else: it cannot read the frame's URL,
  DOM or selected text, and the reader posts nothing to it (inferred from section 3 and the same-origin policy).
- **Navigate**: build `#…&mode=read_book&bookpos=epubcfi(…)`. A CFI comes from Calibre: a highlight's `start_cfi`
  (this server's parser drops it today, reader-widget.md §4) or a stored last-read position. This server's character
  offsets have no mapping to a CFI (inferred).
- **Read where the human is**, without touching the frame: with a logged-in Content Server user, the reader saves
  each CFI to the library at once, and this server could read it back with the same user
  (`/book-get-last-read-position`) (read, section 3). A CFI says where, not what text; turning it into text needs
  Calibre's CFI code or `/book-manifest` (inferred).
- **What the human selected** (selected text): no route without code inside the reader. A highlight is the nearest proxy: the human
  highlights, the reader uploads it, this server reads it with its text (read, section 3).

**A bridge injected by a reverse proxy** (the proxy serves the Content Server on the tunnel and adds one
`<script>` before the SPA's own script in the HTML of `/`). What it could reach without Calibre's closures (inferred
from section 3):

| Want                     | Hook the bridge would use                                                                                                                                                           |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| current position         | wrap `history.pushState` / `replaceState` (global) and read `bookpos` from each URL the reader writes                                                                               |
| navigate to a CFI        | `history.pushState({…}, '', '#…bookpos=…')` then `dispatchEvent(new PopStateEvent('popstate'))` → `apply_url` → `goto_cfi`                                                          |
| search, TOC, pages       | only by synthesising the reader's keyboard shortcuts or clicking its overlay DOM; no function to call                                                                               |
| selected text, page text | not reachable: they live in the opaque-origin book frame behind AES-GCM messages; reaching them means capturing the key (wrap `crypto.getRandomValues`) or patching the compiled JS |
| talk to our view         | `window.parent.postMessage` with the exact sandbox origin; the view relays to the model by `ui/update-model-context` or app tools                                                   |

Patching the compiled script instead (exporting `ui_operations` to `window`) gives `goto_cfi`, `goto_frac`,
`goto_book_position`, `toggle_toc`, `find_next` (`ui.pyj` 70-106), but it is a modified copy of GPL code (section 9)
and breaks with any Calibre release (inferred).

## 5. Web reader vs desktop viewer

| Feature                                                   | Web reader (Content Server)                                                                                                                                                                                            | Desktop viewer                                                                                                                                                                             |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Rendering core                                            | the `read_book/` pyj code                                                                                                                                                                                              | the same pyj code (`pyj/viewer-main.pyj`) in QtWebEngine, served on `clbr://internal.invalid` (`calibre/constants.py` 53) (read)                                                           |
| Search, TOC, bookmarks, highlights, go to, reference mode | yes (`overlay.pyj` `show_search`, `show_toc`, `show_bookmarks`, `show_highlights`, `show_goto`) (read)                                                                                                                 | yes, as Qt panels (`gui2/viewer/search.py`, `toc.py`, `bookmarks.py`, `highlights.py`) (read)                                                                                              |
| Read aloud                                                | browser `speechSynthesis` (`read_book/tts.pyj` 120-143) (read)                                                                                                                                                         | Calibre's own TTS (`gui2/viewer/tts.py`) (read)                                                                                                                                            |
| Lookup                                                    | opens a search URL with `window.open` (`word_actions.pyj`, `ui.pyj` 108): blocked in a Claude frame (read + section 1)                                                                                                 | a Lookup panel with an "Ask AI" tab using Calibre's own LLM providers, Anthropic among them (`gui2/viewer/lookup.py` 397, `llm.py`, `calibre/ai/anthropic/`) (read)                        |
| PDF                                                       | "Read" opens `/get/PDF/…` in a new tab, the browser's viewer (`book_details.pyj` 106, 790) (read); `fmt=PDF` in the URL would be converted, as `/book-manifest` takes any input format (`srv/books.py` 229) (inferred) | not in `internally_viewed_formats` (`gui2/__init__.py` 757): the system viewer opens it, unless an `open_at` forces the internal one (`actions/view.py` 250), which converts it (inferred) |
| Print, Inspector                                          | no                                                                                                                                                                                                                     | both, the Inspector being a DevTools dock on the default toolbar (`gui2/viewer/toolbars.py` `DEFAULT_ACTIONS` 114, `web_view.py` 659) (read)                                               |

## 6. The desktop viewer driven from outside

All read under `calibre/gui2/`.

- **Command line** (`viewer/main.py` 122-180): `--open-at` (`toc:`, `toc-href:`, `toc-href-contains:`, `ref:`,
  `search:`, `regex:`, `epubcfi(/…)` or a fraction; anything else exits, 254-256), `--continue`, `--raise-window`,
  `--full-screen`, `--force-reload`, `--new-instance`.
- **Single instance** is off by default (`get_session_pref('singleinstance', False)`, 258). When on, a second launch
  sends `(path, open_at, force_reload)` over a local socket and exits; the open window runs `load_ebook(path,
  open_at)` and raises itself (`viewer/ui.py` `message_from_other_instance` 345). That reloads the book from its
  cache and clears the search panel (`load_ebook` 653-674). It is one-way: nothing comes back but a line on stdout.
- **`calibre://view-book/<lib>/<id>/<FMT>?open_at=`** is handled by the running GUI (`ui.py` 941-960), which starts a
  new `ebook-viewer` process with `--open-at` and the Book's library data (`actions/view.py` 190-215). With single
  instance on, that process hands over to the open window; the library data is not part of the hand-over message
  (inferred from `main.py` 105-118).
- **Chrome DevTools Protocol.** Qt WebEngine opens a remote-debugging port when `QTWEBENGINE_REMOTE_DEBUGGING` is
  set (a port, or host and port) or with `--remote-debugging-port` after `--webEngineArgs`; with none given it adds
  `--remote-allow-origins=*` (read: Qt docs). Calibre's source never sets or strips the variable on any platform
  (grep for `QTWEBENGINE` finds only `QTWEBENGINE_DISABLE_SANDBOX` on Windows, `calibre/constants.py` 572). Viewers
  the GUI launches inherit the GUI's environment (inferred). Through CDP an agent could, without Calibre's
  cooperation (inferred):
  - evaluate JS in the book frame's context, which CDP exposes despite its opaque origin: `getSelection()`, the
    chapter's text, scroll position;
  - capture the window's pixels (`Page.captureScreenshot`) without computer use;
  - send keys (`Input.dispatchKeyEvent`) for page turns and shortcuts.
    `goto_cfi` stays in a private closure as on the web, so navigation stays `--open-at` or keys (inferred). Costs:
    the port is open to anything on the machine, and `--remote-allow-origins=*` lets web pages' scripts try it too
    (inferred); if the GUI also uses QtWebEngine, both processes would try to bind the same port (open question 6).
- Calibre has no remote-debugging flag of its own; its Inspector dock is for the human (read).

## 7. Where the human is, read back from the library

- **Desktop viewer position**: on each CFI change it starts a 3-second single-shot timer, then saves
  (`viewer/ui.py` `cfi_changed`, `save_pos_timer` 162-164). With the GUI running and the Book opened from it, the
  save goes to the GUI as a `save-annotations:` message and lands in `last_read_positions` with
  `user='local'`, `device='calibre-desktop-viewer'` (`viewer/integration.py` `send_msg_to_calibre`,
  `save_annotations_in_gui`; `db/constants.py` 23-24); otherwise the viewer writes `metadata.db` itself.
- **Not reachable over the Content Server as it stands.** The last-read routes need a login and filter on that user
  name (`srv/books.py` 297-318; `/book-get-annotations` 345 likewise); `/book-manifest` the same (248-249). The `local` user's rows match only a
  Content Server account named `local` (inferred, not tried). No `/cdb` command reads `last_read_positions`
  (grep of `db/cli/`). The rows are not in the `annotations` table either: `annot_db_data` keeps only highlights and
  bookmarks (`db/annotations.py` 159-170).
- **Desktop viewer highlights** are saved to the library as `user_type='local', user='viewer'` on every change
  (`viewer/annotations.py` `save_annotations`), which this server already reads through `/cdb` `annotations`; with
  `sync_annots_user` set they are copied to that web user too (`db/backend.py` 422-439) (read).
- **Web reader position**: saved at once per CFI update for a logged-in user, readable by that user (section 3).

## 8. A native window in a Claude view

- A view is HTML in an iframe; the spec's display modes are inline, fullscreen and pip, and Claude offers inline
  and fullscreen (the side panel) (read: `apps.mdx`, display-modes page; reader-widget.md §2). No document names a
  way to place a native window in one, and none was found (inferred: no).
- What remains is pixels: computer use through the desktop app (its `computer_app_screenshot` tool), or a CDP capture returned as an `image` content block (MCP spec `server/tools.mdx`,
  "Image Content") (read). That shows the viewer; it is not the viewer.

## 9. Licensing

- Every pyj and gui2 file read carries "License: GPL v3" (e.g. `pyj/read_book/view.pyj` line 2). This repo is MIT
  (`package.json`, `LICENSE`).
- GPL v3 §0: to convey is "any kind of propagation that enables other parties to make or receive copies"; "Mere
  interaction with a user through a computer network, with no transfer of a copy, is not conveying" (read). §2: "You
  may make, run and propagate covered works that you do not convey, without conditions" (read). §5: an "aggregate" of
  separate works on one medium does not extend the licence to the others (read).
- So (inferred, not legal advice):
  - **Mere use**: our view framing the human's own Content Server, our server launching `ebook-viewer` or opening a
    `calibre://` link, reading its HTTP routes. Calibre's JS goes from the human's Calibre to the human's browser;
    we pass no copy.
  - **Running a modified copy on one's own machine**: a proxy that patches Calibre's JS at runtime for its own user
    is §2's unconditional case for that user; but the patch we ship may itself contain Calibre's code, and a tunnel
    that serves the patched page to other people conveys it.
  - **Distribution**: bundling the compiled reader (`index-generated.html`, `viewer.js`) or translated pyj into our
    view's HTML or our npm package conveys a GPL work in a combined program: the view would have to be GPL.
  - The GPL FAQ (`MereAggregation`: separate programs over pipes, sockets, command lines) was unreachable from the
    research environment.
- A CDP or bridge script written from observed behaviour stays ours; translating Calibre code into it is what the
  Old server's clean-room rule forbids (inferred).

## 10. The paths

| Path                                                                                                                                 | What it gives                                                                                                                                                                             | What the human must do                                                                                                                                                      | What breaks                                                                                                                                                                                                          | Effort (guess)                         |
| ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| A. View frames the web reader, stdio as today                                                                                        | nothing: Claude blocks every `frameDomains` origin of a local server (§1)                                                                                                                 | —                                                                                                                                                                           | everything                                                                                                                                                                                                           | —                                      |
| B. Remote connector (our server over Streamable HTTP through a tunnel) whose view frames the reader on a second public https origin  | the full web reader in the side pane: search, TOC, highlights, read aloud; no PDF page view                                                                                               | run two tunnels or one with two hosts; an org with embedded sites for custom connectors; allow the origins per conversation; sign in to the Content Server inside the frame | org gating; the Code tab untested; the reader needs IndexedDB, and Claude promises frame storage only with `ui.domain` (§1, §3); basic auth in a frame unknown; local write must be off on the tunnelled server (§2) | high: transport, auth, deploy, tunnels |
| B1. B plus navigation by `src`                                                                                                       | the model moves the reader to a CFI it got from a highlight or a saved position                                                                                                           | as B                                                                                                                                                                        | needs a CFI; fragment-only change may not reach `popstate` (Q4)                                                                                                                                                      | low on top of B                        |
| B2. B plus "where is the human" via a logged-in user                                                                                 | the CFI the human is at, a moment after each move                                                                                                                                         | a Content Server account with write access, since saving a position is a write (`srv/books.py` 322 `needs_db_write`); reader signed in                                      | CFI is not text (§4); the account needs write while §2 wants local write off                                                                                                                                         | low on top of B                        |
| B3. B plus a bridge proxy                                                                                                            | position, navigation without reload; search/TOC by synthetic keys; selected text only by key capture or patched JS                                                                        | as B, plus run our proxy                                                                                                                                                    | every Calibre release; licensing of a shipped patch (§9)                                                                                                                                                             | high, ongoing                          |
| B4. B plus App-Provided Tools                                                                                                        | the model calls `navigate`/`where_am_i` on the open view; the view relays to the frame (B1-B3)                                                                                            | approve each tool call or "Always allow"                                                                                                                                    | org gating (app-tools page); only as good as B1-B3                                                                                                                                                                   | medium on top of B                     |
| C. Desktop viewer opened at a place (exists without a place: the Widgets' Open button, `src/app/open-in-viewer.ts`; add `?open_at=`) | the real viewer with all features, PDF via system viewer                                                                                                                                  | Calibre GUI running                                                                                                                                                         | one-way; each open reloads; no read-back of position                                                                                                                                                                 | low                                    |
| C1. C plus single instance                                                                                                           | repeated `--open-at` lands in the same window                                                                                                                                             | turn on "single viewer window"                                                                                                                                              | clears search; library link lost on hand-over (§6)                                                                                                                                                                   | low                                    |
| C2. C plus highlights read back                                                                                                      | what the human marked, with text and CFI                                                                                                                                                  | highlight instead of select                                                                                                                                                 | nothing new: `calibre_search_annotations` reads them today, without `start_cfi`                                                                                                                                      | low                                    |
| C3. C plus position read back                                                                                                        | where the human is, ≈3 s late                                                                                                                                                             | a Content Server user named `local`, if that works (§7)                                                                                                                     | unproven trick; or read `metadata.db`, which this server never does                                                                                                                                                  | low to try                             |
| D. C plus CDP                                                                                                                        | selected text, page text, screenshots, key-driven navigation; images into tool results                                                                                                    | start Calibre with `QTWEBENGINE_REMOTE_DEBUGGING` set                                                                                                                       | open local port; port clash; private closures; breaks with Qt/Calibre changes                                                                                                                                        | medium                                 |
| E. C plus computer use                                                                                                               | screenshots and clicks on the real window                                                                                                                                                 | grant computer use for Calibre                                                                                                                                              | slow, approval per app; model sees pixels only                                                                                                                                                                       | none on our side                       |
| F. C plus a Content Server plugin (§12)                                                                                              | where the human is in the desktop viewer and its highlights, through an endpoint of our own on the Content Server; no `local` account trick, no `metadata.db`                             | install a GPL plugin; Calibre 9.12 or newer                                                                                                                                 | plugin API new (9.12); the plugin must stay GPL and separate (§9)                                                                                                                                                    | low to medium                          |
| G. A companion viewer launched with `calibre-debug -e` (§12)                                                                         | the real desktop viewer plus a local socket: navigate to CFI / TOC node / search result, read the CFI and the selection as the viewer's own Python sees them, grab the window as an image | install the companion; open books through it, not the stock viewer                                                                                                          | depends on viewer internals (`web_view.py` signals), which change between releases; not in chat, a window beside it                                                                                                  | medium to high, ongoing                |
| H. C plus a Lookup source pointing at us (§12)                                                                                       | the human's selected text sent to a loopback URL of ours on each selection, with no code in Calibre                                                                                       | add a Lookup source `http://127.0.0.1:<port>/…?q={word}` and keep the Lookup panel open on it                                                                               | our server must listen on a port, and both server processes would race for it; text only, no position                                                                                                                | low                                    |
| I. Our view runs Calibre's compiled reader itself, fed by app-only tools (book manifest and files from the Content Server)           | the web reader's features with no `frameDomains`; selected text and position inside our own page                                                                                          | nothing beyond today's Widgets, if it runs                                                                                                                                  | bundling the reader JS makes the view GPL (§9); loading it at runtime from the human's Calibre is a grey zone; the reader expects its own SPA, IndexedDB and sandboxed frames (§3) (inferred, not tried)             | high                                   |
| J. An AI provider plugin of ours (§12)                                                                                               | the human's selected text and question from the real viewer's Ask AI tab, forwarded to this server                                                                                        | install the GPL plugin; choose it as the AI provider; ask through that tab                                                                                                  | one-way unless the plugin answers; only text the human sends                                                                                                                                                         | medium                                 |

## 11. Open questions only a run answers

1. Does a view of a custom connector (tunnelled server) frame a site in the desktop app's Code tab, or only in Claude on
   the web with the unified experience?
2. Does the web reader start at all in a Claude frame: IndexedDB with and without `ui.domain`?
3. Does a basic- or digest-auth prompt appear for the framed Content Server in Claude Desktop and on the web?
4. Does setting the frame's `src` to a new fragment fire `popstate` in the reader (Chromium/Electron), so B1 moves
   without reload?
5. Does a Content Server account named `local` read the desktop viewer's last-read rows?
6. With `QTWEBENGINE_REMOTE_DEBUGGING` in the GUI's environment, which process gets the port, and does CDP list the
   viewer's book frame as its own execution context?
7. Does `calibre://view-book/…/PDF?open_at=…` open the internal viewer on a PDF, and how readable is it?
8. Do tunnel agents' requests reach the Content Server from loopback, as §2 infers, with local write on?
9. Does a Content server plugin load in the GUI-started server and see the `local` user's last-read rows?
10. Does a Lookup source on `http://127.0.0.1` load in the viewer's panel?
11. Can a `calibre-debug -e` script start the viewer's main window and keep the stock single-instance behaviour?
12. Does the viewer's Ask AI tab use an installed third-party AI provider plugin, and what does it send it?
13. Does the compiled web reader run inside our own view (path I), fed by app-only tools?

## 12. Calibre plugins and other code on Calibre's side

Asked the same day: would a Calibre plugin help? Read in Calibre `master` at the Basis commit.

- **Plugin types** (`calibre/customize/__init__.py`): File type, Metadata reader/writer, Catalog, User interface action
  (`InterfaceActionBase`, runs in the GUI process), Preferences, Store, Edit book tool, Library closed, AI provider
  (8.10+, line 948), and **Content server** (`ContentServerPlugin`, line 1084, Calibre 9.12+). There is no viewer
  plugin type; the one kind of installed plugin the viewer process loads is an AI provider (below) (read).
- **Content server plugin.** `content_server_endpoints()` returns `@endpoint` functions the server registers at
  start; `auth_required=False` makes one public; a route that clashes with a built-in one is skipped (read,
  docstring). It runs with the server's own library access, so it can return what the stock routes hide from us:
  every user's last-read position (the desktop viewer saves as user `local`, §7) and annotations with `start_cfi`,
  without reading `metadata.db` from outside (inferred). It could also serve a same-origin page beside the web reader;
  that does not reach the selected text, which lives in the sandboxed book frame (§4) (inferred). It puts nothing in a
  Claude view: the limits of §1 stay.
- **AI provider plugin.** The viewer's Lookup panel has an "Ask AI" tab (§5) that takes its provider from
  `plugin_for_purpose(AICapabilities.text_to_text)` (`gui2/llm.py` 864-865), which picks from
  `available_ai_provider_plugins()` (`ai/prefs.py` 82-83), installed plugins included (read). A provider plugin of
  ours would therefore receive, inside the real viewer, the human's selected text and question, and could forward
  them to this server or answer from it (inferred, not built). The human must pick it as the provider and ask
  through that tab.
- **The desktop viewer's own seams** (`gui2/viewer/`): it is a single-instance app whose listener takes only
  `(path, open_at, force_reload)` and reloads the book each time (`main.py` 105-109, 259-279; `ui.py` 345-357,
  653-674) (read). Inside, `web_view.py` exposes to Python what a bridge needs: `selection_changed(text, annot)`
  (301), `report_cfi` and `get_current_cfi` (299, 341, 892), `goto_cfi` (831), `goto_toc_node` (828),
  `show_search_result` (930), `trigger_shortcut` (926) and `runJavaScript` (455) (read). Calibre's own Lookup panel
  already listens to `selection_changed` (`ui.py` 259).
- **A companion viewer (path G).** `calibre-debug -e <file>` runs a Python file inside Calibre's environment
  (`debug.py` 70) (read). Such a file can start the stock viewer's main window and add a loopback socket that maps
  commands to the methods above and answers with the CFI, the selected text and a window grab (`QWidget.grab`)
  (inferred, not built). A User interface action plugin could launch it from the GUI's View button (inferred). Of the
  paths found it is the only one that gives both control (navigate, search) and read-back (position, selected text,
  image) in the real viewer without CDP.
- **Lookup source (path H).** The Lookup panel's sources are URL templates that "must start with https:// or http://
  and have {word} in it" (`lookup.py` 145); while the panel is visible, its "Update on selection change" box is
  checked and the Ask AI tab is not the current one, each selection change loads the template with the selected text
  (`update_query` 572-595, debounced; 440, 639) (read). A source `http://127.0.0.1:<port>/…?q={word}` would therefore
  hand the selected text to a local listener with no code in Calibre (inferred; not run).
- **Licensing.** A plugin or a `calibre-debug` script imports Calibre, so it is GPL-3.0 and ships as its own project;
  our server talks to it over HTTP or a socket, as it talks to the Content Server today (inferred from §9).
- **Still true:** no Calibre-side code puts the desktop viewer _inside_ a Claude view (§8). What plugins change is the
  control and read-back channel, not where the viewer is drawn.
