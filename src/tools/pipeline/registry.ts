// Every tool provider, in tools/list order. @nestjs/mcp lists tools in provider discovery order,
// which follows these arrays, so tools/list is deterministic across connections (MCP 2026-07-28
// expects it). A new tool class goes here, and nowhere else: a Read tool into toolProviders, a
// Write tool into writeToolProviders, which only the Write module lists (ADR-0009).
import { BookCardTool } from "../book-card.tool.js";
import { CoverBoardTool } from "../cover-board.tool.js";
import { FindBooksTool } from "../find-books.tool.js";
import { GetBookOutlineTool } from "../get-book-outline.tool.js";
import { GetBookTool } from "../get-book.tool.js";
import { ListCategoryItemsTool } from "../list-category-items.tool.js";
import { ListLibrariesTool } from "../list-libraries.tool.js";
import { OpenBookTool } from "../open-book.tool.js";
import { ReadBookTool } from "../read-book.tool.js";
import { SearchAnnotationsTool } from "../search-annotations.tool.js";
import { SearchInBookTool } from "../search-in-book.tool.js";
import { SearchNotesTool } from "../search-notes.tool.js";
import { SearchFullTextTool } from "../search-full-text.tool.js";
import { StatusTool } from "../status.tool.js";
import { UpdateBookTool } from "../update-book.tool.js";
import { WidgetViews } from "../widget-views.tool.js";
import { AddBooksTool } from "../add-books.tool.js";
import { RemoveBooksTool } from "../remove-books.tool.js";
import { RemoveCategoryItemTool } from "../remove-category-item.tool.js";
import { RenameCategoryItemTool } from "../rename-category-item.tool.js";
import { UpdateBooksTool } from "../update-books.tool.js";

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
  // app-only: only the Widgets call them (ADR-0012), so they come last
  CoverBoardTool,
  BookCardTool,
  OpenBookTool,
  WidgetViews,
] as const;

/** The Write tools, listed after the Read tools and only with the Write gate on. */
export const writeToolProviders = [
  AddBooksTool,
  RemoveBooksTool,
  RenameCategoryItemTool,
  RemoveCategoryItemTool,
  UpdateBooksTool,
  UpdateBookTool,
] as const;
