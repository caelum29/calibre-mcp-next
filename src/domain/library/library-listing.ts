// The Libraries the Content Server serves, as `calibre_list_libraries` reports them, and their
// plain-text rendering. Pure: the use-case in app/list-libraries.ts gathers the facts. The text
// carries every fact of the structured form, because clients may drop structuredContent (ADR-0010).
// The tool maps the listing to its structuredContent.
import type { UntrustedFence } from "../book-text/untrusted-fence.js";
import type { CustomColumn } from "./custom-column.js";

export type ListedLibrary = {
  id: string;
  name: string;
  isDefault: boolean;
  /** `unknown` when counting failed: the Library is still listed. */
  bookCount: number | "unknown";
  /** Its Custom columns (#399); `unknown` when asking for them failed: the Library is still listed. */
  customColumns: CustomColumn[] | "unknown";
};

export type LibraryListing = {
  libraries: ListedLibrary[];
  /** The server's default Library ID when it names no listed Library; tools must then be told one. */
  unlistedDefault: string | null;
};

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

function renderLibrary(library: ListedLibrary): string {
  const count = library.bookCount === "unknown" ? "Book count unknown" : plural(library.bookCount, "Book", "Books");
  return `- ${library.name} (Library ID ${library.id})${library.isDefault ? " [default]" : ""}: ${count}`;
}

/** The listing as text: one line per Library, in the order the Content Server gave them. */
export function formatLibraryListing(listing: LibraryListing, _fence: UntrustedFence): string {
  if (listing.libraries.length === 0) return "No Libraries: the Content Server serves none.";
  const lines = [
    `${plural(listing.libraries.length, "Library", "Libraries")}:`,
    ...listing.libraries.map(renderLibrary),
  ];
  if (listing.unlistedDefault !== null) {
    lines.push(
      `The Content Server's default Library "${listing.unlistedDefault}" is not one it lists: name a Library ID from this list.`,
    );
  }
  return lines.join("\n");
}
