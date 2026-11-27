// Every tool provider, in tools/list order. @nestjs/mcp lists tools in provider discovery order,
// which follows this array, so tools/list is deterministic across connections (MCP 2026-07-28
// expects it). A new tool class goes here, and nowhere else.
import { FindBooksTool } from "../find-books.tool.js";
import { GetBookOutlineTool } from "../get-book-outline.tool.js";
import { GetBookTool } from "../get-book.tool.js";
import { ListLibrariesTool } from "../list-libraries.tool.js";
import { ReadBookTool } from "../read-book.tool.js";
import { SearchInBookTool } from "../search-in-book.tool.js";
import { SearchFullTextTool } from "../search-full-text.tool.js";
import { StatusTool } from "../status.tool.js";

export const toolProviders = [
  StatusTool,
  ListLibrariesTool,
  FindBooksTool,
  GetBookTool,
  SearchFullTextTool,
  ReadBookTool,
  SearchInBookTool,
  GetBookOutlineTool,
] as const;
