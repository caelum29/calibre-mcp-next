// What one calibre_manage_virtual_libraries call did (#500): the list, the Virtual library it created,
// replaced or renamed, the Preview of a removal with its Confirmation, the removal, the human's no, and a
// write of unknown outcome. Pure.
import type { NamedReferences } from "../library/named-search-references.js";
import type { NamedDefinition } from "../library/named-searches.js";
import type {
  DefinitionDeclined,
  DefinitionPreview,
  DefinitionRemoved,
  DefinitionUnconfirmed,
} from "./definition-report.js";

/** One Virtual library as `list` shows it. */
export interface ListedVirtualLibrary extends NamedDefinition {
  /** Calibre's own count; `unknown` when it cannot run the expression. */
  bookCount: number | "unknown";
}

/** Every Virtual library of the Library. */
export interface VirtualLibraryList {
  outcome: "listed";
  libraryId: string;
  virtualLibraries: ListedVirtualLibrary[];
}

/** The Virtual library a `save` stored, as Calibre holds it. */
interface Saved extends NamedDefinition {
  libraryId: string;
  /** The expression as the call gave it, when Calibre got it rewritten (ADR-0042). */
  askedExpression?: string;
  bookCount: number;
  /** The Search hints of the expression (#464); absent when there are none. */
  hints?: string[];
  /** The answer was lost, and a read afterwards found it stored (ADR-0027). */
  confirmedByReRead: boolean;
}

/** A Virtual library the Library did not have. */
export interface VirtualLibraryCreated extends Saved {
  outcome: "created";
}

/** A Virtual library the Library had, with the expression it had. */
export interface VirtualLibraryReplaced extends Saved {
  outcome: "replaced";
  previousExpression: string;
}

/** A Virtual library under its new name, with the expression it keeps. */
export interface VirtualLibraryRenamed extends NamedDefinition {
  outcome: "renamed";
  libraryId: string;
  newName: string;
  /** Whose expressions still name the old name, so Calibre can no longer run them. */
  references: NamedReferences;
  /** The answer was lost, and a read afterwards found it renamed (ADR-0027). */
  confirmedByReRead: boolean;
}

/** What one call did. */
export type VirtualLibraryReport =
  | VirtualLibraryList
  | VirtualLibraryCreated
  | VirtualLibraryReplaced
  | VirtualLibraryRenamed
  | DefinitionPreview
  | DefinitionRemoved
  | DefinitionDeclined;

/** A write of unknown outcome, with the call it was. */
export type VirtualLibraryUnconfirmed = DefinitionUnconfirmed<"save" | "rename" | "remove">;
