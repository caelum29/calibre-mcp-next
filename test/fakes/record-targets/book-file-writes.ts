// Record targets of the steps a Book merge takes besides Fields and the trash (#489, ADR-0043): a Format
// added through set-fields `added_formats`, a Data file added through `/data-files/upload` and read
// through `/data-files/get`, and a missing cover set through set-fields `cover`, each with its refusal.
import type { JsonObject } from "../../../src/domain/kernel/json.js";
import { LIBRARY, readWithoutWriteAccess, type WriteTarget } from "./shared.js";
import { PROBE_EPUB } from "./writes.js";

/** The Data file a merge copies: Calibre stores it as given (39 bytes). */
export const ERRATA_COPY: Uint8Array<ArrayBuffer> = new TextEncoder().encode(
  "Errata copied to this Book by a merge.\n",
);

/** A 1x1 PNG (70 bytes): set-fields takes a cover only as JPEG or PNG. */
export const COVER_PNG: Uint8Array<ArrayBuffer> = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "base64",
  ),
);

/** The name GUI merges give a Data file whose name the Target Book already has: a folder of its own. */
export const RENAMED_ERRATA = "merge conflict/errata.txt";

/** A file as set-fields and `/data-files/upload` take it: a base64 data URL. */
const dataUrl = (bytes: Uint8Array, mimeType = "application/octet-stream"): string =>
  `data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`;

const setFields = (id: number, changes: JsonObject): WriteTarget => ({
  method: "POST",
  target: `/cdb/set-fields/${id}/${LIBRARY}`,
  body: { json: { changes, loaded_book_ids: [id] } },
});

/** The probe EPUB added to Book `id` as its EPUB Format. */
const addEpub = (id: number): WriteTarget =>
  setFields(id, { added_formats: [{ ext: "epub", data_url: dataUrl(PROBE_EPUB) }] });

const upload = (id: number, name: string, bytes: Uint8Array): WriteTarget => ({
  method: "POST",
  target: `/data-files/upload/${id}/${LIBRARY}`,
  body: { json: [{ name, data_url: dataUrl(bytes) }] },
});

const setCover = (id: number): WriteTarget => setFields(id, { cover: dataUrl(COVER_PNG, "image/png") });

/** `/data-files/get` names the file by its path in the Book's folder, as one path segment. */
const dataFileGet = (id: number, name: string): string =>
  `/data-files/get/${id}/${encodeURIComponent(`data/${name}`)}/${LIBRARY}`;

/** Book 12's Data file read, and one it does not have, where Calibre refuses writes: a GET needs none. */
export const DATA_FILE_READ_TARGETS: readonly WriteTarget[] = [
  readWithoutWriteAccess(dataFileGet(12, "errata.txt")),
  readWithoutWriteAccess(dataFileGet(12, "nope.txt")),
];

/**
 * The merge steps on the local-write story, after every other write of it: the probe EPUB added to
 * Book 10 (PDF only) and to Book 3 (an EPUB already, replaced), a Data file added to Book 21 (none),
 * the same name to Book 12 (`errata.txt` already, overwritten) and into a folder of Book 12's data, and
 * a cover set on Book 9 (none), read back with `cover:true`. Then the refusals and the 413s.
 */
export const BOOK_FILE_WRITE_TARGETS: readonly WriteTarget[] = [
  addEpub(10),
  addEpub(3),
  upload(21, "errata.txt", ERRATA_COPY),
  upload(12, "errata.txt", ERRATA_COPY),
  upload(12, RENAMED_ERRATA, ERRATA_COPY),
  setCover(9),
  { method: "GET", target: `/ajax/search/${LIBRARY}?query=${encodeURIComponent("id:9 and cover:true")}&num=0` },
  // refused: other Books than the Committed writes, as a recording is named by its request alone
  { ...addEpub(21), server: "read-only" },
  { ...upload(8, "errata.txt", ERRATA_COPY), server: "read-only" },
  { ...setCover(4), server: "read-only" },
  // over the 1048-byte limit: the probe EPUB is 7.4 KB in base64
  { ...addEpub(9), server: "small-body-limit" },
  { ...upload(9, "write-probe.epub", PROBE_EPUB), server: "small-body-limit" },
];
