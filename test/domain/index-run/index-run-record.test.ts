// What the Server log keeps of a run over an Index.
import { describe, expect, it } from "vitest";
import { indexBookFailed, indexRunEnded } from "../../../src/domain/index-run/index-run-record.js";
import type { BookFailure } from "../../../src/domain/index-run/index-run.js";

const scan = { code: "no_text_layer", retryable: false, format: "pdf", reason: "a scan" } as const;

describe("the records of a run", () => {
  it("counts the skipped Books, and has a code only for a run that stopped", () => {
    const run = { libraryId: "L", added: 2, skipped: [{ bookId: 7, error: scan }], remaining: 3 };
    const counts = { libraryId: "L", added: 2, skipped: 1, remaining: 3, durationMs: 40 };
    expect(indexRunEnded(run, 40)).toStrictEqual(counts);
    const withoutFigures = [{ bookId: 8, error: scan }];
    expect(indexRunEnded({ ...run, withoutFigures }, 40)).toStrictEqual({ ...counts, withoutFigures: 1 });
    expect(indexRunEnded({ ...run, stopped: { code: "cancelled" } }, 40)).toStrictEqual({
      ...counts,
      stopped: "cancelled",
    });
  });

  it.each<[BookFailure, string]>([
    [scan, "book"],
    [{ code: "models_missing", paths: ["/models/x"] }, "unclear"],
    [{ code: "models_unusable", path: "/models/x", reason: "no such input" }, "unclear"],
  ])("names a failed Book by its id, with the cause of $code", (error, cause) => {
    expect(indexBookFailed("L", { bookId: 7, error })).toEqual({
      libraryId: "L",
      bookId: 7,
      errorCode: error.code,
      cause,
    });
  });
});
