# Calibre MCP Server

Ubiquitous language for calibre-mcp-next: an MCP server that lets AI agents search, read and curate a
Calibre ebook library. It works at two scopes, the whole **Library** and a single **Book**.

Terms marked _(from calibre-mcp)_ keep the meaning they had in the old server's `GLOSSARY.md`.

## Language

### Library and books

**Library**:
One Calibre library served by the Content Server. A user can have several; the server addresses each
by its Library ID.

**Library ID**:
The identifier the Content Server uses for a Library in its routes (`My_Books`). Not the display name
(`My Books`), which is what the user sees.
_Avoid_: library name (when the identifier is meant)

**Default Library**:
The Library a call gets when it names none: for a read the one `CALIBRE_MCP_LIBRARY` names, else the
first one the Content Server lists, which need not be the one open in the Calibre GUI. A read may use
it; a write may not while more than one Library is served, and never takes it from the setting.
_Avoid_: current library, open library

**Content Server**:
The HTTP server built into Calibre that this server talks to for every read and every write. It owns
the library database and its safety against concurrent edits from the Calibre GUI.
_Avoid_: calibre server, web server

**Test library**:
A small Calibre library of public-domain books whose Content Server responses are recorded for tests
([ADR-0015](docs/adr/0015-content-server-tests-replay-recorded-responses.md)). Never one of the
user's own libraries.

**Book**:
One entry in a Library, with metadata and zero or more Formats. Identified by its numeric book id
within a Library.

**Format**:
One file of a Book in a given ebook format (EPUB, PDF, AZW3, …). A Book's text is always read from one
Format.

**Data file**:
A file Calibre stores with a Book besides its Formats (an errata sheet, a code archive), in the Book's
`data/` folder; named by its path inside that folder. `calibre_get_book` lists them by name and size.
_Avoid_: extra file, attachment

**Field**:
A named piece of Book metadata: a built-in one (title, authors, tags, identifiers, …) or a
[Custom column](#custom-column) (`#rating`). The set of Fields can differ between Libraries. A date the
human sets (published, a custom date such as `#read`) means a calendar day; the dates Calibre stamps
itself (added, last modified) are moments in time.
_Avoid_: column (except for custom column)

**Custom column**:
A Field the Library's owner added in Calibre, written `#` and its lookup name (`#read`), with a type, a
heading and an optional description. The set differs between Libraries.
_Avoid_: custom field, user column

**Comments**:
The Book's description as Calibre keeps it, as HTML, under the Field name `comments`: the blurb from a metadata
download or from the file, which the human may edit. Text from outside the Library, so it is shown only
inside the [Untrusted fence](#untrusted-fence). A [Custom column](#custom-column) can hold long text of
the same kind.
_Avoid_: description (a Custom column's description is its own help text), blurb, summary

**Category**:
A Field whose values Calibre groups across the Library and counts (authors, tags, series, publisher,
languages, rating, formats, a custom column). It answers "which tags do I have?", not "which Books
have this tag?".
_Avoid_: tag browser (Calibre's GUI panel that shows them)

**Category item**:
One value of a Category (the tag `Python`, the author `Tolkien`) with the number of Books that carry it,
its **carriers**.
Calibre keeps one item per name regardless of case, so a different case set on one Book renames the
item on every Book that carries it. Renaming an item to a name the Category already holds merges the
two into one item. Its **Library spelling** is the name as the Library already holds it, in its case:
a write to some Books uses it, so that it renames nothing on the others.

### Library filtering

**Search expression**:
A query in Calibre's own search language (`tags:"=Python" and pubdate:>2020`) that a tool passes to
Calibre to name a set of Books. A `word:` names a [Field](#field) only when the word is one of the
Library's search terms; any other word, colon included, is searched as plain text in every Field.
_Avoid_: search query (alone), filter

**Search hint**:
A line a result adds when its Search expression probably does not mean what the agent intended (an
unclosed quote, a word that names no Field, filler words in a Field-less expression). The expression is
still sent and answered: a Search hint explains a result, it never refuses one.
_Avoid_: warning, did-you-mean (that is one kind of Search hint)

**Saved search** _(from calibre-mcp)_:
A Calibre-native named, reusable **Search expression** stored in the Library's preferences. Any
expression uses it as `search:"=Name"`, so one Saved search can reference another. This server lists,
creates, replaces and removes them; Calibre has no rename for them.
_Avoid_: Bundle (the Old server's name for both kinds)

**Virtual library** _(from calibre-mcp)_:
A Calibre-native named **Search expression** that, chosen in the GUI, scopes the whole view to its
Books. Over the Content Server it scopes a search only when the expression names it, `vl:"Name"`; the
one chosen in the GUI is invisible there. This server lists, creates, replaces, renames and removes
them.
_Avoid_: Bundle, shelf, collection

### Reading a book

**Book text**:
The plain text of one Format of a Book, produced by a converter and then normalised. Every position
the server hands out (cursors, passages, figure positions) is an offset into it.
_Avoid_: content (alone), raw text (that is the converter's output)

**Offset map** _(from calibre-mcp)_:
Per Book, the edits from Book text positions back to the converter's raw output positions.

**Text fingerprint**:
The SHA-256 of one Book text. The same fingerprint means the same text, so the same offsets
([ADR-0070](docs/adr/0070-a-book-text-is-identified-by-its-text-fingerprint.md)).
_Avoid_: checksum (the Cursor's own field), hash, version

**Format stamp**:
The size and `mtime` of one Format file, as Calibre reports them. Another stamp means the Book text is
made again; a metadata edit leaves the stamp as it is
([ADR-0071](docs/adr/0071-the-book-text-cache-is-keyed-by-the-format-stamp.md)).
_Avoid_: file version, last modified (that is the Book's), ETag (the served file's, which the Reader uses)

**Text rules version**:
The version of everything that decides how a Book text comes out of a file: the normalisation rules, the
rule sets chosen per converter, the converters' options and the decoding of a TXT. A text made under
another one is made again.
_Avoid_: cache version (the cache file's own, for its fields), normalisation version

**Cursor**:
An opaque, server-issued handle that names a position: in one Book text, bound to its Book and Format, with the offset a read up to one stops at; in
the results of one search, bound to its Library, search expression, its [Sort](#sort) and the Fields its [Book lines](#book-line) show; in the Books of one full-text search, bound to its Library, query and `within`; in the Passages of one search inside a Book text, bound to both; in the items of one Category,
bound to its Library, Category and sort; in the [Figures](#figure) of one Book, bound to its Library, Book, Format, the offsets that narrow
the list and the [Text fingerprint](#text-fingerprint); or in the files of one **Folder import**, bound to its Library and
folder. A cursor from another Book, Format, search, Category or folder, or from another tool, is refused, never silently restarted at the
beginning.
_Avoid_: page token, offset (an offset is the cursor-free jump)

**Book line**:
One Book's entry in a list of Books: its id, title and authors, the value of the [Field](#field) the list is
sorted by, and the Fields the agent asked for; a Book's Comments are Book text, so the line only points to
their excerpt in the [Untrusted fence](#untrusted-fence) under the list. The list is built for the agent to pick Books from and to
answer a question about a few Fields of many Books without opening each one.
_Avoid_: row

**Sort**:
The order a search lists its Books in: one or more Fields, each ascending or descending, as Calibre sorts
them. A Book with no value for the first Field stays where Calibre puts it.
_Avoid_: order by

**Outline**:
The chapter map of a Book text: its sections with titles, nesting and character ranges, built from one
Outline source.
_Avoid_: TOC (that is only one Outline source), structure

**Outline source**:
What an Outline is built from: the PDF outline (bookmarks) or the EPUB table of contents that the Format
file carries, else the chapter headings a chapter detector finds in the Book text. One is chosen per
Outline, and its sections and its Front matter both come from that one.
_Avoid_: structure, TOC (only one of them)

**Front matter**:
The parts of a Book before its body (cover, title page, contents, preface) that searches rank below
body text.

**Matter kind**:
What a part of a Book is: body text, [Front matter](#front-matter), or one of three kinds of back matter: the
book's own index, a bibliography, or other pages such as copyright and advertisements. A legal page at the front
that is not Front matter by the Outline counts as the last one. Searches rank body text first.
_Avoid_: section type, chunk type

**Passage**:
A span of one Book text that any search returns, over the Library or inside one Book, with its character
offset so the agent can read on from it. Calibre full-text search returns none: it has no location below the
Book.
_Avoid_: snippet (the short excerpt Calibre full-text search shows with a Book), chunk (that is the
Index's unit, a [Chunk](#chunk))

**Section label**:
The titles that name the section of the [Outline](#outline) a Passage or a Figure stands in, from the outer
title to the inner one.
_Avoid_: chapter (a section can be smaller), section path

**Page label**:
The number of the PDF page a Passage or a Figure stands on, counted from the first page of the file. A Format
without pages has none.
_Avoid_: page (alone, when the number printed on the page could be meant)

**Place**:
Where an offset of a [Book text](#book-text) stands: the [Section label](#section-label) with the section's start
and end, and the [Page label](#page-label). Either is absent when it is not known.
_Avoid_: locator (a Passage's Place together with its Book, authors, year and Format), position (that is the offset)

**Untrusted fence**:
The delimiters around Book text and metadata in a tool result that mark it as data the agent must not
follow as instructions. Book text cannot forge or close it. It wraps Book text in both channels: the text
and every `structuredContent` field that carries it, with the same nonce. Each fenced result's text
explains it once with the same short sentence, the fence legend, which names the delimiters without the
nonce. A short [Field](#field)'s value from outside the Library (a title, an author, a tag) is fenced by
length: only when it is longer than 200 characters, each value on its own. Decided with Artem on
2026-12-13, [#478](https://github.com/caelum29/calibre-mcp-next/issues/478).

### Figures

**Figure** _(from calibre-mcp)_:
An embedded image the Book text refers to, identified by an adjacent Caption. Apart from Figures the server shows an
agent whole pages of a PDF and covers, which have no Figure label.
_Avoid_: image (when the captioned unit is meant), illustration

**Caption** _(from calibre-mcp)_:
The text line anchoring a Figure (`Figure 1-1. …`, `Рис. 1.1 …`).

**Figure label**:
The number a Book gives a Figure in its Caption (`3-2`). "3-2", "Fig. 3.2" and "Рис. 3.2" are one label.
_Avoid_: figure number (it is not a count), figure id

**Figure inventory**:
The list of the [Figures](#figure) of one Format, made with its Book text from the same file: each with its page, label,
Caption and place in the Book text, and a count of the images that have no Caption.

**Figure handle**:
The [Handle](#handle) of one Figure: its Library, Book, Format and index in the Figure inventory, with a check value of its
label, page and Caption, so that it never answers with another Figure once the file changed.
_Avoid_: Figure label (two Figures can carry one)

**Golden figure**:
A labelled Figure with its expected Caption and crop box, used to check how Figures are extracted. An EPUB
Figure has its expected image file in place of the box.
_Avoid_: golden query (that one checks ranking)

**Old extraction score**:
What the [Old server](#old-server) returns for each Golden figure.
_Avoid_: Baseline (that is the frozen lists of the Golden queries)

### Annotations and notes

**Annotation** _(from calibre-mcp)_:
A highlight or bookmark a reader made inside a Book, stored by Calibre with the Book.
_Avoid_: note

**Note** _(from calibre-mcp)_:
A text Calibre keeps for an item such as an author, a series or a tag. Not attached to a Book.

### Semantic search

**Index**:
This server's own search data for a Library: chunk vectors, keyword stems, sections and book metadata
rows. Built from Book texts; Calibre does not know about it.
_Avoid_: database, store (as a term)

**Chunk**:
The unit the Index divides a Book text into, and embeds and ranks. An agent never sees one as such: what a
search returns is a **Passage**.
_Avoid_: passage (for the Index's unit), fragment

**Outline rules version**:
The version of the rules that make an [Outline](#outline) and the [Matter kinds](#matter-kind) from a Format's
file and its Book text. The Index remembers it per Book, to tell when its sections and Matter kinds are out of date.
_Avoid_: Text rules version (that is about the Book text), schema version

**Figure rules version**:
The version of the rules that make a Book's [Figures](#figure): which there are, their Captions, their places in the
[Book text](#book-text), and the text kept around each. The Index and the Book text cache
remember it per Book, to tell when its Figures are out of date.
_Avoid_: caption version, schema version

**Chunk rules version**:
The version of the rules that cut a Book text into [Chunks](#chunk) and choose the text that is embedded. The Index
remembers it per Book.
_Avoid_: Text rules version (that is about the Book text), index version

**Index coverage**:
How many of a Library's Books the Index holds up to date, that is as made by the rules that the server has
now, out of how many the Library has. A Book made by another version of any of them is outdated. Books that
cannot be indexed, such as a scan with no text layer, are a count of their own.
_Avoid_: index status, progress

**Writer's claim**:
The right of one process to write into the [Index](#index) of a Library, kept in the Index itself: who holds it, since
when and how far its run is. The holder renews it with a heartbeat; a claim without one for a minute is abandoned,
and the next writer takes it over. Searches need none.
_Avoid_: lock (SQLite's, held for one transaction), lease, session

**Index run**:
One go at bringing the [Index](#index) of a Library on, under one [Writer's claim](#writers-claim): the Books it takes, one
at a time, each finished one kept when the run stops. `index build` makes one. What is left is read from the Index, so
a later run goes on where this one ended.
_Avoid_: job, session, resume log

**Search models**:
The two models that search by meaning runs on this computer: the embedder, which turns a text into a
vector, and the reranker, which orders what was found. Their files are pinned, and `models download`
puts them into the models folder.
_Avoid_: LLM, AI model

**Calibre full-text search**:
Calibre's own book-level full-text index, queried through the Content Server. Needs no Index of ours
and has no location below the Book.
_Avoid_: FTS (alone, it is ambiguous with our keyword half)

**Hybrid ranking**:
Ranking that fuses the vector half and the keyword half of the Index into one list.

**Query variant**:
Another wording of a search's question, a translation or keywords, that only widens the candidates of Hybrid
ranking. The question itself decides their final order.
_Avoid_: keywords, related query

**Language pack** _(from calibre-mcp)_:
One language's stemmer, stop words and detection hints for the keyword half of Hybrid ranking. Three
ship: `en`, `ru`, `uk`.

**Golden query**:
A labelled query in the retrieval eval, with the Books or Passages that count as relevant.

**Baseline**:
The frozen top-10 result lists of every Golden query that the retrieval gate compares a run against.
A ranking change either reproduces the Baseline or re-freezes it with a stated reason.

### Writes

**Write gate**:
The setting (`CALIBRE_MCP_ENABLE_WRITE`) that decides whether the server may change a Library. It is read
once at startup, before the tools are chosen: with the gate off no write tool is listed and no write port
is built, and the status tool says why. It does not say whether Calibre itself accepts writes: that
is **Write access**.
_Avoid_: read-only mode (as a term)

**Write access**:
Whether Calibre accepts writes from this server's login: `allowed`, `refused` (with Calibre's reason) or
`unknown` (with why it could not tell). `calibre_status` reports it from a probe that changes nothing,
whatever the Write gate says. It is not the Write gate, which is this server's own setting; with the gate
on and Write access refused, every write fails with `write_access_denied`.
_Avoid_: write permission, write mode

**Write call** _(from calibre-mcp)_:
A tool call that would change a Library, as opposed to a Preview of the same change.

**Field edit**:
The new value a **Write call** gives one **Field**. Before anything is read, it is put in the form
Calibre stores (a pubdate's first day, a language's ISO code) or the call is refused, so a **Preview**
shows, and a **Confirmation** covers, the value that will be written.
_Avoid_: field update, new value (as a term)

**Preview**:
The list of exactly what a destructive or bulk Write call would change, shown before anything changes:
each Book with its title, authors and a link to it in Calibre's web UI, and the ids that are no Book.
The Preview of a Selection named by a search shows the search, the number of Books and the first of them.
The Preview of a **Folder import** lists no Books: it shows the folder, the number and size of its files per Format, what was skipped and the first of the files.
_Avoid_: dry run

**Confirmation**:
The human's yes to one Preview. It is bound to what that Preview showed: if the Books changed since,
the Confirmation no longer applies. It travels as a signed token that names the Preview's Library,
ids and each Book's `last_modified` (for a **Book merge**: the names and sizes of its Books' Data files too; for a Selection named by a search: the search and one digest of
those; for a change to one Category item on every Book that carries it: the item and one digest of
those Books' ids; for a **Folder import**: the Library, the folder, the number and size of its files, and whether it uploads duplicates or makes tags of the folders; for the removal of a **Saved search** or a **Virtual library**: its name and one digest of its expression), and expires minutes later. A client that declares form
elicitation asks the human for it; on any other connection the model passes the token back after the
human said yes in the conversation (the in-band path).
_Avoid_: approval (by the model)

**Committed write**:
A write the Content Server has applied, whether or not its reply reached this server. A committed write
is never reported as failed.

**Unconfirmed write**:
A write sent to the Content Server whose outcome this server does not know, because no answer came
back or the answer was a server error, and one read afterwards did not show the Library holding what
the write asked for ([ADR-0027](docs/adr/0027-an-unconfirmed-write-is-checked-by-one-read.md)). It is
reported as neither a **Committed write** nor a failure, and the model checks the Library before it
tries again. An added file is checked by no read: a search cannot tell its new Book from a copy added
earlier, so an add with no answer is always reported as an Unconfirmed write for that file (#33).
_Avoid_: failed write (when no answer came)

**Selection**:
The Books one call works on, named by Book ids or by a **Search expression**, never by both. The
Selection of a bulk Write call is read when the Preview is made, and the Confirmation covers exactly the
Books found then: if the expression finds a different set of Books by the time of the Confirmation,
nothing is changed.
_Avoid_: matched books, targets, book set

**Add root**:
A folder `calibre_add_books` may read files from (`CALIBRE_MCP_ADD_ROOTS`). A path counts as inside one
only by its real location, links resolved, and a path outside every Add root is refused before any of
the file is read. The folder of a **Folder import** is an Add root or inside one; no call lists the Add roots, and a refusal names them.
_Avoid_: import root, whitelist

**Folder import**:
A **Write call** that adds the ebook files under one folder of an **Add root**, a page at a time, each
page continued by a **Cursor** until the folder is done. A large folder asks the human once, through a
**Preview** and a **Confirmation** ([ADR-0047](docs/adr/0047-a-folder-is-added-by-add-books-in-time-bounded-pages-without-server-state.md)).
_Avoid_: import run, batch job

### Curation

**Metadata check**:
One rule a Book's Fields should meet (an ISBN passes its checksum and is stored as ISBN-13, a title is
not a raw file name, a series has no gap) or, only when asked for, its file (it has a text), run over
the Books of a Library or a part of it.
_Avoid_: quality check, lint

**Metadata issue**:
A Book that fails a **Metadata check**, with what fails and the fix, when the fix is known.
_Avoid_: problem, warning (alone)

**Metadata proposal**:
The Field changes this server suggests for one Book (from an ISBN found in its text, or metadata
Calibre looked up online), filling only Fields that are missing or weak. It is never written by the
tool that makes it: the human or the model applies it as an ordinary update of the Book.
_Avoid_: recovery, enrichment (for the suggestion itself)

**Duplicate**:
A Book that has the same ISBN as another Book or as a file being added (an ISBN-10 and the ISBN-13
made from it are the same ISBN), or the same work: the same title and authors once case, accents,
punctuation and a filename slug are folded, with no conflicting edition and no conflicting volume,
book or part number, wherever the title names it ("Vol. II" and "Volume 2" are one number); the
signs `+` and `#` in a title are kept, so C, C++ and C# are different works; a Book without authors
is compared by its title. `calibre_add_books` does not upload a file that has a Duplicate unless the call allows it;
Calibre's own check, the same title and authors, runs after this server's.

**Duplicate group**:
The Books of one Library that are Duplicates of one another, with a verdict (the same work, maybe
another edition, or not the same work), what they share and where they differ, and the Book
recommended as the **Target Book**.
_Avoid_: merge safety, cluster

**Book merge**:
Moving what one or more **Source Books** have into a **Target Book** of the same Library, as Calibre's
own merge does: the Formats the Target Book lacks, Field values that fill what it leaves empty or
add to its tags, identifiers, comments and custom columns of the same kinds, and the Data files; then
the Source Books go to Calibre's trash. A bare "merge" is the merge of two Category items.
_Avoid_: dedupe, survivor

**Target Book**:
The Book a Book merge keeps; where it already has a Format or a Field value, its own wins.

**Source Book**:
A Book a Book merge empties into the Target Book and then sends to Calibre's trash, with its
Annotations.

### Serving

**Handle**:
An opaque, server-issued value in a tool result that names exactly what the model saw (a position in
a Book text, the Library and the ranked book ids of a search, or the file and the place a Reader was
opened at), so a later call from any server process can act on it without server-side state. A Cursor
is the Handle for a position.
_Avoid_: session id, cache key

**Data directory**:
The directory where this server keeps what must survive a restart: the Book text cache, the Index and
its own keys, and the models unless they have a folder of their own. No file in it is shared with the Old server
([ADR-0067](docs/adr/0067-a-next-step-names-the-whole-command-and-the-models-have-a-folder.md)).
_Avoid_: cache dir, index dir (each is only part of it)

**Widget**:
An MCP Apps view a client draws beside a tool result. Its data comes through app-only tools that
resolve a Handle, never through a cache ([ADR-0012](docs/adr/0012-widgets-resolve-handles-not-caches.md)).
The text result is complete without it.

**Cover board**:
The Widget that shows the covers of the Books a search ranked, in the order the model saw them.

**Book card**:
The Widget that shows one Book's details and cover.

**Reader**:
The Widget that shows one Format of a Book as the human reads it, page by page, opened by the model at a
place it names: a PDF page, or the place of a Passage or an Outline section. Decided with Artem on
2026-12-17, [#707](https://github.com/caelum29/calibre-mcp-next/issues/707).
_Avoid_: viewer (that is Calibre's own desktop app)

**Reader state**:
What a Reader tells the model about the human's reading: the Book, the PDF page or section, the search, the
highlight, and the text the human selected, as Book text inside the Untrusted fence.
_Avoid_: selection (that is the Books one call works on), viewer state

### Diagnosis

**Server log**:
This server's own record of what happened: one line per event, written for a coding agent to read,
kept in the Data directory and shared by every server process
([ADR-0020](docs/adr/0020-server-log-written-for-agents.md)). It holds ids, codes and search
queries, never Book text or metadata text.
_Avoid_: error journal, error log (it records successful calls too)

**Server fault**:
A failure the model cannot fix by changing its call, because Calibre, the configuration or this
server is at fault: for example Calibre unreachable or too slow, a refused login, an unreadable
answer, a bug. Its opposite is a failure the model fixes itself, such as a malformed search or an
unknown Book id. Which error codes are Server faults is decided in the code, one table for every
error code, not listed here.

**Recent errors**:
The Server faults one server process has seen since it started, a repeated one counted once with how
often it recurred, as `calibre_status` shows them.

### Porting

**Slice**:
One end-to-end step of the rewrite that is usable on its own: Read, Write, Semantic search, in that
order, Curation (metadata checks, duplicates, Saved searches and Virtual libraries) after Write, and
Figures (listing them and showing them; the search over their Captions belongs to Semantic search).
_Avoid_: phase, milestone (for one slice)

**Old server**:
`caelum29/calibre-mcp` at 0.x, the read-only reference this rewrite ports ideas from.
_Avoid_: v1, legacy (legacy means the 2025 protocol era)

**Protocol era**:
Which MCP revision a connection speaks: modern (2026-07-28) or legacy (the 2025 family and earlier).
