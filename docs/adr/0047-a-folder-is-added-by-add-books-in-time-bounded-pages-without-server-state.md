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
what is about to happen.

## Decision

- **A second mode of `calibre_add_books`, not a new tool and not a run record.** `folder` replaces
  `paths` (mutually exclusive), and `cursor` continues a folder. The server walks the folder itself and
  keeps **no state about a run**: a **Cursor** bound to the Library, the folder and the position in the
  path-sorted list carries what a later call needs, including the running totals and the
  Confirmation. A lost Cursor costs only time: the same `folder` again returns the files already added
  as `duplicate`, because the add-time Duplicate check is the record.
- **Which files:** recursive; `pdf`, `epub`, `mobi`, `azw`, `azw3`, `fb2`, `djvu`; hidden files and
  folders, `.part`/`.crdownload` and empty files are skipped, and so is a link leading out of its root.
  The result counts what it skipped by reason and never names a skipped file.
- **Only Add roots:** `folder` is an **Add root** or inside one, judged by its real path; anything else
  is refused with `path_not_allowed` and the roots, so the tool is no directory-listing oracle for `~/`.
  Paths in results are relative to `folder`.
- **A page is bounded by time, not by count:** files are taken in turn until 40 s have passed (under
  the client's 60 s tool timeout), always at least one, at most 50. A file over Calibre's 500 MB upload
  limit is `refused` as `too_large` before it is read.
- **One human decision per folder:** a folder with more than 20 files first returns a **Preview**
  (counts and size per format, skipped counts, sub-folders, the first ten paths) and uploads nothing;
  one **Confirmation** bound to the Library, the folder and the Preview's count and size starts the
  run, and every Cursor after it carries that Confirmation. Smaller folders, and `paths`, ask nothing.
- **Per file:** the outcomes of ADR-0025/0027 plus `same_file` (the same bytes, SHA-256, as an earlier
  file of this folder). A file with no text layer is added as it is and flagged `no_text`.
  `tags_from_folders` (opt-in) turns parent folders into tags. Metadata that is not in the file is
  found afterwards by the Curation tools ([ADR-0041](0041-curation-tools-propose-and-metadata-lookup-goes-through-calibre.md)),
  never per file during the upload.
- **No journey tool.** The last page ends with a line that names the next call
  (`calibre_check_metadata` over the new Books), as Search hints do ([ADR-0042](0042-search-expressions-go-to-calibre-as-written-with-search-hints.md)).

## Considered options

- **A. A folder listing tool, adding stays `paths` in batches.** Smallest change. Rejected: the paths
  would pass through the model twice (about 50k tokens for 900 files, an estimate), and the loop and
  its progress stay in the agent's context, which compaction loses.
- **C. An import run with a server-issued handle the agent polls.** Rejected: it is session state the
  project avoids (`AGENTS.md`, *No sessions*), and resume does not need it, since the Duplicate check
  makes a re-run safe.
- **A sibling tool `calibre_import_folder`.** Rejected: it would repeat the add pipeline's description,
  schema and outcomes, and a new tool costs about 4,100 characters of the `tools/list` catalog (an
  estimate from #490) where new fields cost a few hundred.

## Consequences

`calibre_add_books` stays in the `write` Toolset and is absent with the Write gate off
([ADR-0009](0009-write-tools-absent-when-the-gate-is-off.md)); there is no read-only folder survey.
Its input schema and description grow; if the catalog passes its limit, the limit is raised and no
description is trimmed. A Confirmation that travels inside a Cursor is a new carrier for the signed
token of [ADR-0003](0003-confirm-destructive-writes-with-the-human.md) and
[ADR-0034](0034-elicitation-is-a-hand-built-result-read-through-mcp-context.md): the ticket that adds
it proves a Cursor edited by the model cannot widen what the Confirmation covered.
