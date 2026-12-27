// Use-case seam: the Metadata checks ported from the Old server over FakeContentServer (#458): which
// Books each check lists, series_gaps once per series, and its warning on a narrowed run.
import { describe, expect, it } from "vitest";
import { checkMetadata, type CheckMetadataRequest } from "../../src/app/check-metadata.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import type { MetadataCheckRun } from "../../src/domain/curation/check-run.js";
import type { MetadataCheck, MetadataIssue } from "../../src/domain/curation/metadata-check.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { fieldShelf, NEW_CHECKS } from "../fakes/field-shelf.js";
import { ManualClock } from "../fakes/manual-clock.js";

async function run(request: Partial<CheckMetadataRequest> = {}): Promise<MetadataCheckRun> {
  const { server } = fieldShelf();
  const ports = {
    server,
    libraries: createLibraryResolver({ server }),
    extractor: new FakeTextExtractor(),
    clock: new ManualClock(),
    settings: { writeEnabled: true },
  };
  const result = await checkMetadata(ports, { limit: 50, checks: NEW_CHECKS, ...request });
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

const booksUnder = (issues: readonly MetadataIssue[], check: MetadataCheck): number[] =>
  issues.flatMap((issue) => (issue.check === check ? [issue.bookId] : []));
const gapMessages = ({ issues }: MetadataCheckRun): string[] =>
  issues.flatMap((issue) => (issue.check === "series_gaps" ? [issue.message] : []));

describe("checkMetadata: the checks ported from the Old server", () => {
  it("lists each Book under the check it fails, with the counts over the run", async () => {
    const { issues, counts } = await run();
    expect(booksUnder(issues, "missing_metadata")).toEqual([301]);
    expect(booksUnder(issues, "raw_filename_title")).toEqual([302]);
    expect(booksUnder(issues, "authors_suspect")).toEqual([303]);
    expect(booksUnder(issues, "author_sort_mismatch")).toEqual([304]);
    expect(booksUnder(issues, "series_gaps")).toEqual([305]);
    expect(counts).toEqual(NEW_CHECKS.map((check) => ({ check, count: 1 })));
  });

  it("lists series_gaps once per series and does not warn on a whole-Library run", async () => {
    expect(gapMessages(await run())).toEqual(['Series "Dune": missing index 2.']);
  });

  it.each([
    ["a query", { query: "series:dune" }],
    ["book_ids", { bookIds: [306, 305] }],
  ])("warns on a run narrowed by %s that the gap may be a Book outside it", async (_by, selection) => {
    const [message] = gapMessages(await run(selection));
    expect(message).toBe(
      'Series "Dune": missing index 2. This run checks only some Books, so a missing number may be a Book outside it.',
    );
  });

  it("keeps the warning on the next page of a narrowed run", async () => {
    const checks = ["series_gaps" as const, "authors_suspect" as const];
    const first = await run({ bookIds: [303, 305, 306], checks, limit: 1 });
    const next = await run({ cursor: first.nextCursor ?? "", checks: undefined, limit: 1 });
    expect(gapMessages(next)).toEqual([expect.stringContaining("outside it")]);
  });
});
