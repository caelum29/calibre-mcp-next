// Which Saved searches and Virtual libraries of a Library name another one in their expression (#499,
// ADR-0044): what stops working when it is removed, or renamed (#500). Pure.
import { namesDefinition, type NamedDefinition, type NamedSearches } from "./named-searches.js";

/** Every Saved search and Virtual library of a Library, with its expression. */
export interface NamedDefinitions {
  savedSearches: readonly NamedDefinition[];
  virtualLibraries: readonly NamedDefinition[];
}

/** The names of the Saved searches and Virtual libraries whose expression names one definition. */
export interface NamedReferences {
  savedSearches: string[];
  virtualLibraries: string[];
}

/** One Saved search or Virtual library, by its kind and name. */
export interface NamedSearch {
  kind: keyof NamedSearches;
  name: string;
}

/** The definitions whose expression names `target`, in the order given; its own is left out. */
export function referencesTo(target: NamedSearch, definitions: NamedDefinitions): NamedReferences {
  const naming = (kind: keyof NamedSearches): string[] =>
    definitions[kind]
      .filter(
        ({ name, expression }) =>
          !(kind === target.kind && name === target.name) && namesDefinition(expression, target),
      )
      .map(({ name }) => name);
  return { savedSearches: naming("savedSearches"), virtualLibraries: naming("virtualLibraries") };
}
