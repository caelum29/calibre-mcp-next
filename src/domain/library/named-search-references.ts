// Which Saved searches and Virtual libraries of a Library name another one in their expression (#499,
// ADR-0044): what stops working when it is removed, or renamed (#500). Pure.
import { namesDefinition, type NamedDefinition, type NamedSearch, type NamedSearches } from "./named-searches.js";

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

/**
 * Whether `expression` comes back to `stored`, a Virtual library or a Saved search (a bare name is a
 * Saved search's), through the Saved searches and Virtual libraries named in it. Calibre stores such an
 * expression over an existing name, since the old one still answers, and can then run none of the
 * definitions on the way (#499, #500).
 */
export function leadsBackTo(stored: string | NamedSearch, expression: string, definitions: NamedDefinitions): boolean {
  const target: NamedSearch = typeof stored === "string" ? { kind: "savedSearches", name: stored } : stored;
  const known = (["savedSearches", "virtualLibraries"] as const).flatMap((kind) =>
    definitions[kind].map((one) => ({ kind, ...one })),
  );
  const reached = new Set<NamedSearch>();
  const expressions = [expression];
  // the list grows while it is walked, by the definitions each expression names for the first time
  for (const query of expressions) {
    if (namesDefinition(query, target)) return true;
    for (const one of known) {
      if (reached.has(one) || !namesDefinition(query, one)) continue;
      reached.add(one);
      expressions.push(one.expression);
    }
  }
  return false;
}
