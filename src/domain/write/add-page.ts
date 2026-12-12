// The pages of a Folder import (ADR-0047, #572): what a page of calibre_add_books says about the
// run it belongs to. Pure.
import type { RunTotals } from "./add-cursor.js";

/** What a page of a Folder import says about its run: the next page's Cursor, or the run's totals. */
export type FolderPage = { nextCursor: string } | { totals: RunTotals; unconfirmed: string[] };
