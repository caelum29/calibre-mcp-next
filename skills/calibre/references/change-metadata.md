# Change metadata

First get the `book_id` with `calibre_find_books`, and read the current values with
`calibre_get_book` when the new value builds on the old one.

## One Book: `calibre_update_book`

It writes at once, with no Preview, so say what you are about to set and get the user's go-ahead
unless they already named the value. A list you pass, such as tags, replaces the whole list.

## Many Books: `calibre_update_books`

Make one call with the user's condition or the Books they picked. It returns a Preview before
anything changes: confirm it as [SKILL.md](../SKILL.md) says.

## Read the result before reporting it

- **applied**: written.
- **No Field changed**, **unchanged** or **nothing_to_change**: the Book already held the value.
  Report it as already so, not as a failure.
- **Confirmed by re-read**, or a read afterwards showed the change: Calibre's answer was lost, but
  the change is written. Do not send it again.
- **Partial**: a failed write stops the rest. Tell the user which Books were written, which were
  not and why. To finish, call again as the result says, passing its `retry_ids` as `book_ids` or
  repeating the query; it gives a new Preview.
- **unconfirmed**, or an error that says the write may have happened: check the Book with
  `calibre_get_book` before any retry.
