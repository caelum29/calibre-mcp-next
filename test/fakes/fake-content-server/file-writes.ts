// The file steps of a Book merge on FakeContentServer's write port (#489): a Format added to a Book, replacing
// one it has, and a Data file added, overwriting one of the same name, as Calibre 9.20 did in the #489 probe.
// A Format moves the Book's lastModified; a Data file does not.
import type { AddDataFileCall, AddFormatCall } from "../../../src/app/ports/content-server.js";
import type { DataFile, FormatSize } from "../../../src/domain/book/book-files.js";
import type { ContentServerError } from "../../../src/domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../../../src/domain/kernel/result.js";
import { WritesPart } from "./writes.js";

/** `addFormat` and `addDataFile`. */
export class FileWritesPart extends WritesPart {
  /** Every `addFormat` call, in order. */
  readonly formatUploads: { libraryId: string; bookId: number; format: string }[] = [];
  /** Every `addDataFile` call, in order. */
  readonly dataFileUploads: { libraryId: string; bookId: number; name: string }[] = [];

  addFormat(call: AddFormatCall): Promise<Result<FormatSize[], ContentServerError>> {
    const { libraryId, bookId } = call;
    const format = call.format.toUpperCase();
    this.formatUploads.push({ libraryId, bookId, format });
    const { now, after } = this.takePlanned("addFormat");
    if (now) return Promise.resolve(err(now));
    const book = this.#heldBook(libraryId, bookId);
    if (!book) return Promise.resolve(this.notFound());
    this.storeFormat({ ...call, format });
    if (!book.formats.includes(format)) book.formats = [...book.formats, format];
    this.touch(libraryId, bookId);
    if (after) return Promise.resolve(err(after));
    // set-fields answers with the sizes alone
    return Promise.resolve(
      ok(this.formatSizes(libraryId, bookId).map(({ format: name, size }) => ({ format: name, size }))),
    );
  }

  addDataFile(call: AddDataFileCall): Promise<Result<DataFile[], ContentServerError>> {
    const { libraryId, bookId, name } = call;
    this.dataFileUploads.push({ libraryId, bookId, name });
    const { now, after } = this.takePlanned("addDataFile");
    if (now) return Promise.resolve(err(now));
    if (!this.#heldBook(libraryId, bookId)) return Promise.resolve(this.notFound());
    const files = this.storeDataFile(call);
    return Promise.resolve(after ? err(after) : ok(files));
  }

  /** The Book the fake holds under this id in a Library it serves. */
  #heldBook(libraryId: string, bookId: number) {
    if (!this.serves(libraryId)) return undefined;
    return this.books.get(libraryId)?.find((book) => book.id === bookId);
  }
}
