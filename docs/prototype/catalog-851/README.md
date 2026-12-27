# Catalog prototype for ticket 851 (never merged)

Throwaway branch of the wayfinder map, issue 840. It answers the ticket "Catalog prototype: names,
descriptions and schemas of the new and changed tools"; the decisions are in that issue's resolution comment.

- `src/tools/prototype-catalog-851.tool.ts`: the five new tools as stubs with canned answers.
- `src/tools/search-in-book.tool.ts`, `read-book.tool.ts`, `search-full-text.tool.ts`: the locator, `until`,
  the year and the pointers, as schema and description changes only.
- `eval/tool-selection/cases/prototype-851.json`: 31 cases for the stub tools.
- `test/catalog/prototype-851-sizes.test.ts`: writes the per-tool sizes (`sizes.tsv` here).
- The four eval reports here: Haiku 5.5, the Test library, 41 cases (the 31 and the 10 of `cases/text.json`),
  2026-12-27. Run A has `calibre_find_passages` always loaded and no pointers; B2 adds the pointers to the
  figure tools (two runs); B1 drops the always-loaded mark. This commit is the state of B1.

`pnpm check` is red here on purpose: the stub tools have no Toolset row, no `CURSOR_KINDS` entry, no
scenarios and no README line, and the catalog is over its cap.
