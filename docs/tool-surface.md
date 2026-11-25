# Proposed tool surface for calibre-mcp-next

Status: **draft for discussion**, 2026-11-25. Nothing here is decided yet.

This document proposes the model-facing tools of the rewrite. It starts from the 20 model-facing
tools of [`caelum29/calibre-mcp`](https://github.com/caelum29/calibre-mcp) at `dfe9a8e`
(the generated catalog `docs/tool-catalog.json` there), splits the ones that hide several jobs
behind a `mode` / `action` / `scope` / `target` / `kind` parameter, and maps every new tool to the
code that already does the work in the old repo.

Markers used below:

- **(guess)** marks a claim nobody has checked: a client behaviour, an SDK detail, or a number
  estimated rather than measured. Check it before turning it into a decision.
- `old: calibre_x mode=y` names the old tool and the parameter values the new tool replaces.
- File paths without a repo prefix are in `caelum29/calibre-mcp` (`src/...`).

## 1. Why split

The old server kept the surface at about 20 tools on purpose: selection accuracy degrades as
confusable tools pile up, so related subcommands were folded into intent tools (old repo
`CLAUDE.md`, "Tool-count ≤ ~20", D-005). The price is that several tools are really two or three
tools sharing a name, and the model has to pick the right parameter combination from a long
description:

| Old tool | Hidden jobs | Result shape changes with the parameter? |
|---|---|---|
| `calibre_search` | metadata search (`mode=meta`), library full-text (`mode=fts`), in-book keyword snippets (`scope=book`), counting (`countOnly`) | yes: books, books with snippets, snippets, a number |
| `calibre_semantic_search` | rank books (`scope=library`), rank passages in a book (`scope=book`), search figure captions (`target=figures`) | yes: books, passages, figures |
| `calibre_search_annotations` | highlights and bookmarks (`kind=annotations`), notes on authors/tags/series (`kind=notes`) | yes |
| `calibre_find_duplicates` | group the library (`mode=identical/similar`), diff 2+ given books (`mode=compare`) | yes: groups vs a field diff |
| `calibre_manage_bundles` | list, create, update, delete (`action`) | yes, and read vs write |
| `calibre_get_content` | read text (default), chapter map (`structure=true`) | yes |
| `calibre_get_figures` | list figures (no `indexes`), fetch images (`indexes`) | yes: captions vs images |
| `calibre_list_categories` | list category names (no `field`), list one category's values (`field`) | yes |

The rule this proposal applies:

> **Split a tool when a parameter changes the result shape or the side effect (read vs write).
> Keep a parameter when it only tunes how the same result is produced** (ranking mode, sort,
> limit, fuzziness).

The rule also serves clients that call tools from code (Claude Code's experimental Code Mode,
Cloudflare-style code mode): code written against a tool breaks when its result shape depends on
an argument (insights file, item 12). One tool, one `outputSchema`, one shape.

## 2. Proposed tools

Names keep the `calibre_` prefix for now (open question 1). Verbs follow the user's intent
(`find`, `read`, `search`), not the Calibre subcommand.

### 2.1 Library and status

| New tool | Replaces | Code it maps to (old repo) | Notes |
|---|---|---|---|
| `calibre_list_libraries` | `calibre_list_libraries` | `src/tools/calibre_list_libraries.ts`, `src/calibre/discover.ts` | Also returns each library's category (field) names, so the separate "list categories" call goes away. **(guess)** that this fits in one Content Server round trip per library. |
| `calibre_status` | `calibre_ping` | `src/app/library-index.ts` (index coverage), `src/semantic/status.ts`, `src/domain/write-access.ts` | Rename only: "ping" undersells a report on writes, index coverage and recent errors. |

### 2.2 Finding books (library scope)

| New tool | Replaces | Code it maps to | Notes |
|---|---|---|---|
| `calibre_find_books` | `calibre_search mode=meta scope=library`, `countOnly` | `src/tools/calibre_search.ts`, `src/app/bundles.ts` (filter), `src/domain/search.ts` | Calibre query syntax over metadata. Always returns `total`; `limit: 0` gives a count, so `countOnly` disappears and the shape stays fixed. |
| `calibre_search_full_text` | `calibre_search mode=fts scope=library` | `src/calibre/fts.ts`, `src/calibre/fts-highlight.ts`, `src/app/bundles.ts` | Calibre's own FTS: book-level hits with snippets, needs no index of ours. |
| `calibre_find_books_by_topic` | `calibre_semantic_search scope=library target=text` | `src/semantic/retrieve.ts`, `src/semantic/fusion.ts`, `src/app/live-hits.ts`, `src/app/bundles.ts` | Meaning-based ranking of books. Keeps `mode: hybrid \| vector \| keyword` as a ranking knob (same shape). |

### 2.3 Inside one book

| New tool | Replaces | Code it maps to | Notes |
|---|---|---|---|
| `calibre_get_book` | `calibre_get_book` | `src/tools/calibre_get_book.ts`, `src/app/resolve-id.ts` | Unchanged. |
| `calibre_get_book_outline` | `calibre_get_content structure=true` | `src/domain/structure/chapters.ts`, `src/calibre/epub-toc.ts`, `src/calibre/pdf-outline.ts` | Chapter map with per-chapter cursors. |
| `calibre_read_book` | `calibre_get_content` (text) | `src/tools/content-chunk.ts`, `src/tools/content-cursor.ts`, `src/calibre/extract.ts` | Opaque cursor bound to `{id, format}`, `offset` as the cursor-free jump (old invariant kept). |
| `calibre_search_in_book` | `calibre_search scope=book` + `calibre_semantic_search scope=book target=text` | `src/semantic/retrieve.ts`, `src/semantic/snippet.ts`, `src/domain/search/keyword-plan.ts`, `src/calibre/fts.ts` | One tool returning passages with `charStart` for `calibre_read_book offset`. Hybrid when the book is indexed; when it is not, it falls back to Calibre FTS snippets and says so in the text ("degrade, don't fail", insights item 18). The old pair confused the model: the `calibre_search` description had to steer away from itself toward `calibre_semantic_search`. |
| `calibre_find_figures` | `calibre_get_figures` (list) + `calibre_semantic_search target=figures` | `src/calibre/figure-inventory.ts`, `src/domain/figures/`, `src/semantic/store/figures.ts` | Returns figure references (book, index, location, caption). With `bookId` and no `query` it lists the book's figures; with `query` it ranks captions, in one book or the library. Same shape in every case. |
| `calibre_view_figures` | `calibre_get_figures indexes=[…]` | `src/calibre/figure-fetch.ts` | Returns up to 3 images. Separate because it spends image tokens and returns image content, not references. |

### 2.4 Annotations and notes

| New tool | Replaces | Code it maps to | Notes |
|---|---|---|---|
| `calibre_search_highlights` | `calibre_search_annotations kind=annotations` | `src/tools/search-annotations.ts`, `src/calibre/annotations.ts`, `src/app/bundles.ts` | Highlights, their notes, bookmarks; optional `bookId`. |
| `calibre_get_item_notes` | `calibre_search_annotations kind=notes` | same files | Notes attached to authors, series, tags, publishers. Takes `field` + `item` (or a query) instead of the `"authors:Name"` string trick. |

### 2.5 Browsing values

| New tool | Replaces | Code it maps to | Notes |
|---|---|---|---|
| `calibre_list_values` | `calibre_list_categories field=…` | `src/calibre/content-server.ts`, `src/tools/user-regex.ts` (valueFilter) | `field` becomes required. The list of fields, custom columns included, is generated into the tool description at startup from Content Server field metadata (the leon-telemetry `query` pattern, insights item 13), and returned by `calibre_list_libraries`. **(guess)** that field metadata is identical enough across libraries to describe once; if not, the description lists the default library's fields. |

### 2.6 Curation (read-only analysis)

| New tool | Replaces | Code it maps to | Notes |
|---|---|---|---|
| `calibre_audit_metadata` | `calibre_quality_report` | `src/domain/curation/quality.ts`, `src/app/select-books.ts`, `src/app/bundles.ts` | Rename to a verb. |
| `calibre_find_duplicates` | `calibre_find_duplicates mode=identical/similar` | `src/domain/curation/duplicates.ts`, `src/domain/curation/normalize.ts`, `src/app/select-books.ts` | Keeps `match: exact \| fuzzy` (same shape: groups with a merge-safety score). |
| `calibre_compare_books` | `calibre_find_duplicates mode=compare` | `src/domain/curation/duplicates.ts`, `src/domain/merge.ts` | Field-by-field diff of 2+ books; the natural step before `calibre_merge_books`. |
| `calibre_lookup_metadata` | `calibre_recover_metadata` | `src/app/isbn-scan.ts`, `src/enrich/`, `src/domain/enrich/` | Rename: the tool looks metadata up online and proposes changes; it never writes. |

### 2.7 Writes

All writes keep the old two-key gate (master switch + per-tool `annotations`, old
`src/tools/write-gate.ts`), preview-first for destructive or bulk writes, and the
"never report a committed write as failed" policy (`src/app/write-policy.ts`).

| New tool | Replaces | Code it maps to | Notes |
|---|---|---|---|
| `calibre_add_book` | `calibre_add_book` | `src/calibre/add-report.ts`, `src/domain/curation/add-probe.ts`, `src/tools/add-path.ts` | Unchanged. |
| `calibre_update_book` | `calibre_update_book` | `src/app/merge-identifiers.ts`, `src/app/write-policy.ts` | Unchanged. |
| `calibre_update_books` | `calibre_bulk_update` | `src/app/select-books.ts`, `src/app/tag-spelling.ts`, `src/app/merge-identifiers.ts`, `src/domain/tag-ops.ts` | Plural name instead of "bulk". Preview-first. |
| `calibre_set_isbn_from_text` | `calibre_extract_isbn` | `src/app/isbn-scan.ts`, `src/domain/curation/isbn.ts` | Name says it writes `identifiers:isbn`. **(guess)** that it could instead become a `source: "text"` option of `calibre_lookup_metadata` followed by `calibre_update_book`, saving a tool; that costs one extra call per book. |
| `calibre_remove_books` | `calibre_remove_book` | `src/app/remove-settle.ts`, `src/app/prune-removed.ts` | Plural to match `ids`. Preview-first. |
| `calibre_merge_books` | `calibre_merge_books` | `src/app/merge-verify.ts`, `src/app/prune-removed.ts`, `src/domain/merge.ts` | Keeps `mode: merge \| safe \| formatsOnly`: same effect family, same result shape. |
| `calibre_list_bundles` | `calibre_manage_bundles action=list` | `src/app/bundles.ts` | Read-only, so it stays visible with writes off. |
| `calibre_save_bundle` | `calibre_manage_bundles action=create/update` | `src/app/bundles.ts` | Upsert. Preview-first. |
| `calibre_delete_bundle` | `calibre_manage_bundles action=delete` | `src/app/bundles.ts` | Preview-first. |
| `calibre_build_index` | `calibre_build_index` | `src/app/build-index.ts`, `src/app/index-book.ts` | Unchanged. Candidate for the Tasks extension (`io.modelcontextprotocol/tasks`) on top of the current "still running, call again" path; **(guess)** that clients support it yet. |

### 2.8 Widget-internal (not model-facing)

`calibre_board_data` and `calibre_open_book` stay app-only (`_meta.ui.visibility: ["app"]`).

## 3. Tool count

| | Old | Proposed |
|---|---|---|
| Model-facing, writes on | 20 | 28 |
| Model-facing, writes off (write gate hides tools without a preview) | 18 | 26 |
| Widget-internal | 2 | 2 |

The write-off numbers follow the old gate: preview-first tools stay listed as read-only, and the two
tools with `writeCall: "always"` (`add_book`, `update_book`) are hidden; `build_index` writes only
our own index and is not gated. Counted by hand from the old `writeCall` declarations, not by a generator.

FaceDeer-parity work still missing from both columns (convert, export, add/remove a format,
custom-column management) would add **(guess)** 3–5 tools, so the realistic end state is about
30–33.

## 4. Living with ~30 tools

28–33 tools is past the "≤ ~20" line the old repo drew. Four levers, in the order this proposal
would use them:

1. **Make the names do the selecting.** The split above removes the "which parameter combination"
   problem; each tool's first description sentence states the one job and the sibling to use
   otherwise. Anthropic reports tool search raising MCP-eval accuracy on large catalogs
   (Opus 4.5: 79.5% → 88.1%) and helping little below about 10 tools (mastery-v3
   `research/code-as-tool-interface.md` §4c, read via search highlights, not the full page).
   Searchable, distinct names are what tool search ranks on.
2. **Let clients defer loading.** Deferred loading is decided by the client, not the server:
   Claude Code and the Claude API tool search load a tool's full schema only when the model
   searches for it. **(guess)** Claude Code turns this on automatically once MCP tool definitions
   pass a share of the context window; check the current docs before relying on it. **(guess)**
   Claude Desktop does not defer, so on Desktop all ~30 schemas are paid up front. The server's
   part: short descriptions, schemas without long prose, deterministic `tools/list` order.
3. **Toolsets chosen by config.** An env var such as `CALIBRE_MCP_TOOLSETS=core,reading,curation,write,index`
   lets a user trim the surface per client (for example `core,reading` on Desktop). **(guess)**
   GitHub's MCP server ships the same idea as `--toolsets`; confirm before citing. Proposed sets:
   - `core`: list_libraries, status, find_books, find_books_by_topic, get_book (5)
   - `reading`: get_book_outline, read_book, search_in_book, search_full_text, find_figures, view_figures, search_highlights, get_item_notes, list_values (9)
   - `curation`: audit_metadata, find_duplicates, compare_books, lookup_metadata, list_bundles (5)
   - `write`: add_book, update_book, update_books, set_isbn_from_text, remove_books, merge_books, save_bundle, delete_bundle (8)
   - `index`: build_index (1)
4. **The write gate trims a little.** With writes off the model loses the two tools that always
   write; the preview-first writes stay listed, so the saving is 2 tools, not the whole write set.

## 5. Code mode

The insights file (items 11–12, from mastery-v3 `concepts/code-as-tool-interface.md`) gives the
position: reads and computation through code, irreversible writes through narrow typed tools with
confirmation; and do not nest code mode inside the server ("code in code") when the client already
runs code.

What that means here:

1. **Design for client-side code mode first.** Claude Code's Code Mode (experimental, terminal
   sessions only, per mastery-v3 `research/claude-code-code-mode.md`) lets the model call our tools
   from JavaScript and keep intermediate results out of context. That needs: an `outputSchema` on
   every read tool, a result shape that does not change with arguments or result size, cursors in
   `structuredContent` as well as in the text, and no "call again" protocol hidden in prose.
   The split in §2 is most of this work.
2. **Keep text content complete.** Claude Desktop shows the model only the text content (old repo
   canary #434), and Code Mode is not on Desktop, so every result still carries the ranked hits,
   excerpts and cursors in text.
3. **One read-only query tool, later.** A candidate 29th tool, `calibre_query`: the model sends a
   Calibre search expression plus a list of fields and an optional group-by, and gets rows back
   with a row cap and a char budget. That covers "how many PDFs per publisher without an ISBN"
   without paging through `calibre_find_books`. It accepts a query language Calibre already
   defines, so it needs no sandbox. Read-only must hold below the model (insights item 15): the
   tool only issues Content Server GET reads. **(guess)** that `/ajax` endpoints return enough
   fields to group on without N+1 requests; measure before building.
4. **Not proposed:** a server-side JavaScript sandbox. It duplicates what Code Mode clients do,
   needs a real sandbox, and weaker models gain less from it (insights item 11).

## 6. Use-case gaps the split exposes

The old `src/app/` holds use-cases for index builds, writes, selection and bundles, but the read
paths live in tool modules: `calibre_search`, `calibre_semantic_search`, `calibre_get_content`,
`calibre_get_figures` and `calibre_search_annotations` import nothing or little from `src/app/`
(checked with a grep of their imports). Splitting them means writing those use-cases first, so
the new tools are thin adapters (insights item 20, "MCP as one more adapter over use-cases"):

- `app/find-books` (metadata + count), `app/full-text-search`, `app/rank-books`
- `app/search-in-book` (hybrid with FTS fallback), `app/read-book` (cursor + outline)
- `app/figures` (inventory, caption ranking, fetch), `app/annotations`

## 7. Open questions

1. **Prefix.** Claude Code already namespaces MCP tools (`mcp__<server>__<tool>`), which makes
   `calibre_` redundant there. **(guess)** Claude Desktop also shows the server name but does not
   namespace the names the model sees, which is when the prefix helps. Decide after checking.
2. **`set_isbn_from_text`**: keep as its own write, or fold into lookup + update (§2.7)?
3. **`search_full_text` vs `find_books_by_topic`**: two library-level text searches remain. Is
   "exact words" vs "meaning" a clear enough line for the model, or should hybrid ranking fold FTS
   in when no index exists?
4. **Toolset defaults** per client (§4.3).
5. **MRTR confirmation**: keep in-band `preview`/`confirm` as the fallback in any case (insights
   item 4); decide whether to add `input_required` for clients that support it.

## Sources

- `caelum29/calibre-mcp` at `dfe9a8e`: `docs/tool-catalog.json`, `CLAUDE.md`, `src/app/`, `src/tools/`.
- Insights summary for this rewrite: project file `insights/mastery-v3-insights.md` (2026-11-25),
  drawn from `caelum29/claude-code-mastery-v3` at `cc106ba`.
- mastery-v3 `research/code-as-tool-interface.md` (tool-search numbers, code-mode trade-offs) and
  `research/claude-code-code-mode.md` (Code Mode limits). Both are finding aids, not primary sources.
