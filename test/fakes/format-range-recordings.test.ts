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

/** The status and headers of one record target's recording, the status as text under `status`. */
function headersOf(write: WriteTarget | undefined): Record<string, string> {
  if (!write) throw new Error("no such record target");
  const text = readFileSync(join(FIXTURES, `${writeRecordingName(write)}.json`), "utf8");
  const recording = StoredAnswer.parse(JSON.parse(text));
  return { status: String(recording.status), ...recording.headers };
}

describe("Book 10's PDF without a Range header (#712)", () => {
  const head = headersOf(FORMAT_RANGE_TARGETS.find((write) => write.method === "HEAD"));
  const first = headersOf(FORMAT_RANGE_TARGETS.find((write) => write.range === "bytes=0-1023"));

  it("is a 200 of the whole served file that offers byte ranges", () => {
    expect([head["status"], head["content-length"], head["accept-ranges"]]).toEqual(["200", "1979583", "bytes"]);
  });

  it("carries the version the range answers carry, and no Last-Modified", () => {
    expect(head["etag"]).toBe(first["etag"]);
    expect(head["last-modified"]).toBeUndefined();
  });
});
