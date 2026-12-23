// The `virtual_libraries` command of FakeContentServer (#500): the list with Book counts and the
// changes, with Calibre's rules as #497 recorded and probed them on Calibre 9.21.
import type { ContentServerError } from "../../../src/domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../../../src/domain/kernel/result.js";
import type { CountedDefinition, NamedDefinition } from "../../../src/domain/library/named-searches.js";
import { SavedSearchesPart, type SavedSearchesOptions } from "./saved-searches.js";

/** The options of the Virtual libraries part. */
export interface VirtualLibrariesOptions extends SavedSearchesOptions {
  /** Per Library ID, the Virtual library Calibre's window opens with. */
  startupVirtualLibraries?: Record<string, string>;
}

/** One change of a Library's Virtual libraries as the fake received it. */
export interface VirtualLibraryChange {
  libraryId: string;
  action: "add" | "rename" | "remove";
  name: string;
  expression?: string;
  replace?: boolean;
  newName?: string;
}

/** `virtualLibraryCounts`, `addVirtualLibrary`, `renameVirtualLibrary` and `removeVirtualLibrary`. */
export class VirtualLibrariesPart extends SavedSearchesPart {
  readonly #startup: Map<string, string>;
  #countsFailure: ContentServerError | undefined;
  /** Every change sent to the Virtual libraries, in order. */
  readonly virtualLibraryChanges: VirtualLibraryChange[] = [];

  constructor(options: VirtualLibrariesOptions = {}) {
    super(options);
    this.#startup = new Map(Object.entries(options.startupVirtualLibraries ?? {}));
  }

  /** Make only the `list` command fail, while `/interface-data/init` still names them. */
  failCountsWith(error: ContentServerError): void {
    this.#countsFailure = error;
  }

  override recover(): void {
    super.recover();
    this.#countsFailure = undefined;
  }

  /** The Virtual library Calibre's window would open with. */
  startupChoice(libraryId: string): string | undefined {
    return this.#startup.get(libraryId);
  }

  virtualLibraryCounts(libraryId: string): Promise<Result<CountedDefinition[], ContentServerError>> {
    const refused = this.refuseCommand(libraryId, undefined, this.#countsFailure);
    if (refused) return Promise.resolve(refused);
    const counted = this.#held(libraryId).map((one) => ({
      ...one,
      bookCount: this.refusedName(libraryId, one.expression)?.unknownName
        ? null
        : this.matched(libraryId, one.expression).length,
    }));
    return Promise.resolve(ok(counted));
  }

  addVirtualLibrary(
    libraryId: string,
    { name, expression, replace }: NamedDefinition & { replace: boolean },
  ): Promise<Result<void, ContentServerError>> {
    this.virtualLibraryChanges.push({ libraryId, action: "add", name, expression, replace });
    return this.#change("addVirtualLibrary", libraryId, (held) => {
      const reason = this.calibreRefusal(libraryId, expression);
      if (reason !== undefined) return reason;
      const has = held.some((one) => one.name === name);
      if (has && !replace) return `A Virtual library named ${name} already exists`;
      const next = { name, expression };
      return has ? held.map((one) => (one.name === name ? next : one)) : [...held, next];
    });
  }

  renameVirtualLibrary(libraryId: string, name: string, newName: string): Promise<Result<void, ContentServerError>> {
    this.virtualLibraryChanges.push({ libraryId, action: "rename", name, newName });
    return this.#change("renameVirtualLibrary", libraryId, (held) => {
      const found = held.find((one) => one.name === name);
      if (!found) return `No Virtual library named: ${name}`;
      if (held.some((one) => one.name === newName)) return `A Virtual library named ${newName} already exists`;
      if (this.#startup.get(libraryId) === name) this.#startup.set(libraryId, newName);
      return [...held.filter((one) => one !== found), { ...found, name: newName }];
    });
  }

  removeVirtualLibrary(libraryId: string, name: string): Promise<Result<void, ContentServerError>> {
    this.virtualLibraryChanges.push({ libraryId, action: "remove", name });
    return this.#change("removeVirtualLibrary", libraryId, (held) => {
      if (held.every((one) => one.name !== name)) return `No Virtual libraries named: ${name}`;
      if (this.#startup.get(libraryId) === name) this.#startup.delete(libraryId);
      return held.filter((one) => one.name !== name);
    });
  }

  #held(libraryId: string): NamedDefinition[] {
    return this.definitions.virtualLibraries.get(libraryId) ?? [];
  }

  /** One command: `apply` gives the definitions it leaves, or Calibre's words for refusing. */
  #change(
    method: "addVirtualLibrary" | "renameVirtualLibrary" | "removeVirtualLibrary",
    libraryId: string,
    apply: (held: NamedDefinition[]) => NamedDefinition[] | string,
  ): Promise<Result<void, ContentServerError>> {
    const { now, after } = this.takePlanned(method);
    const refused = now ? err(now) : this.refuseCommand(libraryId, undefined, undefined);
    if (refused) return Promise.resolve(refused);
    const applied = apply(this.#held(libraryId));
    if (typeof applied !== "string") this.definitions.virtualLibraries.set(libraryId, applied);
    // an answer that is lost is lost whether Calibre refused or not
    if (after) return Promise.resolve(err(after));
    if (typeof applied !== "string") return Promise.resolve(ok(undefined));
    const refusal = { code: "server_error", retryable: false, url: this.url, status: 200, reason: applied } as const;
    return Promise.resolve(err(refusal));
  }
}
