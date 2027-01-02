// Every tool provider, in tools/list order: @nestjs/mcp lists tools in discovery order, which follows
// these arrays, so every connection sees one list (MCP 2026-07-28). A new tool class goes here: Read
// into toolProviders, Figures into figuresToolProviders, Curation into curationToolProviders, Write into
// writeToolProviders (ADR-0009).
import { BookCardTool } from "../book-card.tool.js";
import { CheckMetadataTool } from "../check-metadata.tool.js";
import { FindDuplicatesTool } from "../find-duplicates.tool.js";
import { FindIsbnTool } from "../find-isbn.tool.js";
import { CoverBoardTool } from "../cover-board.tool.js";
import { FindBooksTool } from "../find-books.tool.js";
import { GetBookOutlineTool } from "../get-book-outline.tool.js";
import { GetBookTool } from "../get-book.tool.js";
import { GetFiguresTool } from "../get-figures.tool.js";
import { ListCategoryItemsTool } from "../list-category-items.tool.js";
import { ListFiguresTool } from "../list-figures.tool.js";
import { ListLibrariesTool } from "../list-libraries.tool.js";
import { LookupMetadataTool } from "../lookup-metadata.tool.js";
import { OpenBookTool } from "../open-book.tool.js";
import { ReadBookTool } from "../read-book.tool.js";
import { ReaderBytesTool } from "../reader-bytes.tool.js";
import { ReaderTool } from "../reader.tool.js";
import { ReaderView } from "../reader-view.tool.js";
import { SearchAnnotationsTool } from "../search-annotations.tool.js";
import { SearchInBookTool } from "../search-in-book.tool.js";
import { SearchNotesTool } from "../search-notes.tool.js";
import { SearchFullTextTool } from "../search-full-text.tool.js";
import { ShowBookTool } from "../show-book.tool.js";
import { StatusTool } from "../status.tool.js";
import { UpdateBookTool } from "../update-book.tool.js";
import { WidgetViews } from "../widget-views.tool.js";
import { AddBooksTool } from "../add-books.tool.js";
import { ManageSavedSearchesTool } from "../manage-saved-searches.tool.js";
import { ManageVirtualLibrariesTool } from "../manage-virtual-libraries.tool.js";
import { MergeBooksTool } from "../merge-books.tool.js";
import { RemoveBooksTool } from "../remove-books.tool.js";
import { RemoveCategoryItemTool } from "../remove-category-item.tool.js";
import { RenameCategoryItemTool } from "../rename-category-item.tool.js";
import { UpdateBooksTool } from "../update-books.tool.js";

/** The Read tools, listed first and whatever the Write gate says. */
export const toolProviders = [
  StatusTool,
  ListLibrariesTool,
  FindBooksTool,
  GetBookTool,
  SearchFullTextTool,
  ReadBookTool,
  SearchInBookTool,
  GetBookOutlineTool,
  SearchAnnotationsTool,
  SearchNotesTool,
  ListCategoryItemsTool,
  ShowBookTool,
  // app-only: only the Widgets call them (ADR-0012), so they come last
  CoverBoardTool,
  BookCardTool,
  OpenBookTool,
  ReaderBytesTool,
  ReaderTool,
  WidgetViews,
  ReaderView,
] as const;

/** The Figures tools (ADR-0061), listed after the Read tools whatever the Write gate says. */
export const figuresToolProviders = [GetFiguresTool, ListFiguresTool] as const;

/** The Curation tools (ADR-0041), listed after the Figures tools whatever the Write gate says: they only propose. */
export const curationToolProviders = [CheckMetadataTool, FindIsbnTool, LookupMetadataTool, FindDuplicatesTool] as const;

/** The Write tools, listed after the Read, Figures and Curation tools and only with the Write gate on. */
export const writeToolProviders = [
  AddBooksTool,
  RemoveBooksTool,
  MergeBooksTool,
  RenameCategoryItemTool,
  RemoveCategoryItemTool,
  ManageSavedSearchesTool,
  ManageVirtualLibrariesTool,
  UpdateBooksTool,
  UpdateBookTool,
] as const;
