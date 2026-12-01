// A languages entry as the ISO 639-3 code Calibre stores (#283), read by Calibre's rules: a 2-letter
// code, a 3-letter code or an English name, any case, a region or @ suffix cut. An entry Calibre would
// drop is refused instead, so a typo never shortens the list unseen. Pure, over iso-639.generated.ts.
import type { Result } from "../kernel/result.js";

/** Why Calibre would drop a languages entry: no code, a placeholder code, or a 639-2/B code. */
export type UnreadLanguage =
  | { entry: string; why: "no_code" }
  | { entry: string; why: "placeholder"; code: string }
  | { entry: string; why: "bibliographic_code"; use: string };

/** The ISO 639-3 code Calibre stores for `entry`, or why Calibre would drop it. */
export function languageCode(entry: string): Result<string, UnreadLanguage> {
  throw new Error(`not implemented: languageCode(${entry})`);
}
