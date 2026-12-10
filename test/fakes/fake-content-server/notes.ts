// The Notes part of FakeContentServer: the Notes of Category items, searched or read one by one (ADR-0046).
import type { ContentServerError } from "../../../src/domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../../../src/domain/kernel/result.js";
import type { ItemNote, Note, NoteRef } from "../../../src/domain/notes/note.js";
import { AnnotationsPart, type AnnotationsOptions } from "./annotations.js";
import { mapOf } from "./state.js";

/** A Category item the fake's Note calls find: its whole Note, "" without one, and its search excerpt. */
export interface FakeNote extends NoteRef {
  text: string;
  excerpt?: string;
}

/** The options of the Notes part. */
export interface NotesOptions extends AnnotationsOptions {
  /**
   * The Category items per Library ID that a Note call can find (#181), each with its whole Note as plain
   * text, "" for an item without one. A search finds the items whose name and Note hold every word of the
   * query, in any case, and gives `excerpt` as the hit's text, the whole Note when absent.
   */
  notes?: Record<string, FakeNote[]>;
}

/** The Categories that take Notes in Calibre 9.20, besides a custom column (`#shelf`). */
const NOTE_CATEGORIES = new Set(["authors", "languages", "publisher", "series", "tags"]);

/** `notes` and `note`. */
export class NotesPart extends AnnotationsPart {
  readonly #notes: Map<string, FakeNote[]>;
  #notesFailure: ContentServerError | undefined;
  #noteFailure: ContentServerError | undefined;
  /** Every Note search and every one-item Note call, in order. */
  readonly noteCalls: ({ libraryId: string } & ({ query: string } | NoteRef))[] = [];

  constructor(options: NotesOptions = {}) {
    super(options);
    this.#notes = mapOf(options.notes);
  }

  /** Make only the Note search fail, as an older Calibre without the `notes` command does. */
  failNotesWith(error: ContentServerError): void {
    this.#notesFailure = error;
  }

  /** Make only one item's Note fail, as a request that times out does. */
  failNoteWith(error: ContentServerError): void {
    this.#noteFailure = error;
  }

  override recover(): void {
    super.recover();
    this.#notesFailure = undefined;
    this.#noteFailure = undefined;
  }

  notes(libraryId: string, query: string): Promise<Result<Note[], ContentServerError>> {
    this.noteCalls.push({ libraryId, query });
    // The `notes` command is not `readonly`, so it is refused as `annotations` is (#177).
    const refused = this.refuseCommand(libraryId, query, this.#notesFailure);
    if (refused) return Promise.resolve(refused);
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const found = (this.#notes.get(libraryId) ?? []).filter((n) => {
      const searchable = `${n.item}\n${n.text}`.toLowerCase();
      return n.text !== "" && words.every((word) => searchable.includes(word));
    });
    return Promise.resolve(
      ok(found.map(({ category, item, text, excerpt }) => ({ category, item, text: excerpt ?? text, excerpt: true }))),
    );
  }

  note(libraryId: string, ref: NoteRef): Promise<Result<ItemNote, ContentServerError>> {
    this.noteCalls.push({ libraryId, ...ref });
    const failure = this.failure ?? this.#noteFailure;
    if (failure) return Promise.resolve(err(failure));
    if (!this.serves(libraryId)) return Promise.resolve(this.notFound());
    if (!NOTE_CATEGORIES.has(ref.category) && !ref.category.startsWith("#")) {
      return Promise.resolve(ok({ found: "no_notes_in_category" }));
    }
    // Calibre matches the item in any case.
    const held = (this.#notes.get(libraryId) ?? []).find(
      (n) => n.category === ref.category && n.item.toLowerCase() === ref.item.toLowerCase(),
    );
    if (!held) return Promise.resolve(ok({ found: "no_item" }));
    return Promise.resolve(
      ok(
        held.text === "" ? { found: "no_note" } : { found: "note", note: { ...ref, text: held.text, excerpt: false } },
      ),
    );
  }
}
