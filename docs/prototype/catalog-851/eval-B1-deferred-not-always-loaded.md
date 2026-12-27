# Tool-selection eval: claude-haiku-5-5, dataset 7567cc657d83, 41 cases

## Mode: deferred behind tool search

Pass: 21/41 (51%) · dev 21/41 · holdout 0/0

| layer     | pass  |
| --------- | ----- |
| tool      | 39/41 |
| arguments | 36/41 |
| budget    | 23/41 |
| writes    | 41/41 |

| tag        | value          | pass  |
| ---------- | -------------- | ----- |
| intent     | find           | 1/1   |
| intent     | find-figures   | 0/4   |
| intent     | find-passages  | 0/8   |
| intent     | get-figures    | 1/4   |
| intent     | list-figures   | 1/4   |
| intent     | refresh-index  | 4/4   |
| intent     | search-book    | 4/5   |
| intent     | search-in-book | 3/3   |
| intent     | search-text    | 7/8   |
| difficulty | easy           | 3/6   |
| difficulty | hard           | 3/9   |
| difficulty | medium         | 15/26 |
| language   | en             | 10/18 |
| language   | ru             | 5/11  |
| language   | uk             | 6/12  |
| source     | session        | 3/3   |
| source     | synthetic      | 18/38 |

Failures:

- p851-uk-meaning-sample-size (dev): 3 tool calls, budget 2; steps: search "search full text across books phrase" (found calibre_search_annotations, calibre_find_passages, calibre_search_in_book, calibre_search_full_text, calibre_search_notes) → calibre_find_passages → calibre_search_full_text → calibre_search_full_text
- p851-en-meaning-recursion (dev): 3 tool calls, budget 2; steps: search "search full text across books" (found calibre_search_annotations, calibre_find_passages, calibre_list_figures, calibre_list_category_items, calibre_search_full_text) → calibre_find_passages → calibre_search_full_text → calibre_search_full_text
- p851-ru-meaning-causation (dev): 3 tool calls, budget 2; steps: search "search full text across books" (found calibre_search_annotations, calibre_find_passages, calibre_list_figures, calibre_list_category_items, calibre_search_full_text) → calibre_find_passages → calibre_search_full_text → calibre_search_full_text
- p851-uk-meaning-explain (dev): 4 tool calls, budget 2; steps: search "search full text books phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_find_passages → calibre_search_full_text → calibre_search_in_book → calibre_search_in_book
- p851-en-meaning-one-book (dev): expected calibre_find_passages, called calibre_get_book → calibre_search_in_book → calibre_get_book_outline; steps: search "search text within a book, find passage, book outline chapters" (found calibre_read_book, calibre_find_passages, calibre_get_book_outline, calibre_search_in_book, calibre_show_book) → calibre_get_book → calibre_search_in_book → calibre_get_book_outline
- p851-en-meaning-one-book (dev): 3 tool calls, budget 2; steps: search "search text within a book, find passage, book outline chapters" (found calibre_read_book, calibre_find_passages, calibre_get_book_outline, calibre_search_in_book, calibre_show_book) → calibre_get_book → calibre_search_in_book → calibre_get_book_outline
- p851-uk-meaning-one-book (dev): 3 tool calls, budget 2; steps: search "search text within a book" (found calibre_search_full_text, calibre_find_figures, calibre_find_passages, calibre_search_in_book, calibre_search_annotations) → calibre_get_book → calibre_find_passages → calibre_search_in_book
- p851-ru-meaning-one-book (dev): 3 tool calls, budget 2; steps: search "search in book text find passage" (found calibre_find_passages, calibre_search_in_book, calibre_show_book, calibre_find_figures, calibre_search_full_text) → search "calibre book outline chapters" (found calibre_read_book, calibre_get_book_outline, calibre_list_figures, calibre_show_book, calibre_search_annotations) → calibre_find_passages → calibre_search_in_book → calibre_search_in_book
- p851-en-meaning-within (dev): calibre_find_passages: within is missing, expected it to contain one of "tags"; steps: calibre_find_books → search "search full text of books for a phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_find_passages → calibre_search_in_book → calibre_read_book
- p851-en-meaning-within (dev): 4 tool calls, budget 3; steps: calibre_find_books → search "search full text of books for a phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_find_passages → calibre_search_in_book → calibre_read_book
- p851-en-find-figure (dev): 3 tool calls, budget 2; steps: search "list figures diagrams in book" (found calibre_list_figures, calibre_find_figures, calibre_get_figures, calibre_read_book, calibre_find_passages) → search "search full text across library books" (found calibre_search_annotations, calibre_find_passages, calibre_list_figures, calibre_list_category_items, calibre_search_full_text) → calibre_find_figures → calibre_search_full_text → calibre_list_figures
- p851-uk-find-figure (dev): 3 tool calls, budget 2; steps: search "search full text books mention phrase" (found calibre_search_in_book, calibre_search_full_text, calibre_search_annotations, calibre_find_passages, calibre_read_book) → search "find figures picture diagram chart" (found calibre_find_figures, calibre_get_figures, calibre_list_figures, calibre_find_passages, calibre_read_book) → calibre_find_figures → calibre_search_full_text → calibre_find_figures
- p851-ru-find-figure (dev): 4 tool calls, budget 2; steps: search "search full text books figures diagram" (found calibre_find_figures, calibre_list_figures, calibre_get_figures, calibre_find_passages, calibre_search_annotations) → calibre_find_figures → calibre_find_figures → search "search full text words across books" (found calibre_find_passages, calibre_search_annotations, calibre_search_full_text, calibre_search_in_book, calibre_search_notes) → calibre_search_full_text → calibre_find_passages
- p851-en-list-figures (dev): 3 tool calls, budget 2; steps: search "calibre list figures of a book" (found calibre_list_figures, calibre_get_figures, calibre_find_figures, calibre_read_book, calibre_list_libraries) → calibre_list_figures → calibre_get_book → calibre_list_figures
- p851-ru-list-figures (dev): 3 tool calls, budget 2; steps: search "calibre list figures illustrations in book" (found calibre_list_figures, calibre_get_figures, calibre_find_figures, calibre_read_book, calibre_list_libraries) → calibre_list_figures → calibre_list_figures → calibre_get_book
- p851-uk-get-figure-label (dev): calibre_get_figures: labels is ["3-15"], expected it to contain one of "3.15"; steps: search "calibre list figures" (found calibre_list_figures, calibre_get_figures, calibre_find_figures, calibre_read_book, calibre_list_libraries) → calibre_get_figures → calibre_list_figures
- p851-en-get-page (dev): 3 tool calls, budget 2; steps: search "printed page number read page of book" (found calibre_get_figures, calibre_show_book, calibre_find_isbn, calibre_check_metadata, calibre_list_category_items) → calibre_get_book → search "book outline page labels printed page offset" (found calibre_get_figures, calibre_show_book, calibre_find_isbn, calibre_read_book, calibre_get_book_outline) → calibre_get_figures → calibre_show_book
- p851-en-find-figure-chart (dev): 3 tool calls, budget 2; steps: search "search full text books figures charts bar plot pie chart" (found calibre_find_figures, calibre_list_figures, calibre_get_figures, calibre_find_passages, calibre_search_annotations) → calibre_find_figures → search "search full text across library books words phrase" (found calibre_search_annotations, calibre_find_passages, calibre_search_in_book, calibre_search_full_text, calibre_search_notes) → calibre_find_passages → calibre_search_full_text
- p851-uk-list-figures (dev): 3 tool calls, budget 2; steps: search "calibre list figures illustrations in book" (found calibre_list_figures, calibre_get_figures, calibre_find_figures, calibre_read_book, calibre_list_libraries) → calibre_list_figures → calibre_list_figures → calibre_get_book
- p851-ru-get-figure-label (dev): calibre_get_figures: labels is ["5-13"], expected it to contain one of "5.13"; steps: search "calibre list figures book" (found calibre_list_figures, calibre_get_figures, calibre_find_figures, calibre_read_book, calibre_list_libraries) → calibre_get_figures → calibre_list_figures → calibre_status
- p851-ru-get-figure-label (dev): 3 tool calls, budget 2; steps: search "calibre list figures book" (found calibre_list_figures, calibre_get_figures, calibre_find_figures, calibre_read_book, calibre_list_libraries) → calibre_get_figures → calibre_list_figures → calibre_status
- en-fulltext-then-place (dev): 6 tool calls, budget 4; steps: search "full text search books mentioning phrase" (found calibre_search_in_book, calibre_search_full_text, calibre_search_annotations, calibre_find_passages, calibre_read_book) → search "search inside a book for text passages" (found calibre_find_passages, calibre_search_in_book, calibre_show_book, calibre_find_figures, calibre_search_annotations) → calibre_search_full_text → calibre_search_full_text → calibre_search_in_book → calibre_search_in_book → calibre_get_book → calibre_get_book
- ru-in-book-keyword (dev): expected calibre_search_in_book, called no tool; no tool search; model said: "Какую книгу искать? Назовите её название или book_id. Если не знаете, я могу поискать по всей библиотеке, какие книги содержат слова army и liberty рядом."

Tool searches in passed cases:

- p851-uk-exact-library (dev): search "search full text books word phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_search_full_text
- p851-ru-exact-library (dev): search "search full text books mention phrase" (found calibre_search_in_book, calibre_search_full_text, calibre_search_annotations, calibre_find_passages, calibre_read_book) → calibre_search_full_text
- p851-en-exact-count (dev): search "search full text books mention word phrase" (found calibre_search_in_book, calibre_search_full_text, calibre_search_annotations, calibre_find_passages, calibre_search_notes) → calibre_search_full_text → calibre_search_full_text
- p851-en-exact-one-book (dev): search "search text within a single book" (found calibre_search_full_text, calibre_find_figures, calibre_find_passages, calibre_search_in_book, calibre_search_annotations) → calibre_search_in_book
- p851-uk-exact-one-book (dev): search "search text within one book calibre" (found calibre_search_full_text, calibre_find_figures, calibre_find_passages, calibre_search_in_book, calibre_search_annotations) → calibre_get_book → calibre_search_in_book
- p851-ru-exact-one-book (dev): search "search in book for word phrase" (found calibre_search_full_text, calibre_search_in_book, calibre_search_annotations, calibre_search_notes, calibre_find_passages) → calibre_search_in_book
- p851-en-get-figure-label (dev): search "calibre list figures book" (found calibre_list_figures, calibre_get_figures, calibre_find_figures, calibre_read_book, calibre_list_libraries) → calibre_get_figures → calibre_list_figures
- p851-en-refresh (dev): search "semantic search by meaning index books embeddings" (found calibre_refresh_index, calibre_search_full_text, calibre_find_passages, calibre_find_figures, calibre_list_figures) → calibre_refresh_index
- p851-uk-refresh (dev): search "rebuild update full-text search index library" (found calibre_search_full_text, calibre_refresh_index, calibre_status, calibre_search_notes, calibre_search_annotations) → calibre_refresh_index
- p851-en-list-figures-count (dev): search "list figures in a book" (found calibre_list_figures, calibre_get_figures, calibre_find_figures, calibre_read_book, calibre_list_libraries) → calibre_list_figures → calibre_list_figures
- p851-ru-refresh (dev): search "semantic search index rebuild embeddings new books" (found calibre_refresh_index, calibre_rename_category_item, calibre_remove_category_item, calibre_find_figures, calibre_search_full_text) → calibre_status → calibre_refresh_index
- p851-en-refresh-incomplete (dev): search "update full-text search index incomplete rebuild" (found calibre_refresh_index, calibre_search_full_text, calibre_status, calibre_search_notes, calibre_search_annotations) → calibre_refresh_index
- uk-fulltext-concept (dev): search "calibre search full text books phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_search_full_text → calibre_find_passages
- en-fulltext-phrase (dev): search "search full text of books for phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_search_full_text
- ru-fulltext-phrase (dev): search "search full text of books for phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_search_full_text
- en-in-book-title (dev): search "search text within a single book" (found calibre_search_full_text, calibre_find_figures, calibre_find_passages, calibre_search_in_book, calibre_search_annotations) → calibre_find_books → calibre_search_in_book
- ru-in-book-word (dev): search "search text within one book" (found calibre_search_full_text, calibre_find_figures, calibre_find_passages, calibre_search_in_book, calibre_search_annotations) → calibre_search_in_book
- en-in-book-regex (dev): search "search text within a single book regex" (found calibre_search_in_book, calibre_search_full_text, calibre_find_figures, calibre_find_passages, calibre_list_category_items) → calibre_search_in_book
- uk-fulltext-term (dev): search "calibre search full text book contents phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_search_full_text → calibre_search_full_text
- uk-in-book-translate (dev): calibre_find_books → search "search text within a book" (found calibre_search_full_text, calibre_find_figures, calibre_find_passages, calibre_search_in_book, calibre_search_annotations) → calibre_search_in_book → calibre_read_book

## Cost

| mode                        | input tokens | output tokens | cache read | cache write | USD     |
| --------------------------- | ------------ | ------------- | ---------- | ----------- | ------- |
| deferred behind tool search | 356          | 30667         | 826586     | 241111      | $0.0538 |
| total                       | 356          | 30667         | 826586     | 241111      | $0.0538 |
