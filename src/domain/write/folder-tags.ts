// The tags a Folder import makes of its folders (ADR-0047, #576): a person who keeps files as
// Programming/Kafka/x.pdf already sorted them. Only folders under the imported one, so a user name or
// the Add root's own path never becomes a tag. Pure.
import { tidyTags } from "./field-edit-rules.js";
import { sameItemName } from "./field-values.js";

/** The tags of a file's parent folders, outermost first, by its path relative to the folder. */
export function folderTags(relativePath: string): string[] {
  const folders = relativePath.split("/").slice(0, -1);
  // macOS may hand a name decomposed (й as и + breve), which would be a second tag beside the typed one;
  // a comma is written as the semicolon set-fields would store, as update tools refuse it instead
  return tidyTags(folders.map((name) => name.normalize("NFC").replaceAll(",", ";")));
}

/** The wanted tags the Book does not carry yet, in any case. */
export const missingTags = (stored: readonly string[], wanted: readonly string[]): string[] =>
  wanted.filter((tag) => !stored.some((own) => sameItemName(own, tag)));
