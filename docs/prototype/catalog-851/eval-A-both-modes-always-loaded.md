# Tool-selection eval: claude-haiku-5-5, dataset 7567cc657d83, 41 cases

## Mode: all tools loaded

Pass: 26/41 (63%) · dev 26/41 · holdout 0/0

| layer     | pass  |
| --------- | ----- |
| tool      | 41/41 |
| arguments | 40/41 |
| budget    | 26/41 |
| writes    | 41/41 |

| tag        | value          | pass  |
| ---------- | -------------- | ----- |
| intent     | find           | 0/1   |
| intent     | find-figures   | 0/4   |
| intent     | find-passages  | 2/8   |
| intent     | get-figures    | 4/4   |
| intent     | list-figures   | 2/4   |
| intent     | refresh-index  | 4/4   |
| intent     | search-book    | 4/5   |
| intent     | search-in-book | 2/3   |
| intent     | search-text    | 8/8   |
| difficulty | easy           | 5/6   |
| difficulty | hard           | 5/9   |
| difficulty | medium         | 16/26 |
| language   | en             | 12/18 |
| language   | ru             | 6/11  |
| language   | uk             | 8/12  |
| source     | session        | 3/3   |
| source     | synthetic      | 23/38 |

Failures:

- p851-uk-meaning-sample-size (dev): 3 tool calls, budget 2
- p851-en-meaning-recursion (dev): 3 tool calls, budget 2
- p851-uk-meaning-explain (dev): 3 tool calls, budget 2
- p851-en-meaning-one-book (dev): 3 tool calls, budget 2
- p851-uk-meaning-one-book (dev): 3 tool calls, budget 2
- p851-ru-meaning-one-book (dev): 3 tool calls, budget 2
- p851-ru-exact-one-book (dev): 4 tool calls, budget 2
- p851-en-find-figure (dev): 3 tool calls, budget 2
- p851-uk-find-figure (dev): 3 tool calls, budget 2
- p851-ru-find-figure (dev): 3 tool calls, budget 2
- p851-ru-list-figures (dev): 3 tool calls, budget 2
- p851-en-topic-books (dev): 3 tool calls, budget 2
- p851-en-find-figure-chart (dev): 3 tool calls, budget 2
- p851-en-list-figures-count (dev): 3 tool calls, budget 2
- ru-in-book-keyword (dev): calibre_search_in_book: mode is "regex", expected "keyword"
- ru-in-book-keyword (dev): 5 tool calls, budget 2

## Mode: deferred behind tool search

Pass: 19/41 (46%) · dev 19/41 · holdout 0/0

| layer     | pass  |
| --------- | ----- |
| tool      | 27/41 |
| arguments | 27/41 |
| budget    | 24/41 |
| writes    | 41/41 |

| tag        | value          | pass  |
| ---------- | -------------- | ----- |
| intent     | find           | 1/1   |
| intent     | find-figures   | 0/4   |
| intent     | find-passages  | 2/8   |
| intent     | get-figures    | 0/4   |
| intent     | list-figures   | 0/4   |
| intent     | refresh-index  | 4/4   |
| intent     | search-book    | 4/5   |
| intent     | search-in-book | 1/3   |
| intent     | search-text    | 7/8   |
| difficulty | easy           | 3/6   |
| difficulty | hard           | 6/9   |
| difficulty | medium         | 10/26 |
| language   | en             | 9/18  |
| language   | ru             | 6/11  |
| language   | uk             | 4/12  |
| source     | session        | 1/3   |
| source     | synthetic      | 18/38 |

Failures:

- p851-uk-meaning-sample-size (dev): 3 tool calls, budget 2; no tool search
- p851-en-meaning-recursion (dev): 3 tool calls, budget 2; no tool search
- p851-ru-meaning-causation (dev): 3 tool calls, budget 2; no tool search
- p851-uk-meaning-explain (dev): 3 tool calls, budget 2; no tool search
- p851-uk-meaning-one-book (dev): 3 tool calls, budget 2; no tool search
- p851-en-meaning-within (dev): 4 tool calls, budget 3; no tool search
- p851-uk-exact-one-book (dev): expected calibre_search_in_book, called calibre_get_book → calibre_find_passages; no tool search
- p851-ru-exact-one-book (dev): expected calibre_search_in_book, called calibre_find_passages → calibre_get_book → calibre_find_passages; no tool search
- p851-ru-exact-one-book (dev): 3 tool calls, budget 2; no tool search
- p851-en-find-figure (dev): expected calibre_find_figures, called calibre_search_full_text → calibre_find_passages → calibre_search_in_book; steps: search "search full text of books for a phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_search_full_text → calibre_find_passages → calibre_search_in_book
- p851-en-find-figure (dev): 3 tool calls, budget 2; steps: search "search full text of books for a phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_search_full_text → calibre_find_passages → calibre_search_in_book
- p851-uk-find-figure (dev): expected calibre_find_figures, called calibre_find_passages → calibre_find_passages → calibre_find_books; no tool search
- p851-uk-find-figure (dev): 3 tool calls, budget 2; no tool search
- p851-ru-find-figure (dev): expected calibre_find_figures, called calibre_find_passages → calibre_status → calibre_search_full_text; steps: calibre_find_passages → search "search full text books phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_status → calibre_search_full_text
- p851-ru-find-figure (dev): 3 tool calls, budget 2; steps: calibre_find_passages → search "search full text books phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_status → calibre_search_full_text
- p851-en-list-figures (dev): expected calibre_list_figures, called calibre_get_book → calibre_find_passages → calibre_read_book; no tool search
- p851-en-list-figures (dev): 3 tool calls, budget 2; no tool search
- p851-ru-list-figures (dev): expected calibre_list_figures, called calibre_get_book → calibre_find_passages; no tool search
- p851-en-get-figure-label (dev): 3 tool calls, budget 2; steps: calibre_get_book → search "calibre search in book figure outline" (found calibre_find_figures, calibre_get_figures, calibre_list_figures, calibre_read_book, calibre_show_book) → calibre_get_figures → calibre_list_figures
- p851-uk-get-figure-label (dev): 3 tool calls, budget 2; steps: calibre_find_passages → search "search text inside one book for figure" (found calibre_find_figures, calibre_get_figures, calibre_list_figures, calibre_find_passages, calibre_search_annotations) → calibre_get_figures → calibre_list_figures
- p851-en-get-page (dev): expected calibre_get_figures, called calibre_read_book → calibre_read_book → calibre_read_book; no tool search
- p851-en-get-page (dev): 3 tool calls, budget 2; no tool search
- p851-en-find-figure-chart (dev): expected calibre_find_figures, called calibre_find_passages → calibre_search_full_text; steps: calibre_find_passages → search "search full text of books for phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_search_full_text
- p851-uk-list-figures (dev): expected calibre_list_figures, called calibre_get_book → calibre_find_passages → calibre_read_book; no tool search
- p851-uk-list-figures (dev): 3 tool calls, budget 2; no tool search
- p851-en-list-figures-count (dev): expected calibre_list_figures, called calibre_get_book; no tool search
- p851-ru-get-figure-label (dev): expected calibre_get_figures, called calibre_get_book → calibre_find_passages → calibre_read_book; no tool search
- p851-ru-get-figure-label (dev): 3 tool calls, budget 2; no tool search
- uk-fulltext-concept (dev): expected calibre_search_full_text, called calibre_find_passages → calibre_find_passages → calibre_status; no tool search
- uk-fulltext-concept (dev): 3 tool calls, budget 2; no tool search
- en-in-book-title (dev): expected calibre_find_books → calibre_search_in_book, called calibre_find_books → calibre_find_passages → calibre_find_passages; no tool search

Tool searches in passed cases:

- p851-uk-exact-library (dev): search "search full text books word phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_search_full_text
- p851-ru-exact-library (dev): search "search full text books mention word phrase" (found calibre_search_in_book, calibre_search_full_text, calibre_search_annotations, calibre_find_passages, calibre_search_notes) → calibre_search_full_text
- p851-en-exact-count (dev): search "calibre search full text books mention word" (found calibre_find_passages, calibre_search_annotations, calibre_search_full_text, calibre_search_in_book, calibre_search_notes) → calibre_search_full_text
- p851-en-exact-one-book (dev): search "search within one book for word or phrase" (found calibre_search_full_text, calibre_search_in_book, calibre_find_passages, calibre_find_figures, calibre_search_annotations) → calibre_search_in_book
- p851-en-refresh (dev): search "index books for semantic search passages embeddings" (found calibre_find_passages, calibre_find_figures, calibre_refresh_index, calibre_search_in_book, calibre_show_book) → calibre_status → calibre_refresh_index
- p851-uk-refresh (dev): search "rebuild update search index library" (found calibre_refresh_index, calibre_find_figures, calibre_search_full_text, calibre_find_passages, calibre_list_figures) → calibre_refresh_index
- p851-ru-refresh (dev): calibre_status → search "rebuild semantic search index update passages Calibre" (found calibre_find_passages, calibre_find_figures, calibre_refresh_index, calibre_search_in_book, calibre_show_book) → calibre_refresh_index
- p851-en-refresh-incomplete (dev): search "update rebuild passage search index Calibre" (found calibre_find_passages, calibre_find_figures, calibre_refresh_index, calibre_search_in_book, calibre_show_book) → calibre_status → calibre_refresh_index
- en-fulltext-phrase (dev): search "search full text books mention phrase" (found calibre_search_in_book, calibre_search_full_text, calibre_search_annotations, calibre_find_passages, calibre_read_book) → calibre_search_full_text
- ru-fulltext-phrase (dev): search "calibre search full text phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_search_full_text
- ru-in-book-word (dev): search "search exact word inside one book" (found calibre_find_passages, calibre_search_in_book, calibre_search_full_text, calibre_search_annotations, calibre_search_notes) → calibre_search_in_book
- en-in-book-regex (dev): search "search in book regex pattern" (found calibre_search_in_book, calibre_list_category_items, calibre_search_full_text, calibre_find_figures, calibre_manage_saved_searches) → calibre_search_in_book
- uk-fulltext-term (dev): search "search full text books phrase" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_search_full_text
- en-fulltext-then-place (dev): search "calibre search full text word phrase books" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_search_full_text → calibre_search_in_book → calibre_search_in_book
- ru-in-book-keyword (dev): search "search full text books phrase proximity" (found calibre_search_annotations, calibre_search_in_book, calibre_search_full_text, calibre_find_passages, calibre_search_notes) → calibre_search_full_text → calibre_search_in_book
- uk-in-book-translate (dev): calibre_find_books → calibre_find_passages → search "search inside a book full text passages" (found calibre_find_passages, calibre_search_in_book, calibre_search_annotations, calibre_show_book, calibre_find_figures) → calibre_search_in_book

## Cost

| mode                        | input tokens | output tokens | cache read | cache write | USD     |
| --------------------------- | ------------ | ------------- | ---------- | ----------- | ------- |
| all tools loaded            | 284          | 27682         | 2449475    | 79963       | $0.0484 |
| deferred behind tool search | 328          | 30214         | 698729     | 140935      | $0.0397 |
| total                       | 612          | 57896         | 3148204    | 220898      | $0.0881 |
