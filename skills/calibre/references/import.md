# Import

1. Call `calibre_add_books` with the file paths, or with a folder, as the user's computer shows
   them.
2. A large folder first returns a Preview: confirm it as [SKILL.md](../SKILL.md) says.
3. A result with `next_cursor` is not done: call again with it until there is none.
4. Report each outcome:
   - **added**: name the Book, and say when it is `no_text` (a scan that search cannot read).
   - **duplicate**: nothing was uploaded because the Library already holds that Book. Name the
     matched Book if the result gives one, and ask whether to add the file anyway (`allow_duplicate`).
   - **same_file**: an earlier file of the folder has the same bytes.
   - **refused**: give the reason and what it says to do.
   - **unconfirmed**: look for the Book with `calibre_find_books` before sending that file again.
