# Duplicates

1. `calibre_find_duplicates` groups the copies, with a verdict and the Book to keep for each group.
2. Report the groups: which Books, what they share, where they differ and which one to keep. An
   `edition?` or `different` verdict, or differing languages, may mean two works worth keeping:
   ask the user.
3. When the user wants a group merged, call `calibre_merge_books` with its `target_id` and
   `source_ids`; it asks for their yes before it changes anything. When that tool is not listed, the
   workflow ends at the report: the user can merge a group in Calibre with "Merge book records",
   deleting the other records, the Book to keep selected first.

If the user wants a copy gone rather than merged, use `calibre_remove_books` and only after they
confirm. Removal carries nothing over to the kept Book, so first name any Format or Field that only
the removed copy has.
