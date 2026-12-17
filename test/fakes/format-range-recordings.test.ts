// What the probe of #712 recorded of Book 10's PDF beyond the byte ranges the contract reads: the answer
// without a Range header, recorded as a HEAD so the 2 MB file stays out of the repository
// (docs/test-library.md, "Byte ranges of a Format").
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { FORMAT_RANGE_TARGETS } from "./record-targets/book-files.js";
import { writeRecordingName, type WriteTarget } from "./record-targets.js";

const FIXTURES = join(import.meta.dirname, "..", "fixtures", "content-server");

/** The parts of a recording these tests read. */
const StoredAnswer = z.looseObject({ status: z.number(), headers: z.record(z.string(), z.string()) });

/** The status and headers of one record target's recording. */
function answerOf(write: WriteTarget | undefined): z.infer<typeof StoredAnswer> {
  if (!write) throw new Error("no such record target");
  return StoredAnswer.parse(JSON.parse(readFileSync(join(FIXTURES, `${writeRecordingName(write)}.json`), "utf8")));
}

describe("Book 10's PDF without a Range header (#712)", () => {
  const head = answerOf(FORMAT_RANGE_TARGETS.find((write) => write.method === "HEAD"));
  const first = answerOf(FORMAT_RANGE_TARGETS.find((write) => write.range === "bytes=0-1023"));

  it("is a 200 of the whole served file that offers byte ranges", () => {
    expect([head.status, head.headers["content-length"], head.headers["accept-ranges"]]).toEqual([
      200,
      "1979583",
      "bytes",
    ]);
  });

  it("carries the version the range answers carry, and no Last-Modified", () => {
    expect(head.headers["etag"]).toBe(first.headers["etag"]);
    expect(head.headers["last-modified"]).toBeUndefined();
  });
});
