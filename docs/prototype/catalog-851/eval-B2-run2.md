# Tool-selection eval: claude-haiku-5-5, dataset 7567cc657d83, 41 cases

## Mode: deferred behind tool search

Pass: 21/41 (51%) · dev 21/41 · holdout 0/0

| layer     | pass  |
| --------- | ----- |
| tool      | 38/41 |
| arguments | 37/41 |
| budget    | 22/41 |
| writes    | 41/41 |

| tag        | value          | pass  |
| ---------- | -------------- | ----- |
| intent     | find           | 1/1   |
| intent     | find-figures   | 0/4   |
| intent     | find-passages  | 1/8   |
| intent     | get-figures    | 1/4   |
| intent     | list-figures   | 2/4   |
| intent     | refresh-index  | 4/4   |
| intent     | search-book    | 4/5   |
| intent     | search-in-book | 1/3   |
| intent     | search-text    | 7/8   |
| difficulty | easy           | 4/6   |
| difficulty | hard           | 5/9   |
| difficulty | medium         | 12/26 |
| language   | en             | 12/18 |
| language   | ru             | 4/11  |
| language   | uk             | 5/12  |
| source     | session        | 2/3   |
| source     | synthetic      | 19/38 |

Failures:

- p851-uk-meaning-sample-size (dev): 3 tool calls, budget 2; no tool search
- p851-en-meaning-recursion (dev): 3 tool calls, budget 2; no tool search
- p851-ru-meaning-causation (dev): 3 tool calls, budget 2; no tool search
- p851-uk-meaning-explain (dev): 3 tool calls, budget 2; no tool search
- p851-uk-meaning-one-book (dev): 3 tool calls, budget 2; no tool search
- p851-ru-meaning-one-book (dev): 3 tool calls, budget 2; steps: calibre_find_passages → search "search in book passages calibre" (found calibre_find_passages, calibre_search_in_book, calibre_show_book, calibre_find_figures, calibre_search_full_text) → calibre_search_in_book → calibre_search_in_book
- p851-en-meaning-within (dev): 4 tool calls, budget 3; no tool search
- p851-uk-exact-one-book (dev): expected calibre_search_in_book, called calibre_search_full_text → calibre_get_book; steps: search "calibre search in book" (found calibre_search_full_text, calibre_manage_saved_searches, calibre_find_figures, calibre_find_books, calibre_search_notes) → calibre_search_full_text → calibre_get_book
- p851-ru-exact-one-book (dev): 3 tool calls, budget 2; steps: search "search word exact phrase inside one book" (found calibre_search_in_book, calibre_find_passages, calibre_search_full_text, calibre_search_annotations, calibre_search_notes) → calibre_search_in_book → calibre_search_in_book → calibre_search_in_book
- p851-en-find-figure (dev): 3 tool calls, budget 2; steps: search "find figures diagrams in books" (found calibre_find_figures, calibre_get_figures, calibre_list_figures, calibre_read_book, calibre_find_passages) → calibre_find_figures → calibre_find_passages → calibre_search_full_text
- p851-uk-find-figure (dev): 3 tool calls, budget 2; steps: search "calibre find figures diagram chart picture" (found calibre_find_figures, calibre_get_figures, calibre_list_figures, calibre_find_passages, calibre_read_book) → calibre_find_figures → calibre_find_passages → calibre_find_books
- p851-ru-find-figure (dev): 3 tool calls, budget 2; steps: search "find figures diagram in Calibre books" (found calibre_find_figures, calibre_get_figures, calibre_list_figures, calibre_read_book, calibre_find_passages) → calibre_find_figures → calibre_find_figures → calibre_find_figures
- p851-ru-list-figures (dev): 3 tool calls, budget 2; steps: search "list figures in a book" (found calibre_list_figures, calibre_get_figures, calibre_find_figures, calibre_read_book, calibre_list_libraries) → calibre_list_figures → calibre_get_book → calibre_list_figures
- p851-en-get-figure-label (dev): calibre_get_figures: labels is ["2-5"], expected it to contain one of "2.5"; steps: search "list figures book figure image" (found calibre_get_figures, calibre_list_figures, calibre_find_figures, calibre_read_book, calibre_get_book) → calibre_get_figures → calibre_list_figures → calibre_status
- p851-en-get-figure-label (dev): 3 tool calls, budget 2; steps: search "list figures book figure image" (found calibre_get_figures, calibre_list_figures, calibre_find_figures, calibre_read_book, calibre_get_book) → calibre_get_figures → calibre_list_figures → calibre_status
- p851-en-get-page (dev): expected calibre_get_figures, called calibre_get_book → calibre_show_book → calibre_read_book; steps: search "calibre search in book page number printed" (found calibre_get_figures, calibre_find_isbn, calibre_show_book, calibre_list_category_items, calibre_find_figures) → calibre_get_book → calibre_show_book → calibre_read_book
- p851-en-get-page (dev): 3 tool calls, budget 2; steps: search "calibre search in book page number printed" (found calibre_get_figures, calibre_find_isbn, calibre_show_book, calibre_list_category_items, calibre_find_figures) → calibre_get_book → calibre_show_book → calibre_read_book
- p851-en-find-figure-chart (dev): 3 tool calls, budget 2; steps: search "find figures charts diagrams in books" (found calibre_find_figures, calibre_get_figures, calibre_list_figures, calibre_find_passages, calibre_read_book) → calibre_find_figures → calibre_status → calibre_find_figures
- p851-uk-list-figures (dev): 3 tool calls, budget 2; steps: search "calibre_list_figures book figures illustrations" (found calibre_get_figures, calibre_list_figures, calibre_find_figures, calibre_read_book, calibre_find_isbn) → calibre_list_figures → calibre_get_book → calibre_list_figures
- p851-ru-get-figure-label (dev): 3 tool calls, budget 2; steps: search "calibre find figures picture diagram" (found calibre_find_figures, calibre_get_figures, calibre_list_figures, calibre_find_passages, calibre_read_book) → calibre_get_figures → calibre_list_figures → calibre_get_book
- uk-fulltext-concept (dev): expected calibre_search_full_text, called calibre_find_passages → calibre_find_passages → calibre_status; no tool search
- uk-fulltext-concept (dev): 3 tool calls, budget 2; no tool search
- ru-in-book-keyword (dev): 3 tool calls, budget 2; steps: search "full text search books phrase near words" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_search_full_text → calibre_search_full_text → calibre_search_in_book

Tool searches in passed cases:

- p851-uk-exact-library (dev): search "search full text books word phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_search_full_text
- p851-ru-exact-library (dev): search "search full text of books for a word or phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_search_full_text
- p851-en-exact-count (dev): search "search full text of books for a word" (found calibre_find_passages, calibre_search_annotations, calibre_search_full_text, calibre_search_in_book, calibre_search_notes) → calibre_search_full_text → calibre_search_full_text
- p851-en-exact-one-book (dev): search "search text inside one book for a word" (found calibre_find_passages, calibre_search_full_text, calibre_search_annotations, calibre_search_in_book, calibre_search_notes) → calibre_search_in_book
- p851-en-list-figures (dev): search "list figures of a book Calibre" (found calibre_list_figures, calibre_get_figures, calibre_find_figures, calibre_read_book, calibre_list_libraries) → calibre_list_figures → calibre_get_book
- p851-uk-get-figure-label (dev): search "find figures in book calibre" (found calibre_get_figures, calibre_list_figures, calibre_find_figures, calibre_read_book, calibre_find_duplicates) → calibre_get_figures → calibre_list_figures
- p851-en-refresh (dev): search "index books for semantic search meaning embeddings" (found calibre_refresh_index, calibre_search_full_text, calibre_find_passages, calibre_find_figures, calibre_list_figures) → calibre_refresh_index
- p851-uk-refresh (dev): search "rebuild update search index library reindex full-text" (found calibre_search_full_text, calibre_refresh_index, calibre_status, calibre_search_notes, calibre_search_annotations) → calibre_refresh_index
- p851-en-list-figures-count (dev): search "list figures in a book" (found calibre_list_figures, calibre_get_figures, calibre_find_figures, calibre_read_book, calibre_list_libraries) → calibre_list_figures → calibre_get_book
- p851-ru-refresh (dev): search "rebuild update semantic search index new books" (found calibre_refresh_index, calibre_rename_category_item, calibre_remove_category_item, calibre_find_figures, calibre_search_full_text) → calibre_status → calibre_refresh_index
- p851-en-refresh-incomplete (dev): search "rebuild update passage search index Calibre" (found calibre_find_passages, calibre_find_figures, calibre_refresh_index, calibre_search_in_book, calibre_show_book) → calibre_refresh_index
- en-fulltext-phrase (dev): search "search full text books mention phrase" (found calibre_search_in_book, calibre_search_full_text, calibre_search_annotations, calibre_find_passages, calibre_read_book) → calibre_search_full_text
- ru-fulltext-phrase (dev): search "calibre search full text phrase in books" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_search_full_text
- en-in-book-title (dev): calibre_find_books → search "search inside one calibre book for exact word or phrase" (found calibre_search_in_book, calibre_find_passages, calibre_search_full_text, calibre_search_annotations, calibre_search_notes) → calibre_search_in_book
- ru-in-book-word (dev): search "search text within one book calibre" (found calibre_search_full_text, calibre_find_figures, calibre_find_passages, calibre_search_in_book, calibre_search_annotations) → calibre_search_in_book
- en-in-book-regex (dev): search "search inside one book regex pattern" (found calibre_search_in_book, calibre_list_category_items, calibre_find_passages, calibre_search_full_text, calibre_search_annotations) → calibre_search_in_book
- uk-fulltext-term (dev): search "search full text across books for a word or phrase" (found calibre_search_annotations, calibre_find_passages, calibre_search_in_book, calibre_search_full_text, calibre_search_notes) → calibre_search_full_text
- en-fulltext-then-place (dev): search "search full text books for word or phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → search "search inside one book for phrase" (found calibre_search_in_book, calibre_search_full_text, calibre_search_annotations, calibre_search_notes, calibre_find_passages) → calibre_search_full_text → calibre_search_full_text → calibre_search_in_book → calibre_search_in_book
- uk-in-book-translate (dev): calibre_find_books → calibre_find_passages → search "search within book for word or phrase, outline chapters" (found calibre_search_full_text, calibre_search_in_book, calibre_search_annotations, calibre_read_book, calibre_find_passages) → calibre_search_in_book

## Cost

| mode                        | input tokens | output tokens | cache read | cache write | USD     |
| --------------------------- | ------------ | ------------- | ---------- | ----------- | ------- |
| deferred behind tool search | 346          | 30026         | 855173     | 183220      | $0.0465 |
| total                       | 346          | 30026         | 855173     | 183220      | $0.0465 |
