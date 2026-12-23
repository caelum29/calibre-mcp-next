// The Saved searches and Virtual libraries of FakeContentServer with their expressions (#499), and the
// `saved_searches` command's changes, as #497 recorded and probed them on Calibre 9.21.
import type { ContentServerError } from "../../../src/domain/content-server/content-server-error.js";
import { isTemplateSearch } from "../../../src/domain/book/search-expression.js";
import { err, ok, type Result } from "../../../src/domain/kernel/result.js";
import type { Category } from "../../../src/domain/library/category.js";
import type { NamedDefinition, NamedSearches } from "../../../src/domain/library/named-searches.js";
import { FileWritesPart } from "./file-writes.js";
import type { WritesOptions } from "./writes.js";

/** The options of the Saved searches part. */
export interface SavedSearchesOptions extends WritesOptions {
  /** A Calibre without the bug that a Library's first Saved search breaks its Categories (#810). */
  categoriesBugFixed?: boolean;
}

/** One change of a Library's Saved searches as the fake received it. */
export interface SavedSearchChange {
  libraryId: string;
  action: "add" | "remove";
  name: string;
  expression?: string;
}

/** An expression that is one `search:` term, whose Books are its Saved search's. */
const ONE_NAMED = /^search:(?:"=?([^"]*)"|=?([^\s()"]+))$/;

const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

const isUnclosed = (expression: string): boolean => expression.split("(").length > expression.split(")").length;

/** `savedSearches`, `virtualLibraries`, `addSavedSearch` and `removeSavedSearch`. */
export class SavedSearchesPart extends FileWritesPart {
  readonly #bugFixed: boolean;
  /** Libraries whose Categories answer 500 until Calibre restarts. */
  readonly #brokenCategories = new Set<string>();
  readonly #definitionFailures = new Map<keyof NamedSearches, ContentServerError>();
  /** Every `addSavedSearch` and `removeSavedSearch` call, in order. */
  readonly savedSearchChanges: SavedSearchChange[] = [];

  constructor(options: SavedSearchesOptions = {}) {
    super(options);
    this.#bugFixed = options.categoriesBugFixed ?? false;
  }

  /** Make only the read of one kind's expressions fail. */
  failDefinitionsOf(kind: keyof NamedSearches, error: ContentServerError): void {
    this.#definitionFailures.set(kind, error);
  }

  override recover(): void {
    super.recover();
    this.#definitionFailures.clear();
  }

  savedSearches(libraryId: string): Promise<Result<NamedDefinition[], ContentServerError>> {
    const refused = this.refuseCommand(libraryId, undefined, this.#definitionFailures.get("savedSearches"));
    if (refused) return Promise.resolve(refused);
    const held = this.definitions.savedSearches.get(libraryId) ?? [];
    // Calibre looks each expression up by its name in any case, so the first of two such names answers for both.
    const first = (name: string) => held.find((other) => sameName(other.name, name))?.expression ?? "";
    return Promise.resolve(ok(held.map(({ name }) => ({ name, expression: first(name) }))));
  }

  virtualLibraries(libraryId: string): Promise<Result<NamedDefinition[], ContentServerError>> {
    const failure = this.failure ?? this.#definitionFailures.get("virtualLibraries");
    if (failure) return Promise.resolve(err(failure));
    if (!this.serves(libraryId)) return Promise.resolve(this.notFound());
    return Promise.resolve(ok(structuredClone(this.definitions.virtualLibraries.get(libraryId) ?? [])));
  }

  addSavedSearch(libraryId: string, definition: NamedDefinition): Promise<Result<void, ContentServerError>> {
    this.savedSearchChanges.push({ libraryId, action: "add", ...definition });
    const { now, after } = this.takePlanned("addSavedSearch");
    const refused = now ? err(now) : this.refuseCommand(libraryId, undefined, undefined);
    if (refused) return Promise.resolve(refused);
    const reason = this.calibreRefusal(libraryId, definition.expression);
    if (reason !== undefined) {
      return Promise.resolve(err({ code: "server_error", retryable: false, url: this.url, status: 200, reason }));
    }
    const held = this.definitions.savedSearches.get(libraryId) ?? [];
    if (held.length === 0 && !this.#bugFixed) this.#brokenCategories.add(libraryId);
    const replaced = held.map((other) => (other.name === definition.name ? { ...definition } : other));
    const isNew = !held.some(({ name }) => name === definition.name);
    this.definitions.savedSearches.set(libraryId, isNew ? [...held, { ...definition }] : replaced);
    return Promise.resolve(after ? err(after) : ok(undefined));
  }

  removeSavedSearch(libraryId: string, name: string): Promise<Result<void, ContentServerError>> {
    this.savedSearchChanges.push({ libraryId, action: "remove", name });
    const { now, after } = this.takePlanned("removeSavedSearch");
    const refused = now ? err(now) : this.refuseCommand(libraryId, undefined, undefined);
    if (refused) return Promise.resolve(refused);
    const held = this.definitions.savedSearches.get(libraryId) ?? [];
    // The exact name only; one the Library lacks is no failure.
    this.definitions.savedSearches.set(
      libraryId,
      held.filter((other) => other.name !== name),
    );
    return Promise.resolve(after ? err(after) : ok(undefined));
  }

  override categories(libraryId: string): Promise<Result<Category[], ContentServerError>> {
    if (!this.#brokenCategories.has(libraryId)) return super.categories(libraryId);
    return Promise.resolve(err({ code: "server_error", retryable: true, url: this.url, status: 500 }));
  }

  /** The Books of an expression that is one Saved search are the ones its own expression finds. */
  protected override matched(libraryId: string, query: string): number[] {
    const [, quoted, bare] = ONE_NAMED.exec(query) ?? [];
    const name = quoted ?? bare;
    const held = this.definitions.savedSearches.get(libraryId) ?? [];
    const named = name === undefined ? undefined : held.find((other) => sameName(other.name, name));
    return named === undefined || named.expression === ""
      ? super.matched(libraryId, query)
      : super.matched(libraryId, named.expression);
  }

  /** Calibre's own words for an expression it does not store, undefined for one it takes. */
  protected calibreRefusal(libraryId: string, expression: string): string | undefined {
    if (isTemplateSearch(expression)) return "Templates are not allowed in search expressions";
    if (isUnclosed(expression)) {
      return `Failed to parse search query: (${expression}) with error: missing )`;
    }
    const unknown = this.refusedName(libraryId, expression)?.unknownName;
    if (!unknown) return undefined;
    const name = unknown.term.replace(/^\w+:"?=?/, "").replace(/"$/, "");
    return `Failed to parse search query: (${expression}) with error: Unknown saved search: ${name}`;
  }
}
