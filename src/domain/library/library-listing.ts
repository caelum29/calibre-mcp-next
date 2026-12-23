// The Libraries the Content Server serves, as `calibre_list_libraries` reports them, with their
// Custom columns (#399), and their plain-text rendering. Pure: the use-case in app/list-libraries.ts
// gathers the facts. The text carries every fact of the structured form, because clients may drop
// structuredContent (ADR-0010). The tool maps the listing to its structuredContent.
import { UNTRUSTED_FENCE_LEGEND, type UntrustedFence } from "../book-text/untrusted-fence.js";
import { oneLine } from "../kernel/one-line.js";
import type { CustomColumn } from "./custom-column.js";
import type { ListedNames } from "./named-searches.js";

export type ListedLibrary = {
  id: string;
  name: string;
  isDefault: boolean;
  /** `unknown` when counting failed: the Library is still listed. */
  bookCount: number | "unknown";
  /** Its Custom columns (#399); `unknown` when asking for them failed: the Library is still listed. */
  customColumns: CustomColumn[] | "unknown";
  /** Its Saved searches by name (#498); absent when it has none. */
  savedSearches?: ListedNames;
  /** Its Virtual libraries by name (#498); absent when it has none. */
  virtualLibraries?: ListedNames;
};

export type LibraryListing = {
  libraries: ListedLibrary[];
  /** The server's default Library ID when it names no listed Library; tools must then be told one. */
  unlistedDefault: string | null;
};

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The text shows this much of a Description; structuredContent has it whole. */
const MAX_DESCRIPTION_CHARS = 150;

const cut = (value: string): string =>
  value.length > MAX_DESCRIPTION_CHARS ? `${value.slice(0, MAX_DESCRIPTION_CHARS - 1)}…` : value;

/** One column inside the fence: its lookup name, then the owner's heading and description. */
function fencedColumn({ key, name, description }: CustomColumn): string {
  const heading = `${key} «${oneLine(name)}»`;
  return description === undefined ? heading : `${heading}: ${cut(oneLine(description))}`;
}

/**
 * A Library's Custom columns under its line. Lookup name and type stay bare, so the model can write
 * them; heading and description are the owner's free text, so they go inside the fence.
 */
function columnLines(columns: ListedLibrary["customColumns"], fence: UntrustedFence): string[] {
  if (columns === "unknown") return ["  Custom columns unknown"];
  if (columns.length === 0) return ["  Custom columns: none"];
  const named = columns.map(({ key, datatype }) => `${key} (${datatype})`).join(", ");
  return [
    `  Custom columns: ${named}. Their headings and descriptions:`,
    fence.wrap(columns.map(fencedColumn).join("\n")),
  ];
}

function renderLibrary(library: ListedLibrary, fence: UntrustedFence): string[] {
  const count = library.bookCount === "unknown" ? "Book count unknown" : plural(library.bookCount, "Book", "Books");
  return [
    `- ${library.name} (Library ID ${library.id})${library.isDefault ? " [default]" : ""}: ${count}`,
    ...columnLines(library.customColumns, fence),
  ];
}

const hasColumns = (library: ListedLibrary): boolean =>
  library.customColumns !== "unknown" && library.customColumns.length > 0;

/**
 * The listing as text: each Library in the order the Content Server gave them, its Custom columns
 * under it, and the fence legend once when any column is listed.
 */
export function formatLibraryListing(listing: LibraryListing, fence: UntrustedFence): string {
  if (listing.libraries.length === 0) return "No Libraries: the Content Server serves none.";
  const lines = [
    `${plural(listing.libraries.length, "Library", "Libraries")}:`,
    ...(listing.libraries.some(hasColumns) ? [UNTRUSTED_FENCE_LEGEND] : []),
    ...listing.libraries.flatMap((library) => renderLibrary(library, fence)),
  ];
  if (listing.unlistedDefault !== null) {
    lines.push(
      `The Content Server's default Library "${listing.unlistedDefault}" is not one it lists: name a Library ID from this list.`,
    );
  }
  return lines.join("\n");
}
