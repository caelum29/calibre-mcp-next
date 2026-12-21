# Tidy a category

1. `calibre_list_category_items` shows the items and their Book counts. Filter by name to catch
   spellings of one thing (`sci.?fi|science fiction`).
2. Agree with the user which items change, and into what.
3. `calibre_rename_category_item` renames an item on every Book that has it, or merges it into
   another. A case-only rename (`python` to `Python`) also renames it on every Book.
   `calibre_remove_category_item` takes it off every Book; the Books stay, but Calibre's trash cannot
   bring the item back. Authors can be renamed, not removed.
4. Each shows a Preview: confirm it as [SKILL.md](../SKILL.md) says.

For a change to chosen Books only, use [Change metadata](change-metadata.md) instead.
