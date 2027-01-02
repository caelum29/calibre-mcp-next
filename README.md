# calibre-mcp-next

A from-scratch rewrite of [calibre-mcp](https://github.com/caelum29/calibre-mcp): an MCP server for
a [Calibre](https://calibre-ebook.com/) ebook library, built for MCP protocol revision 2026-07-28 on
the TypeScript SDK v2, with [NestJS MCP](https://docs.nestjs.com/mcp/overview).

**Status:** early. The Read Slice is nearly done ([ADR-0001](docs/adr/0001-port-by-vertical-slices.md)):
the server finds, describes and reads the Books of a Library. The Write Slice comes next, then
Semantic search.

## Tools

In `tools/list` order (`test/readme-tools.test.ts` keeps this list equal to `src/tools/pipeline/registry.ts`):

- `calibre_status`: whether the Content Server is reachable, which Libraries it serves, whether Calibre accepts writes from this login (Write access), which local text converters are missing, and Recent errors.
- `calibre_list_libraries`: the Libraries, with their Library ID, how many Books each has, and its Saved searches and Virtual libraries by name.
- `calibre_find_books`: Books by title, author, tag, series or any Calibre search expression, by title or newest added first, with up to three Fields (rating, tags, series, a custom column, an excerpt of the Comments, …) on each Book through `include`; `comments_chars` sets how long the excerpt is.
- `calibre_get_book`: every Field and Format of one Book, with a link to it in Calibre's web UI, a download link per Format and for the cover, and its Data files.
- `calibre_search_full_text`: Books whose text matches, through Calibre's full-text search.
- `calibre_read_book`: the text of one Book, a window at a time.
- `calibre_search_in_book`: where a phrase, words or a regex occur inside one Book.
- `calibre_get_book_outline`: the chapter map of one Book, with where each part starts.
- `calibre_search_annotations`: the highlights and bookmarks the user made in Calibre's viewers, by text or for one Book; needs Calibre 9.18 and a Content Server that allows changes, even to read them.
- `calibre_search_notes`: the Notes the user keeps in Calibre on authors, series, tags and other Category items, by text (a Content Server that allows changes) or one item's whole Note (no write access), each with the `calibre_find_books` query that lists its item's Books; both need Calibre 9.18.
- `calibre_list_category_items`: the items of one Category (tags, authors, series, publishers, languages, ratings, formats or a custom column) with how many Books carry each, each with the `calibre_find_books` query that lists its Books; `name_filter` finds items by name with a case-insensitive regex.
- `calibre_show_book`: opens one Book's PDF in the Reader beside the chat at a page or at a character offset, marking there the short quote given as `highlight`, or without one the Book text at the offset, and says that page's place in the Book text for `calibre_read_book` and the Outline section it is in.
- `calibre_cover_board`: the covers of the Books a `calibre_find_books` result lists, for the Cover board Widget only (app-only, hidden from the model).
- `calibre_book_card`: one Book's details, description, cover and download links, for the Book card Widget only (app-only, hidden from the model).
- `calibre_open_book`: opens a Book in the local Calibre viewer, for the Widgets' Open button only (app-only, hidden from the model).
- `calibre_reader_bytes`: one chunk of the PDF a Reader shows, at most 512 KiB, for the Reader only (app-only, hidden from the model).
- `calibre_reader`: the title, authors, cover and Outline of the Book a Reader shows, with the PDF page each section starts on, each page's offset and the place opened, for the Reader only (app-only, hidden from the model).
- `calibre_get_figures`: up to 3 images from a Book's PDF: Figures named by the handles `calibre_list_figures` gives or by the labels printed in the Book ("Figure 2.2 of Book 13" is one call), or whole pages as they are printed, of a scan too; each image has a name, its Caption and its section beside it; needs macOS, whose `sips` makes the images, and poppler.
- `calibre_list_figures`: the Figures (captioned images) of one Book's PDF, or of a part of it given by offsets, a page at a time: each with its Figure label, Caption, section, PDF page, offset and a handle that names it, and how many images have no Caption.
- `calibre_check_metadata`: the Metadata checks of a Library, or the Books a query or book_ids name (up to 2000): each Book with no ISBN, an ISBN that fails its checksum, or one stored as ISBN-10 or with hyphens, missing authors, publication date, publisher or tags, a raw file name as title, suspect authors or an author sort that does not match them, and each series with a gap or a repeated number, with its fix and the counts per check; with `checks: ["no_text"]` it also opens each Book's file, up to 20 Books per call, and lists the ones without text (scans that need OCR, Formats it cannot read); changes nothing, so listed whatever the Write gate says.
- `calibre_find_isbn`: the ISBN printed in the text of one Book: up to five candidates, each with whether an "ISBN" label preceded it and a snippet of the text around it, and, when they are one ISBN, the ready change for `calibre_update_book` as an ISBN-13; a Book with no candidates says why; changes nothing, so listed whatever the Write gate says.
- `calibre_lookup_metadata`: one Book looked up online through the metadata sources set up in Calibre, by its ISBN, an ISBN in its text or its title, with the change for `calibre_update_book` that fills only the missing or weak Fields (title, authors, publisher, publication date, series, ISBN), and warnings when the match is doubtful; needs Calibre 9.19 and a Content Server that allows changes, though it changes nothing, so listed whatever the Write gate says; for its Amazon source Calibre may download or update a browser of its own (over 1 GB) without asking ([what was seen](docs/research/metadata-download.md#a-lookup-can-download-a-browser)).
- `calibre_find_duplicates`: the Duplicate groups of a Library of up to 2000 Books, or of the Books a query or book_ids name, each compared with the whole Library: same ISBN or same work, with a verdict (`same`, `edition?`, `different`), what the Books share and where they differ, and the recommended Target Book with the rule that chose it; changes nothing, so listed whatever the Write gate says.
- `calibre_add_books`: add local ebook files, or the ebook files of a folder inside `CALIBRE_MCP_ADD_ROOTS` (up to 20 for now), as new Books, each checked for a duplicate before it is uploaded; listed only with the Write gate on.
- `calibre_remove_books`: move Books to Calibre's trash, only after the user confirms the Preview (through elicitation where the client supports it, else in-band); listed only with the Write gate on.
- `calibre_merge_books`: merge up to 10 Source Books into the Target Book, as Calibre's own merge does: the Formats, empty Fields, tags, identifiers, Comments, custom column values, Data files and cover it lacks move to it, then the Source Books go to Calibre's trash, only after the user confirms the Preview, which shows all of it, the verdict and the Annotations that go to the trash; a Data file whose name is taken is renamed, and merging Data files needs Calibre 9.18; listed only with the Write gate on.
- `calibre_rename_category_item`: rename one tag, series, publisher or custom column value on every Book that carries it, or merge it into another, only after the user confirms the Preview; needs Calibre 9.18; listed only with the Write gate on.
- `calibre_remove_category_item`: take one tag, series, publisher or custom column value off every Book that carries it, only after the user confirms the Preview; needs Calibre 9.18; listed only with the Write gate on.
- `calibre_manage_saved_searches`: list a Library's Saved searches with how many Books each finds, save one (create it, or replace its expression) once Calibre has run it, or remove one after the user confirms the Preview, which names the Saved searches and Virtual libraries that use it; needs Calibre 9.18; listed only with the Write gate on.
- `calibre_manage_virtual_libraries`: list a Library's Virtual libraries with how many Books each holds, save one (create it, or replace its expression) once Calibre has run it, rename one, which names the Saved searches and Virtual libraries still using the old name, or remove one after the user confirms the Preview; needs Calibre 9.18; listed only with the Write gate on.
- `calibre_update_books`: add and remove tags on up to 50 Books by id or up to 500 Books a Calibre query finds, only after the user confirms the Preview; each Book is written on its own and reported with its outcome; listed only with the Write gate on.
- `calibre_update_book`: set Fields of one Book (title, tags, identifiers, custom columns, …); listed only with the Write gate on.

## Run

```sh
pnpm install
pnpm build
node dist/main.js   # speaks MCP on stdin/stdout
```

Claude Desktop / Claude Code config:

```json
{ "mcpServers": { "calibre-next": { "command": "node", "args": ["/path/to/calibre-mcp-next/dist/main.js"] } } }
```

The entry points at the main checkout's `dist/main.js`, never at a worktree's. `pnpm desktop [<ref>]`
(default `origin/main`), run from any checkout of the repository, switches the main checkout to that
ref and rebuilds it there, so it is the one command that changes what Desktop runs; restart Desktop
afterwards. It refuses a main checkout with uncommitted or untracked files.

Search by meaning (its tools are not built yet) needs two models, about 723 MB, which only this command
downloads:

```sh
node /path/to/calibre-mcp-next/dist/main.js models download
```

They go to `CALIBRE_MCP_MODELS_DIR`, by default `models` in the data directory. A terminal does not
have the settings of your MCP client: set there the `CALIBRE_MCP_SERVER_URL`,
`CALIBRE_MCP_DATA_DIR` and `CALIBRE_MCP_MODELS_DIR` your client config sets. The command prints the
three it works with before it starts, and writes nothing to stdout.

Then build the Index of a Library, which takes minutes for a hundred Books and hours for a thousand:

```sh
node /path/to/calibre-mcp-next/dist/main.js index build
```

It indexes the Books the Index does not hold yet, newest first, and names each one it skips. Stop it with
Ctrl-C whenever you like: the finished Books stay, and the same command goes on with the rest. `--library <id>`
names the Library when the Content Server serves several, and `--within <expression>` takes only the Books that
Calibre search finds; with `--again` it makes those Books again. It asks for 5 GiB of free space.

The server also serves the skill `calibre` ([skills/calibre/](skills/calibre/SKILL.md)) to clients
that load skills over MCP. Not showing up in Claude Code? It skips MCP-served skills when
`DO_NOT_TRACK` is set: start it with `env -u DO_NOT_TRACK claude`.

Settings are environment variables, listed with their defaults in [.env.example](.env.example).
Write tools are listed only when `CALIBRE_MCP_ENABLE_WRITE` is on. With several Libraries,
`CALIBRE_MCP_LIBRARY` (a Library ID or display name) says which one a read uses when the call names
none; a write still has to name its Library.

Until it ships as `calibre-mcp` 1.0 (`docs/adr/0006-next-becomes-calibre-mcp-1-0.md`), it runs
beside the old server under its own name, `calibre-mcp-next`, with its own data directory, so both
can be connected at once and compared.

The server answers both 2026-07-28 clients and clients that still open with the 2025 `initialize`
handshake; `calibre_status` reports which one this connection uses.

## Develop

See [AGENTS.md](AGENTS.md) for the layers and invariants. `pnpm check` runs everything CI runs.
[docs/metrics.md](docs/metrics.md) describes the report on escaped defects, for the maintainer.

## License

MIT
