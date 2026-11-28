---
status: accepted
date: 2026-11-25
---

# Write through Content Server HTTP routes, never spawn `calibredb`

Amended by [ADR-0024](0024-content-server-endpoints-map-to-task-tools.md): a `/cdb/cmd` command is
checked per call against the Calibre version (`calibre_too_old`), not by a startup probe.

The old server spawned `calibredb --with-library http://…/#<libId>` for every write. In that mode
`calibredb` changes nothing itself: it is an HTTP client that POSTs to the Content Server's
`/cdb/cmd/{which}/{version}` route, and the server runs the same command against the library it already
holds open beside the GUI. This server sends those requests from Node directly, so no `calibredb`
process, no matching local Calibre version, no argv quoting and no stdout parsing.

- Metadata, identifiers, tags, custom columns, cover, added or removed formats: `/cdb/set-fields`, which
  replies with the Book as stored after the write.
- Add a book: `/cdb/add-book` (duplicates come back as data). Remove books: `/cdb/delete-books`
  (to Calibre's trash).
- Saved searches, notes, virtual libraries (no typed route): `/cdb/cmd/{which}/0`, behind a startup probe
  per command, so a contract change in Calibre becomes a clear error code instead of a crash.
- The Calibre version comes from the Content Server's `Server: calibre <version>` response header, not
  from `calibredb --version`.

The GUI-concurrency safety is unchanged: the Content Server gave it before and still does. The server
still needs a running Content Server for everything, as the old one did.

## Considered options

- **Keep spawning `calibredb`:** works and is proven, but adds a Python cold start per write, a local
  Calibre install whose version must match the server, and text parsing of results.
- **Only `/cdb/cmd`:** full coverage, but every argument shape is an internal contract of a Calibre
  module. Used only where no typed route exists.

## Consequences

The typed routes are what Calibre's own web editor calls, so they are kept working, but they are not
documented or versioned. Before the Write slice, one live probe on the dev machine settles: the auth
mode when users are enabled, the upload size limit of `/cdb/add-book`, and whether a `set-fields` write
to a Book open in the GUI's edit dialog is overwritten when that dialog saves. Research and route list:
[`docs/research/write-path.md`](../research/write-path.md).
