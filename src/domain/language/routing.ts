// Which Language pack stems a word, ported from the Old server's src/semantic/language/registry.ts
// (calibre-mcp ADR-0032). The Index side follows a word's Book; the query side is decided for the
// whole query, over the packs the Library's Books were stemmed with.
import type { LanguagePack, Script } from "./language-pack.js";
import { PACKS } from "./packs.js";

// Checked in this order: a mixed-script token with any Cyrillic letter counts as Cyrillic.
const SCRIPT_TESTS: readonly (readonly [Script, RegExp])[] = [
  ["Cyrillic", /\p{Script=Cyrillic}/u],
  ["Latin", /\p{Script=Latin}/u],
];

function scriptOf(token: string): Script | undefined {
  return SCRIPT_TESTS.find(([, re]) => re.test(token))?.[0];
}

/** The packs of `script`, default first. */
function packsOf(script: Script, packs: readonly LanguagePack[]): LanguagePack[] {
  return packs.filter((p) => p.script === script);
}

/** The first pack whose distinctive letters `token` holds (checked case-insensitively). */
function evidencePack(token: string, candidates: readonly LanguagePack[]): LanguagePack | undefined {
  const lower = token.toLowerCase();
  return candidates.find((p) => Array.from(p.distinctiveLetters).some((ch) => lower.includes(ch)));
}

/**
 * The pack that stems `token` on the index side: a pack whose distinctive letters it holds (a
 * Russian quote in a Ukrainian book stems as Russian), else the book language's pack for its
 * script, else the script's default pack. Undefined for digits or other scripts.
 */
export function packForToken(
  token: string,
  bookLang?: string,
  packs: readonly LanguagePack[] = PACKS,
): LanguagePack | undefined {
  const script = scriptOf(token);
  if (script === undefined) return undefined;
  const candidates = packsOf(script, packs);
  return evidencePack(token, candidates) ?? candidates.find((p) => p.id === bookLang) ?? candidates[0];
}

/**
 * The packs a library's books may have stemmed `script`'s words with: the pack of every book
 * language of that script, plus the script's default when a book has no detected language
 * (`undefined`) or a language of another script — such a book stems this script's words with the
 * default (a Russian book detected as `en` for its code). Without library languages, the default.
 */
function candidatePacks(
  script: Script,
  libraryLangs: ReadonlySet<string | undefined> | undefined,
  packs: readonly LanguagePack[],
): LanguagePack[] {
  const all = packsOf(script, packs);
  if (!libraryLangs || libraryLangs.size === 0) return all.slice(0, 1);
  const needsDefault = [...libraryLangs].some((id) => !all.some((p) => p.id === id));
  return all.filter((p, i) => libraryLangs.has(p.id) || (i === 0 && needsDefault));
}

/**
 * Query-side routing, decided for the whole query: a function giving each token its packs, one
 * stem per pack, OR-ed. A token with a pack's distinctive letters always gets that pack, as the
 * Index stems it. Per script, when one pack has such evidence and is a candidate in the Library,
 * it takes every token of that script; otherwise a token without evidence gets every candidate
 * pack (`candidatePacks`). Empty for digits or other scripts.
 */
export function queryPacks(
  tokens: readonly string[],
  libraryLangs?: ReadonlySet<string | undefined>,
  packs: readonly LanguagePack[] = PACKS,
): (token: string) => readonly LanguagePack[] {
  const route = new Map<Script, readonly LanguagePack[]>();
  const evidence = new Map<Script, Set<LanguagePack>>();
  for (const t of tokens) {
    const script = scriptOf(t);
    const p = script && evidencePack(t, packsOf(script, packs));
    if (script && p) evidence.set(script, (evidence.get(script) ?? new Set()).add(p));
  }
  for (const [script] of SCRIPT_TESTS) {
    const candidates = candidatePacks(script, libraryLangs, packs);
    const seen = [...(evidence.get(script) ?? [])];
    // The whole query switches only to a pack the Library's Books were stemmed with: the stems of
    // any other pack match nothing in their Index (calibre-mcp #716).
    const [first] = seen;
    const only = seen.length === 1 && first && candidates.includes(first) ? first : undefined;
    route.set(script, only ? [only] : candidates);
  }
  return (token) => {
    const script = scriptOf(token);
    if (script === undefined) return [];
    const own = evidencePack(token, packsOf(script, packs));
    return own ? [own] : (route.get(script) ?? []);
  };
}

/** The stem version of a pack set, e.g. `en:1|ru:1`: recorded with the stems an index holds. */
export function stemVersion(packs: readonly LanguagePack[] = PACKS): string {
  return packs.map((p) => `${p.id}:${p.version}`).join("|");
}
