// Calibre's Notes (#181): the `notes` command's `search` (module version 0, Calibre 9.18+) and the
// `/get-note-from-item-val` route (Calibre 7.0+) for one item's whole Note, and what each answers.
// Shapes as #177 recorded them on Calibre 9.20 (docs/test-library.md), the 404s from `srv/content.py`.
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import { noteMarkdown } from "../../domain/notes/note-html.js";
import { NOTES_SINCE, noteExcerpt, type ItemNote, type Note, type NoteRef } from "../../domain/notes/note.js";
import { cdbRequest, readCdbAnswer, type CdbCommand } from "./cdb-command.js";
import type { Answer, TransportRequest } from "./http/transport.js";

const NOTES: CdbCommand = { name: "notes", version: 0, since: NOTES_SINCE };

/** The POST of one Note search across every Category (Calibre's third argument, the field, is null). */
export function notesSearchRequest(libraryId: string, query: string): TransportRequest {
  return cdbRequest(libraryId, NOTES, ["search", query, null]);
}

/** The Notes Calibre found, each its excerpt, or why it found none. */
export function parseNotesAnswer(url: string, query: string, answer: Answer): Result<Note[], ContentServerError> {
  const reply = readCdbAnswer(url, NOTES, answer);
  if (!reply.ok) return reply;
  // The field is always null, so Calibre refuses only the query.
  if (!reply.value.done) {
    return err({ code: "invalid_query", retryable: false, url, query, reason: reply.value.message });
  }
  const notes = hitsOf(reply.value.value);
  return notes ? ok(notes) : err({ code: "bad_response", retryable: false, url, status: answer.status });
}

/** One hit's three parts, unchecked. */
const isHit = (value: unknown): value is [unknown, unknown, unknown] => Array.isArray(value) && value.length === 3;

/** `[[<field>, <item>, <excerpt>], …]`; undefined for any other shape. */
function hitsOf(value: unknown): Note[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const notes: Note[] = [];
  for (const hit of value) {
    if (!isHit(hit)) return undefined;
    const [category, item, text] = hit;
    if (typeof category !== "string" || typeof item !== "string" || typeof text !== "string") return undefined;
    notes.push(noteExcerpt(category, item, text));
  }
  return notes;
}

/** The GET of one item's Note: the Category and item are path segments, so each is encoded. */
export function noteTarget(libraryId: string, ref: NoteRef): string {
  const parts = [ref.category, ref.item, libraryId].map((part) => encodeURIComponent(part));
  return `/get-note-from-item-val/${parts.join("/")}`;
}

/** Calibre's 404 text for an item the Category does not have, and for a Category without Notes. */
const NO_ITEM = /^Item '.*' not found$/s;
const NO_NOTES = /^The field '.*' does not support notes$/s;

/** What Calibre holds for the item: `{item_id, html}`, `html` empty without a Note; its 404s by their text. */
export function parseNoteAnswer(url: string, ref: NoteRef, answer: Answer): Result<ItemNote, ContentServerError> {
  const { status, text } = answer;
  const bad = err<ContentServerError>({ code: "bad_response", retryable: false, url, status });
  if (status === 404) {
    if (NO_ITEM.test(text.trim())) return ok({ found: "no_item" });
    return NO_NOTES.test(text.trim()) ? ok({ found: "no_notes_in_category" }) : bad;
  }
  const html = status === 200 ? htmlOf(text) : undefined;
  if (html === undefined) return bad;
  const whole = noteMarkdown(html);
  return ok(whole === "" ? { found: "no_note" } : { found: "note", note: { ...ref, text: whole, excerpt: false } });
}

/** The `html` of the answer; undefined when the answer has none. */
function htmlOf(text: string): string | undefined {
  try {
    const json: unknown = JSON.parse(text);
    if (typeof json !== "object" || json === null || !("html" in json)) return undefined;
    return typeof json.html === "string" ? json.html : undefined;
  } catch {
    return undefined;
  }
}
