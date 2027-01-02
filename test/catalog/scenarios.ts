// One or more calls per listed tool, over fakes, shared by the catalog-wide checks (channel parity,
// read-only, the property over every tool). A new tool adds `scenarios/<tool>.ts` (named like its file
// under src/tools/, exporting a Scenario[]) and one import line and one spread below, kept sorted by file
// name as `ls` sorts it (`get-book-outline.ts` before `get-book.ts`); the checks fail for a listed tool that
// has none. A shelf only that tool's scenarios use stays in its file; one that two or more tools use goes to
// shelves.ts.
import type { Scenario } from "./scenarios/scenario.js";
import { addBooksScenarios } from "./scenarios/add-books.js";
import { bookCardScenarios } from "./scenarios/book-card.js";
import { checkMetadataScenarios } from "./scenarios/check-metadata.js";
import { coverBoardScenarios } from "./scenarios/cover-board.js";
import { findBooksScenarios } from "./scenarios/find-books.js";
import { findDuplicatesScenarios } from "./scenarios/find-duplicates.js";
import { findIsbnScenarios } from "./scenarios/find-isbn.js";
import { getBookOutlineScenarios } from "./scenarios/get-book-outline.js";
import { getBookScenarios } from "./scenarios/get-book.js";
import { getFiguresScenarios } from "./scenarios/get-figures.js";
import { listCategoryItemsScenarios } from "./scenarios/list-category-items.js";
import { listFiguresScenarios } from "./scenarios/list-figures.js";
import { listLibrariesScenarios } from "./scenarios/list-libraries.js";
import { lookupMetadataScenarios } from "./scenarios/lookup-metadata.js";
import { manageSavedSearchesScenarios } from "./scenarios/manage-saved-searches.js";
import { manageVirtualLibrariesScenarios } from "./scenarios/manage-virtual-libraries.js";
import { mergeBooksScenarios } from "./scenarios/merge-books.js";
import { openBookScenarios } from "./scenarios/open-book.js";
import { readBookScenarios } from "./scenarios/read-book.js";
import { readerBytesScenarios } from "./scenarios/reader-bytes.js";
import { readerScenarios } from "./scenarios/reader.js";
import { removeBooksScenarios } from "./scenarios/remove-books.js";
import { removeCategoryItemScenarios } from "./scenarios/remove-category-item.js";
import { renameCategoryItemScenarios } from "./scenarios/rename-category-item.js";
import { searchAnnotationsScenarios } from "./scenarios/search-annotations.js";
import { searchFullTextScenarios } from "./scenarios/search-full-text.js";
import { searchInBookScenarios } from "./scenarios/search-in-book.js";
import { searchNotesScenarios } from "./scenarios/search-notes.js";
import { showBookScenarios } from "./scenarios/show-book.js";
import { statusScenarios } from "./scenarios/status.js";
import { updateBookScenarios } from "./scenarios/update-book.js";
import { updateBooksScenarios } from "./scenarios/update-books.js";

export type { Scenario } from "./scenarios/scenario.js";

export const SCENARIOS: Scenario[] = [
  ...addBooksScenarios,
  ...bookCardScenarios,
  ...checkMetadataScenarios,
  ...coverBoardScenarios,
  ...findBooksScenarios,
  ...findDuplicatesScenarios,
  ...findIsbnScenarios,
  ...getBookOutlineScenarios,
  ...getBookScenarios,
  ...getFiguresScenarios,
  ...listCategoryItemsScenarios,
  ...listFiguresScenarios,
  ...listLibrariesScenarios,
  ...lookupMetadataScenarios,
  ...manageSavedSearchesScenarios,
  ...manageVirtualLibrariesScenarios,
  ...mergeBooksScenarios,
  ...openBookScenarios,
  ...readBookScenarios,
  ...readerBytesScenarios,
  ...readerScenarios,
  ...removeBooksScenarios,
  ...removeCategoryItemScenarios,
  ...renameCategoryItemScenarios,
  ...searchAnnotationsScenarios,
  ...searchFullTextScenarios,
  ...searchInBookScenarios,
  ...searchNotesScenarios,
  ...showBookScenarios,
  ...statusScenarios,
  ...updateBookScenarios,
  ...updateBooksScenarios,
];
