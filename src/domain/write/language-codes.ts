// A languages entry as the ISO 639-3 code Calibre stores (#283), read by Calibre's rules: a 2-letter
// code, a 3-letter code or an English name, any case, a region or @ suffix cut. An entry Calibre would
// drop is refused instead, so a typo never shortens the list unseen. Pure, over iso-639.generated.ts.
import { err, ok, type Result } from "../kernel/result.js";
import { ISO_639_1, ISO_639_2B, ISO_639_3 } from "./iso-639.generated.js";

/** Why Calibre would drop a languages entry: no code, a placeholder code, or a 639-2/B code. */
export type UnreadLanguage =
  | { entry: string; why: "no_code" }
  | { entry: string; why: "placeholder"; code: string }
  | { entry: string; why: "bibliographic_code"; use: string };

const rows = ISO_639_3.split("\n").map((row) => row.split("\t"));
const CODES = new Set(rows.map(([code]) => code));
const BY_NAME = new Map(rows.map(([code, name]) => [name?.toLowerCase(), code]));
const BY_ONE = new Map(Object.entries(ISO_639_1));
const BY_B = new Map(Object.entries(ISO_639_2B));
// Calibre drops these codes from a Book's languages: they name no language.
const PLACEHOLDERS = new Set(["und", "zxx", "mis", "mul"]);

/** The code Calibre reads `key` as, a code before a name, or undefined. */
function codeOf(key: string): string | undefined {
  if (key.length === 2 && BY_ONE.has(key)) return BY_ONE.get(key);
  if (key.length === 3 && CODES.has(key)) return key;
  return BY_NAME.get(key);
}

/** The ISO 639-3 code Calibre stores for `entry`, or why Calibre would drop it. */
export function languageCode(entry: string): Result<string, UnreadLanguage> {
  // en-US, en_US and sr@latin name the language before the suffix
  const key = (entry.toLowerCase().split(/[-_@]/)[0] ?? "").trim();
  const code = codeOf(key);
  if (code === undefined) {
    const use = BY_B.get(key);
    return err(use === undefined ? { entry, why: "no_code" } : { entry, why: "bibliographic_code", use });
  }
  return PLACEHOLDERS.has(code) ? err({ entry, why: "placeholder", code }) : ok(code);
}
