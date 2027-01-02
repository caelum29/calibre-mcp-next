# Find a topic

Three tools find Books and what they say, each looking at something different. Pick by what the user
is asking for.

- **Which Books there are**, by title, author, tag, series or another Field: `calibre_find_books`.
  It searches metadata, not a Book's text.
- **Which Books mention something**: `calibre_search_full_text`. It searches the words inside the
  Books, best match first, with short snippets.
- **Where one Book says something**: `calibre_search_in_book`. It gives each Passage's character
  offset and a short excerpt.

They chain:

- A question about a Book the user names: get its `book_id` from `calibre_find_books`, search it
  with `calibre_search_in_book`, then read on from an offset with `calibre_read_book`.
- A topic with no Book named: find the Books with `calibre_search_full_text`, then search the best
  ones with `calibre_search_in_book`.
- A chapter or part of a Book: `calibre_get_book_outline` gives its offset for `calibre_read_book`.
- One section and no more: call `calibre_read_book` with the section's start as `offset` and its end
  as `until`, without `max_chars`. Then pass each Cursor alone until none comes back. The outline
  gives a section's start and end, and so do a Passage and a window.
- Reading further: pass the Cursor of the last window back to `calibre_read_book`.

Answer from the text you read, and say which Book it came from, and which
chapter when you know it: a Passage of `calibre_search_in_book` and a window of `calibre_read_book`
name their section and, in a PDF, their page; when they name none, the outline may. A snippet or an
excerpt is a lead: read around it before quoting it as the Book's view.
