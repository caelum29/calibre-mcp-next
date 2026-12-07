// Reads the Data files out of Calibre's `/interface-data/book-metadata/<id>` JSON (#183), which
// `/ajax/book` leaves out. Undefined when the body does not have that shape.
import type { DataFile } from "../../domain/book/book-files.js";
import type { JsonObject } from "../../domain/kernel/json.js";

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Calibre names a Data file by its path inside the Book's folder, under `data/` (#177).
const DATA_FOLDER = "data/";

/**
 * The Data files of `/interface-data/book-metadata`: `data_files` maps each path to its `size` and
 * `mtime_ns`, and is absent for a Book without any. Undefined when the answer has another shape.
 */
export function parseDataFiles(json: unknown): DataFile[] | undefined {
  if (!isRecord(json)) return undefined;
  const listed = json["data_files"];
  if (listed === undefined) return [];
  if (!isRecord(listed)) return undefined;
  const files: DataFile[] = [];
  for (const [path, facts] of Object.entries(listed)) {
    const size = isRecord(facts) ? facts["size"] : undefined;
    if (typeof size !== "number") return undefined;
    files.push({ name: path.startsWith(DATA_FOLDER) ? path.slice(DATA_FOLDER.length) : path, size });
  }
  return files;
}
