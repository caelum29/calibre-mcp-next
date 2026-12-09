// Record targets of the Notes capability: Calibre's `notes` command and one item's Note.
import { command, LIBRARY, onBothServers, q, readWithoutWriteAccess, type WriteTarget } from "./shared.js";

const NOTES = `/cdb/cmd/notes/0?library_id=${LIBRARY}`;

/**
 * The Notes of the Test library (#177). The `notes` module is not `readonly`, so Calibre refuses it
 * without write access even to search; a Note of one item is read where writes are refused.
 */
export const NOTE_TARGETS: readonly WriteTarget[] = [
  command(NOTES, "list"),
  // `search <query> <field>`: the field, item name and text of each matching Note
  ...onBothServers(command(NOTES, "search", "regency", null)),
  command(NOTES, "search", '"regency', null),
  readWithoutWriteAccess(`/get-note-from-item-val/authors/${q("Jane Austen")}/${LIBRARY}`),
  readWithoutWriteAccess(`/get-note-from-item-val/tags/Detective/${LIBRARY}`),
  readWithoutWriteAccess(`/get-note-from-item-val/authors/${q("Charles Dickens")}/${LIBRARY}`),
  readWithoutWriteAccess(`/get-note-from-item-val/authors/Nobody/${LIBRARY}`),
];
