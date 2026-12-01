# Creating and removing custom columns

The server does not let the agent create or remove a Library's custom columns (Calibre's
`add_custom_column` and `remove_custom_column`). It writes values into custom columns that already
exist.

## Why this is out of scope

Calibre does not offer these commands over the Content Server. In Calibre 9.19 the server-side
`implementation()` in `src/calibre/db/cli/cmd_add_custom_column.py` and
`cmd_remove_custom_column.py` raises `NotImplementedError` (source read on 2026-11-29, #211), so
`/cdb/cmd/add_custom_column` cannot work whatever the server sends.

The only other route is a local `calibredb` on the Library folder with the Calibre GUI closed. Every
write of this server goes through the running Content Server instead
([ADR-0002](../docs/adr/0002-writes-over-content-server-http.md)), because the GUI holds the Library
open while the human uses it.

Even with a route, it would stay out: [ADR-0024](../docs/adr/0024-content-server-endpoints-map-to-task-tools.md)
and [docs/content-server-coverage.md](../docs/content-server-coverage.md) mark both commands as
**never**. They change the Library's schema, removing a column loses all its values with no trash, they
are rare, and Calibre's GUI (Preferences > Add your own columns) does them better.

What stays supported: `calibre_update_book` and `calibre_update_books` set values of existing custom
columns through `/cdb/set-fields`, and a column the human creates in the GUI shows up on the next read.

## Reopen if

- A Calibre release implements `add_custom_column` or `remove_custom_column` on the Content Server.

## Prior requests

- #211: "Let the agent add and remove custom columns"
