// Domain seam (#576): what settleAddedBook writes on a Book Calibre just added when its folders are
// tags: the Book's own tags stay, and a failed spelling lookup costs only the tags.
import { describe, expect, it } from "vitest";
import type { Book } from "../../../src/domain/book/book.js";
import type { FileProbe } from "../../../src/domain/book/file-probe.js";
import type { ContentServerError } from "../../../src/domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../../../src/domain/kernel/result.js";
import { formatAddBooks } from "../../../src/domain/write/add-books.js";
import { settleAddedBook, type AddedBookCalls } from "../../../src/domain/write/added-book.js";
import { describeFolderConfirmationRefused } from "../../../src/domain/write/add-preview.js";
import type { FieldChanges } from "../../../src/domain/write/field-values.js";
import { aBook } from "../../fakes/builders.js";

const probe: FileProbe = { title: "Kafka in Action", authors: [] };
const timeout: ContentServerError = { code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 1 };

function library(book: Book | undefined, spelling: Result<string | undefined, ContentServerError> = ok(undefined)) {
  const writes: FieldChanges[] = [];
  const calls: AddedBookCalls = {
    read: () => Promise.resolve(ok(book)),
    write: (_bookId, changes) => {
      writes.push(changes);
      return Promise.resolve(ok(undefined));
    },
    spellingOf: () => Promise.resolve(spelling),
  };
  const settle = (folderTags: string[]) =>
    settleAddedBook(calls, { path: "A/x.pdf", bookId: 7, title: "x", probe, folderTags });
  return { writes, settle };
}

describe("settleAddedBook with folder tags", () => {
  it("keeps the Book's own tags and adds only the ones it lacks, in any case", async () => {
    const { writes, settle } = library(aBook({ id: 7, title: "Good Title", tags: ["kafka", "Go"] }));

    await settle(["Kafka", "Programming"]);

    expect(writes).toEqual([{ tags: ["kafka", "Go", "Programming"] }]);
  });

  it("writes nothing when the Book carries every folder tag", async () => {
    const { writes, settle } = library(aBook({ id: 7, title: "Good Title", tags: ["kafka"] }));

    await settle(["Kafka"]);

    expect(writes).toEqual([]);
  });

  it("still fixes the title when the tag's spelling cannot be read, and says both", async () => {
    const { writes, settle } = library(aBook({ id: 7, title: "kafka-in-action" }), err(timeout));

    const { outcome } = await settle(["A"]);
    const text = formatAddBooks({ libraryId: "lib", files: [outcome] }, (title) => title);

    expect(writes).toEqual([{ title: "Kafka in Action" }]);
    expect(outcome).toMatchObject({ fixed: ["title"], fixFailed: "timeout" });
    expect(text).toContain("this server then set title, but the rest of the fix failed [timeout].");
  });

  it("names every Field it did set beside the failed tags", async () => {
    const { settle } = library(aBook({ id: 7, title: "Good Title" }));
    const { outcome } = await settle([]);
    const partial = { ...outcome, fixed: ["title", "identifiers"], fixFailed: "timeout" as const };

    const text = formatAddBooks({ libraryId: "lib", files: [partial] }, (title) => title);

    expect(text).toContain("this server then set title, identifiers, but the rest of the fix failed [timeout].");
  });

  it("reports a plain added Book when the Library no longer has it", async () => {
    const { writes, settle } = library(undefined);

    const { outcome } = await settle(["A"]);

    expect(outcome).toEqual({ outcome: "added", path: "A/x.pdf", bookId: 7, title: "x", fixed: [] });
    expect(writes).toEqual([]);
  });
});

describe("the refusal of a folder's Confirmation given without tags_from_folders (#576)", () => {
  it("says to give the option as the Preview call did", () => {
    const text = describeFolderConfirmationRefused({ code: "confirmation_invalid", reason: "other_call" });

    expect(text).toContain("Give tags_from_folders as the Preview call did.");
  });
});
