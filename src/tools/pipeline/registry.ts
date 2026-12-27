// Every tool provider, in tools/list order. @nestjs/mcp lists tools in provider discovery order,
// which follows these arrays, so tools/list is deterministic across connections (MCP 2026-07-28
// expects it). A new tool class goes here, and nowhere else: a Read tool into toolProviders, a
// Write tool into writeToolProviders, which only the Write module lists (ADR-0009). Each class
// declares its own Toolset (#178), and CALIBRE_MCP_TOOLSETS picks the classes the Read and Curation
// modules list. A Curation tool goes into curationToolProviders (ADR-0041).
import type { Toolset } from "../../domain/kernel/toolset.js";
import { BookCardTool } from "../book-card.tool.js";
import { CheckMetadataTool } from "../check-metadata.tool.js";
import { FindDuplicatesTool } from "../find-duplicates.tool.js";
import { FindIsbnTool } from "../find-isbn.tool.js";
import { CoverBoardTool } from "../cover-board.tool.js";
import { FindBooksTool } from "../find-books.tool.js";
import { GetBookOutlineTool } from "../get-book-outline.tool.js";
import { GetBookTool } from "../get-book.tool.js";
import { ListCategoryItemsTool } from "../list-category-items.tool.js";
import { ListLibrariesTool } from "../list-libraries.tool.js";
import { LookupMetadataTool } from "../lookup-metadata.tool.js";
import { OpenBookTool } from "../open-book.tool.js";
import { PrototypeCatalog851Tool } from "../prototype-catalog-851.tool.js";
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

/** A tool provider class with the Toolset it declares beside its @Tool. */
type ToolProvider = (abstract new (...args: never[]) => object) & { readonly toolset: Toolset };

export const toolProviders = [
  StatusTool,
  ListLibrariesTool,
  FindBooksTool,
  GetBookTool,
  SearchFullTextTool,
  ReadBookTool,
  SearchInBookTool,
  PrototypeCatalog851Tool,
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
] as const satisfies readonly ToolProvider[];

/** The Curation tools (ADR-0041), listed after the Read tools whatever the Write gate says: they only propose. */
export const curationToolProviders = [
  CheckMetadataTool,
  FindIsbnTool,
  LookupMetadataTool,
  FindDuplicatesTool,
] as const satisfies readonly ToolProvider[];

/** The Write tools, listed after the Read and Curation tools and only with the Write gate on. */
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
] as const satisfies readonly ToolProvider[];

/** The Read tool providers of the Toolsets that are on, in tools/list order. */
export const readToolProviders = (toolsets: readonly Toolset[]): (typeof toolProviders)[number][] =>
  toolProviders.filter((provider) => toolsets.includes(provider.toolset));

/** The Curation tool providers of the Toolsets that are on, in tools/list order. */
export const listedCurationTools = (toolsets: readonly Toolset[]): (typeof curationToolProviders)[number][] =>
  curationToolProviders.filter((provider) => toolsets.includes(provider.toolset));
