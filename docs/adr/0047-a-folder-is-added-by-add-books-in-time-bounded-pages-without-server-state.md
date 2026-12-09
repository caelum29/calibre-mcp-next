---
status: accepted
date: 2026-12-09
---

# A folder is added by `calibre_add_books` itself, in time-bounded pages that keep no server state

Decided with Artem on 2026-12-09, grilling
[#561](https://github.com/caelum29/calibre-mcp-next/issues/561) (Q1–Q15).

A person with hundreds of scattered PDF files wants them to become an organized Library. Until now
`calibre_add_books` took up to 20 paths per call and the agent had to know every path itself: 900 paths
pass through the model twice, a closed chat at file 340 leaves no record, and nothing tells the human
what is about to happen. This journey is the acceptance case for the Curation tools (#445, #461, #238),
and the import does not wait for #461.

## Decision

- **A second mode of `calibre_add_books`, not a new tool and not a run record.** `folder` replaces
  `paths` (mutually exclusive), and `cursor` continues a folder. The server walks the folder itself and
  keeps **no run record**: a **Cursor** bound to the Library, the folder and the position in the
  path-sorted list carries what a later call needs, including the running totals and the
  Confirmation. A lost Cursor costs only time: the same `folder` again returns the files already added
  as `duplicate`, because the add-time check for a **Duplicate** is the record.
- **Which files:** recursive; `pdf`, `epub`, `mobi`, `azw`, `azw3`, `fb2`, `djvu`; hidden files and
  folders, `.part`/`.crdownload` and empty files are skipped, and so is a link leading out of its root.
  The result counts what it skipped by reason and never names a skipped file.
- **Only Add roots:** `folder` is an **Add root** or inside one, judged by its real path; anything else
  is refused with `path_not_allowed` and the roots, so the tool is no directory-listing oracle for `~/`.
  A folder the agent cannot name as this computer sees it (for example a path from a virtual machine's
  file system, unverified for Cowork) gets the same refusal, which tells the agent to ask the user for
  the path. Paths in results are relative to `folder`. No call lists the roots, and `calibre_status`
  does not change.
- **A page is bounded by time, not by count:** files are taken in turn until 40 s have passed (under
  the client's 60 s tool timeout), always at least one, at most 50; a file not begun by then opens the
  next page. A file over Calibre's default upload limit (500 MB, `max_request_body_size`) is refused
  without being read, with the code Calibre's 413 already has, `upload_too_large`
  ([ADR-0025](0025-content-server-writes-own-port-sent-once.md)).
- **One human decision per folder:** a folder with more than 20 files first returns a **Preview**
  (counts and size per format, skipped counts, sub-folders, the first ten paths) and uploads nothing;
  how many of its files the Library already holds is not shown, since finding out reads every file.
  One **Confirmation**, bound to the Library, the folder and the Preview's count and size, starts the
  run, asked by elicitation or, for a client without it, by the in-band `preview`/`confirm`
  ([ADR-0003](0003-confirm-destructive-writes-with-the-human.md),
  [ADR-0034](0034-elicitation-is-a-hand-built-result-read-through-mcp-context.md)). Every Cursor after
  it carries the Confirmation, so the human is not asked per page. Smaller folders, and `paths`, ask nothing.
- **Per file:** the outcomes `added`, `duplicate`, `refused` and `unconfirmed` of #33, plus `same_file`
  (the same bytes, SHA-256, as an earlier file of this folder). An `unconfirmed` file is never called
  failed ([ADR-0027](0027-an-unconfirmed-write-is-checked-by-one-read.md)): the last page lists them
  apart and points to `calibre_find_books`. A file with no text layer is added as it is and flagged
  `no_text`, with a count; the server sets no tag for it, and the agent may propose one to the human.
  `tags_from_folders` (opt-in) turns parent folders into tags; it may leave the first ticket if the
  catalog has no room. Metadata that is not in the file is found afterwards by the Curation tools
  ([ADR-0041](0041-curation-tools-propose-and-metadata-lookup-goes-through-calibre.md)), as a pass
  over the new Books, never per file during the upload.
- **No journey tool.** The last page ends with a line that names the next call
  (`calibre_check_metadata` over the new Books only, as Search hints do,
  [ADR-0042](0042-search-expressions-go-to-calibre-as-written-with-search-hints.md)). Whether the
  query `id:>=<first added id>` works in Calibre is **unverified**: the first ticket checks it live.
  A skill that tells the agent the order of the steps waits for #11 (Skills over MCP).

## Considered options

- **A. A folder listing tool, adding stays `paths` in batches.** Smallest change. Rejected: the paths
  would pass through the model twice (about 50k tokens for 900 files, an estimate), and the loop and
  its progress stay in the agent's context, which compaction loses.
- **C. An import run with a server-issued handle the agent polls.** Rejected: it needs a run record on
  the server, and resume does not, since the check for a Duplicate makes a re-run safe and the Cursor
  already carries the position and the totals.
- **A sibling tool.** Rejected with B's folder mode in `calibre_add_books`: a second tool would repeat
  the add pipeline's description, schema and outcomes, and a new tool costs about 4,100 characters of
  the `tools/list` catalog (an estimate from #490) where new fields cost a few hundred.

## Consequences

`calibre_add_books` stays in the `write` Toolset and is absent with the Write gate off
([ADR-0009](0009-write-tools-absent-when-the-gate-is-off.md)); there is no read-only folder survey.
Its input schema and description grow; if the catalog passes its limit, Artem raises the limit and no
description is trimmed. The Confirmation travels inside a Cursor, so a Cursor that does not verify is
refused like any other ([GLOSSARY.md](../../GLOSSARY.md), *Cursor*).
