# Fix a record

For a Book titled like a raw file name (`795731065`), or with a bad or missing ISBN.

1. `calibre_check_metadata` lists the problems, each with its fix where one is known.
2. For an ISBN, `calibre_find_isbn` reads the Book's own pages. One ISBN comes as a ready change;
   with several, pick by the snippet around each or ask the user. A scanned PDF gives none.
3. For a title or authors, read the first pages with `calibre_read_book`: the title page usually
   names both.
4. For what the Book does not say, or a title page that cannot be read, `calibre_lookup_metadata` asks
   the online sources set up in Calibre and proposes only missing or raw Fields. Read its warnings: a
   title mismatch usually means another book.
5. Propose the change to the user, old value and new value, and say where the new one came from.
6. After their yes, apply it with `calibre_update_book` and report it as
   [Change metadata](change-metadata.md) says.

Do not fill a value you did not find in the Book, in the lookup or get from the user. With writes off, stop after
the proposal.
