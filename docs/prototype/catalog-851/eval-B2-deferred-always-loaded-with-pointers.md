# Tool-selection eval: claude-haiku-5-5, dataset 7567cc657d83, 41 cases

## Mode: deferred behind tool search

Pass: 20/41 (49%) · dev 20/41 · holdout 0/0

| layer     | pass  |
| --------- | ----- |
| tool      | 37/41 |
| arguments | 36/41 |
| budget    | 21/41 |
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
| intent     | search-in-book | 2/3   |
| intent     | search-text    | 7/8   |
| difficulty | easy           | 3/6   |
| difficulty | hard           | 3/9   |
| difficulty | medium         | 14/26 |
| language   | en             | 10/18 |
| language   | ru             | 6/11  |
| language   | uk             | 4/12  |
| source     | session        | 2/3   |
| source     | synthetic      | 18/38 |

Failures:

- p851-uk-meaning-sample-size (dev): 3 tool calls, budget 2; no tool search
- p851-en-meaning-recursion (dev): 3 tool calls, budget 2; no tool search
- p851-ru-meaning-causation (dev): 3 tool calls, budget 2; no tool search
- p851-uk-meaning-explain (dev): 3 tool calls, budget 2; no tool search
- p851-en-meaning-one-book (dev): 3 tool calls, budget 2; no tool search
- p851-uk-meaning-one-book (dev): 3 tool calls, budget 2; no tool search
- p851-ru-meaning-one-book (dev): 3 tool calls, budget 2; no tool search
- p851-en-meaning-within (dev): 4 tool calls, budget 3; no tool search
- p851-uk-exact-one-book (dev): expected calibre_search_in_book, called calibre_find_passages → calibre_status → calibre_get_book; no tool search
- p851-uk-exact-one-book (dev): 3 tool calls, budget 2; no tool search
- p851-en-find-figure (dev): 3 tool calls, budget 2; steps: search "find figures diagrams in books" (found calibre_find_figures, calibre_get_figures, calibre_list_figures, calibre_read_book, calibre_find_passages) → calibre_find_figures → calibre_status → calibre_find_figures
- p851-uk-find-figure (dev): 4 tool calls, budget 2; steps: search "calibre_find_figures find figures diagrams charts in books" (found calibre_find_figures, calibre_list_figures, calibre_get_figures, calibre_find_passages, calibre_refresh_index) → calibre_find_figures → calibre_find_figures → calibre_find_figures → calibre_find_passages
- p851-ru-find-figure (dev): 3 tool calls, budget 2; steps: search "find figures diagram picture in books" (found calibre_find_figures, calibre_get_figures, calibre_list_figures, calibre_find_passages, calibre_read_book) → calibre_find_figures → calibre_find_figures → calibre_status
- p851-en-list-figures (dev): 3 tool calls, budget 2; steps: search "calibre list figures of a book" (found calibre_list_figures, calibre_get_figures, calibre_find_figures, calibre_read_book, calibre_list_libraries) → calibre_list_figures → calibre_get_book → calibre_find_figures
- p851-ru-list-figures (dev): 3 tool calls, budget 2; steps: search "list figures in a book" (found calibre_list_figures, calibre_get_figures, calibre_find_figures, calibre_read_book, calibre_list_libraries) → calibre_list_figures → calibre_get_book → calibre_list_figures
- p851-en-get-figure-label (dev): calibre_get_figures: labels is ["2-5"], expected it to contain one of "2.5"; steps: search "calibre list figures find figure in book" (found calibre_list_figures, calibre_get_figures, calibre_find_figures, calibre_read_book, calibre_search_annotations) → calibre_get_figures → calibre_list_figures
- p851-en-get-page (dev): expected calibre_get_figures, called calibre_get_book → calibre_show_book → calibre_read_book; steps: search "read book by printed page number" (found calibre_get_figures, calibre_find_isbn, calibre_show_book, calibre_get_book, calibre_check_metadata) → calibre_get_book → calibre_show_book → calibre_read_book
- p851-en-get-page (dev): 3 tool calls, budget 2; steps: search "read book by printed page number" (found calibre_get_figures, calibre_find_isbn, calibre_show_book, calibre_get_book, calibre_check_metadata) → calibre_get_book → calibre_show_book → calibre_read_book
- p851-en-find-figure-chart (dev): 3 tool calls, budget 2; steps: search "find figures charts pictures in books" (found calibre_find_figures, calibre_get_figures, calibre_list_figures, calibre_find_passages, calibre_read_book) → calibre_find_figures → calibre_find_figures → calibre_find_passages
- p851-uk-list-figures (dev): 3 tool calls, budget 2; steps: search "calibre list figures illustrations book" (found calibre_list_figures, calibre_get_figures, calibre_find_figures, calibre_read_book, calibre_list_libraries) → calibre_list_figures → calibre_get_book → calibre_list_figures
- p851-ru-get-figure-label (dev): 3 tool calls, budget 2; steps: search "calibre find figures book picture diagram" (found calibre_find_figures, calibre_get_figures, calibre_list_figures, calibre_find_passages, calibre_read_book) → search "calibre list figures book" (found calibre_list_figures, calibre_get_figures, calibre_find_figures, calibre_read_book, calibre_list_libraries) → calibre_get_figures → calibre_list_figures → calibre_status
- uk-fulltext-concept (dev): expected calibre_search_full_text, called calibre_find_passages → calibre_status → calibre_find_passages; no tool search
- uk-fulltext-concept (dev): 3 tool calls, budget 2; no tool search
- uk-in-book-translate (dev): expected calibre_find_books → calibre_search_in_book, called calibre_find_books → calibre_find_passages → calibre_find_passages → calibre_get_book → calibre_read_book; no tool search
- uk-in-book-translate (dev): 5 tool calls, budget 4; no tool search

Tool searches in passed cases:

- p851-uk-exact-library (dev): search "search full text of books for a word or phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_search_full_text
- p851-ru-exact-library (dev): search "search full text books for word or phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_search_full_text
- p851-en-exact-count (dev): search "search full text of books for a word" (found calibre_find_passages, calibre_search_annotations, calibre_search_full_text, calibre_search_in_book, calibre_search_notes) → calibre_search_full_text → calibre_search_full_text
- p851-en-exact-one-book (dev): search "search for word within one book" (found calibre_search_full_text, calibre_find_passages, calibre_find_figures, calibre_search_in_book, calibre_search_annotations) → calibre_search_in_book
- p851-ru-exact-one-book (dev): search "search text inside one book calibre" (found calibre_find_passages, calibre_search_annotations, calibre_search_full_text, calibre_find_figures, calibre_search_in_book) → calibre_search_in_book
- p851-uk-get-figure-label (dev): search "calibre find figures" (found calibre_get_figures, calibre_list_figures, calibre_find_figures, calibre_read_book, calibre_find_duplicates) → calibre_get_figures → calibre_list_figures
- p851-en-refresh (dev): search "index books for semantic search embeddings" (found calibre_refresh_index, calibre_find_figures, calibre_search_full_text, calibre_find_passages, calibre_list_figures) → calibre_refresh_index
- p851-uk-refresh (dev): search "rebuild update full-text search index library" (found calibre_search_full_text, calibre_refresh_index, calibre_status, calibre_search_notes, calibre_search_annotations) → calibre_refresh_index
- p851-en-list-figures-count (dev): search "list figures in a book" (found calibre_list_figures, calibre_get_figures, calibre_find_figures, calibre_read_book, calibre_list_libraries) → calibre_list_figures → calibre_list_figures
- p851-ru-refresh (dev): calibre_status → search "semantic index rebuild update passages embeddings" (found calibre_find_passages, calibre_find_figures, calibre_refresh_index, calibre_search_in_book, calibre_show_book) → calibre_refresh_index
- p851-en-refresh-incomplete (dev): search "rebuild update passage search index" (found calibre_find_passages, calibre_find_figures, calibre_refresh_index, calibre_search_in_book, calibre_show_book) → calibre_status → calibre_refresh_index
- en-fulltext-phrase (dev): search "search full text books mention phrase" (found calibre_search_in_book, calibre_search_full_text, calibre_search_annotations, calibre_find_passages, calibre_read_book) → calibre_search_full_text
- ru-fulltext-phrase (dev): search "search full text phrase in book contents" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_search_full_text
- en-in-book-title (dev): calibre_find_books → calibre_find_passages → search "search text inside one book for a word or phrase" (found calibre_search_in_book, calibre_search_full_text, calibre_search_annotations, calibre_search_notes, calibre_find_passages) → calibre_search_in_book
- ru-in-book-word (dev): search "search within one book exact word" (found calibre_find_passages, calibre_search_in_book, calibre_search_full_text, calibre_find_figures, calibre_search_annotations) → calibre_search_in_book
- en-in-book-regex (dev): search "search inside one book regex exact text matches" (found calibre_search_in_book, calibre_find_passages, calibre_list_category_items, calibre_search_full_text, calibre_search_annotations) → calibre_search_in_book
- uk-fulltext-term (dev): search "calibre search full text books" (found calibre_search_annotations, calibre_find_passages, calibre_search_full_text, calibre_find_figures, calibre_read_book) → calibre_search_full_text
- en-fulltext-then-place (dev): search "search full text of books for a word or phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_search_full_text → calibre_search_in_book → calibre_search_in_book
- ru-in-book-keyword (dev): search "search full text books passages words near each other" (found calibre_find_passages, calibre_search_in_book, calibre_search_annotations, calibre_find_figures, calibre_search_full_text) → calibre_search_full_text → calibre_search_in_book

## Cost

| mode                        | input tokens | output tokens | cache read | cache write | USD     |
| --------------------------- | ------------ | ------------- | ---------- | ----------- | ------- |
| deferred behind tool search | 352          | 30521         | 852255     | 172856      | $0.0454 |
| total                       | 352          | 30521         | 852255     | 172856      | $0.0454 |
