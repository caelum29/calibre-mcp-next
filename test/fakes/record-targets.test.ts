// Every record target has its recording under test/fixtures/content-server/, and every recording
// has its target (ADR-0015): a target added in a cloud session, where nothing can be recorded, is
// either recorded on the Mac or listed on PENDING_RECORDINGS with the issue that needs it.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CHALLENGE_TAGS,
  CHALLENGE_TARGETS,
  CUSTOM_DATE_TARGETS,
  OPEN_TARGETS,
  parseRecordArgs,
  PENDING_RECORDINGS,
  recordingProblems,
  recordPlan,
  WRITE_SERVER_FLAGS,
  WRITE_TARGETS,
  writeRecordingName,
  writeSessions,
  type WriteTarget,
} from "./record-targets.js";

// The names the recorder gave the real recordings of /ajax/library-info: an independent source.
const LIBRARY_INFO = "ajax-library-info-a7e065ff.json";
const targets = { open: ["/ajax/library-info"], challenge: [], tags: [] };

describe("recordingProblems", () => {
  it("names a target with no recording that is not pending", () => {
    const problems = recordingProblems({ targets, pending: [], files: [] });
    expect(problems).toEqual([expect.objectContaining({ kind: "missing", file: LIBRARY_INFO })]);
    expect(problems[0]?.message).toContain("/ajax/library-info");
    expect(problems[0]?.message).toContain("pnpm record:fixtures");
    expect(problems[0]?.message).toContain("PENDING_RECORDINGS");
    expect(problems[0]?.message).toMatch(/^target \/ajax\/library-info has no recording/);
  });

  it("names a pending entry that says GET as a plain target", () => {
    const pending = [{ target: "/ajax/gone", method: "GET", issue: "#55" }];
    const problems = recordingProblems({ targets, pending, files: [LIBRARY_INFO] });
    expect(problems[0]?.message).toMatch(/^target \/ajax\/gone is on PENDING_RECORDINGS/);
  });

  it("accepts a pending target with no recording", () => {
    const pending = [{ target: "/ajax/library-info", issue: "#55" }];
    expect(recordingProblems({ targets, pending, files: [] })).toEqual([]);
  });

  it("asks to take a pending target off the list once its recording exists", () => {
    const pending = [{ target: "/ajax/library-info", issue: "#55" }];
    const problems = recordingProblems({ targets, pending, files: [LIBRARY_INFO] });
    expect(problems).toEqual([expect.objectContaining({ kind: "no-longer-pending", file: LIBRARY_INFO })]);
    expect(problems[0]?.message).toContain("remove it from PENDING_RECORDINGS");
  });

  it("names a pending entry whose target is no longer recorded", () => {
    const pending = [{ target: "/ajax/gone", issue: "#55" }];
    const problems = recordingProblems({ targets, pending, files: [LIBRARY_INFO] });
    expect(problems).toEqual([expect.objectContaining({ kind: "unknown-pending" })]);
    expect(problems[0]?.message).toContain("/ajax/gone");
  });

  it("names a fixture file that no target produces", () => {
    const files = [LIBRARY_INFO, "ajax-gone-0000abcd.json"];
    const problems = recordingProblems({ targets, pending: [], files });
    expect(problems).toEqual([expect.objectContaining({ kind: "stale", file: "ajax-gone-0000abcd.json" })]);
  });

  it("expects a challenge target once per login tag", () => {
    const challengeOnly = { open: [], challenge: ["/ajax/library-info"], tags: ["digest", "basic"] };
    const problems = recordingProblems({ targets: challengeOnly, pending: [], files: [] });
    expect(problems.map(({ kind, file }) => ({ kind, file }))).toEqual([
      { kind: "missing", file: `digest--${LIBRARY_INFO}` },
      { kind: "missing", file: `basic--${LIBRARY_INFO}` },
    ]);
  });
});

// ADR-0025: the recorder sends each write target to its own Content Server.
describe("recordingProblems for write targets", () => {
  const probe = {
    method: "POST",
    target: "/cdb/set-fields/3/test-library",
    body: { json: { changes: { tags: ["probe"] } } },
  };
  const writes = { open: [], challenge: [], tags: [], write: [probe] };

  it("names a write target that has neither a recording nor a pending entry", () => {
    const problems = recordingProblems({ targets: writes, pending: [], files: [] });
    expect(problems).toEqual([expect.objectContaining({ kind: "missing" })]);
    expect(problems[0]?.file).toMatch(/^post-cdb-set-fields-3-test-library-[0-9a-f]{8}\.json$/);
    expect(problems[0]?.message).toContain("POST /cdb/set-fields/3/test-library");
  });

  it("accepts a write target pending with its body", () => {
    const pending = [{ ...probe, issue: "#31" }];
    expect(recordingProblems({ targets: writes, pending, files: [] })).toEqual([]);
  });

  it("does not take a pending entry with another body for the write target", () => {
    const pending = [{ ...probe, body: { json: { changes: { tags: ["x"] } } }, issue: "#31" }];
    const problems = recordingProblems({ targets: writes, pending, files: [] });
    expect(problems.map(({ kind }) => kind)).toEqual(["missing", "unknown-pending"]);
  });

  it("accepts the recording the recorder names for the write target", () => {
    const files = [`${writeRecordingName(probe)}.json`];
    expect(recordingProblems({ targets: writes, pending: [], files })).toEqual([]);
  });

  it("does not take a pending entry with another method for the write target", () => {
    const pending = [{ ...probe, method: "PUT", issue: "#31" }];
    const problems = recordingProblems({ targets: writes, pending, files: [] });
    expect(problems.map(({ kind }) => kind)).toEqual(["missing", "unknown-pending"]);
  });

  it("names the method, target and body of a pending write that matches no write target", () => {
    const pending = [{ ...probe, issue: "#31" }];
    const problems = recordingProblems({ targets: { ...writes, write: [] }, pending, files: [] });
    // the body hash is sha-256 of {"changes":{"tags":["probe"]}}, from `shasum -a 256`
    expect(problems[0]?.message).toContain(
      "write target POST /cdb/set-fields/3/test-library (body sha-256 bdb1ce08c771)",
    );
  });

  it("names a write without a body by its method and target alone", () => {
    const bare = { method: "POST", target: "/cdb/cmd/list/0" };
    const problems = recordingProblems({ targets: { ...writes, write: [bare] }, pending: [], files: [] });
    expect(problems[0]?.message).toMatch(/^write target POST \/cdb\/cmd\/list\/0 has no recording/);
  });

  it("names a challenge target by its login tag", () => {
    const challengeOnly = { open: [], challenge: ["/ajax/library-info"], tags: ["digest"] };
    const problems = recordingProblems({ targets: challengeOnly, pending: [], files: [] });
    expect(problems[0]?.message).toMatch(/^digest challenge target \/ajax\/library-info has no recording/);
  });

  it("does not take a pending entry tagged with a login scheme for an open target", () => {
    const pending = [{ target: "/ajax/library-info", tag: "digest", issue: "#55" }];
    const problems = recordingProblems({ targets, pending, files: [] });
    expect(problems.map(({ kind }) => kind)).toEqual(["missing", "unknown-pending"]);
  });

  // the file name leaves the server out, so the second recording would overwrite the first
  it("names two write targets that would record to the same file", () => {
    const refused = { ...probe, server: "read-only" as const };
    const files = [`${writeRecordingName(probe)}.json`];
    const problems = recordingProblems({ targets: { ...writes, write: [probe, refused] }, pending: [], files });
    expect(problems.map(({ kind, file }) => ({ kind, file }))).toEqual([{ kind: "duplicate", file: files[0] }]);
    expect(problems[0]?.message).toContain("POST /cdb/set-fields/3/test-library on the read-only server");
    expect(problems[0]?.message).toContain("another target in test/fakes/record-targets.ts");
  });

  // #223: the Write access probe is one request whose answer depends on the server
  it("records the same request on two servers to two files when both are tagged by server", () => {
    const allowed: WriteTarget = {
      method: "POST",
      target: "/cdb/cmd/set_metadata/999?library_id=test-library",
      taggedByServer: true,
    };
    const refused: WriteTarget = { ...allowed, server: "read-only" };
    const names = [writeRecordingName(allowed), writeRecordingName(refused)];
    expect(names).toEqual([
      expect.stringMatching(/^local-write--post-cdb-cmd-set-metadata-999-library-id-test-library-[0-9a-f]{8}$/),
      expect.stringMatching(/^read-only--post-cdb-cmd-set-metadata-999-library-id-test-library-[0-9a-f]{8}$/),
    ]);
    const files = names.map((name) => `${name}.json`);
    const tagged = { ...writes, write: [allowed, refused] };
    expect(recordingProblems({ targets: tagged, pending: [], files })).toEqual([]);
  });

  it("calls a write recording stale once its target is gone", () => {
    const files = [`${writeRecordingName(probe)}.json`];
    const problems = recordingProblems({ targets: { ...writes, write: [] }, pending: [], files });
    expect(problems.map(({ kind }) => kind)).toEqual(["stale"]);
  });
});

const write = (target: string, server?: WriteTarget["server"]): WriteTarget =>
  server ? { method: "POST", target, server } : { method: "POST", target };

describe("writeSessions", () => {
  it("groups the write targets by server, each in its first appearance's place, keeping their order", () => {
    const [a, b, c, d] = [write("/a"), write("/b", "read-only"), write("/c"), write("/d", "small-body-limit")];
    expect(writeSessions([a, b, c, d])).toEqual([
      { server: "local-write", flags: WRITE_SERVER_FLAGS["local-write"], writes: [a, c] },
      { server: "read-only", flags: WRITE_SERVER_FLAGS["read-only"], writes: [b] },
      { server: "small-body-limit", flags: WRITE_SERVER_FLAGS["small-body-limit"], writes: [d] },
    ]);
  });

  it("starts no server when there are no write targets", () => {
    expect(writeSessions([])).toEqual([]);
  });
});

describe("the committed recordings", () => {
  it("match the record targets one to one, apart from the pending ones", () => {
    const dir = join(import.meta.dirname, "..", "fixtures", "content-server");
    const files = readdirSync(dir).filter((file) => file.endsWith(".json"));
    const targets = { open: OPEN_TARGETS, challenge: CHALLENGE_TARGETS, tags: CHALLENGE_TAGS, write: WRITE_TARGETS };
    const problems = recordingProblems({ targets, pending: PENDING_RECORDINGS, files });
    expect(problems.map(({ message }) => message)).toEqual([]);
  });
});

// #435: `pnpm record:fixtures --only <substring>` records the targets whose file name contains it.
describe("recordPlan", () => {
  const LIBRARY_INFO_TARGET = "/ajax/library-info";
  const SEARCH = "/ajax/search/test-library?query=x&num=20";
  const reads = { open: [LIBRARY_INFO_TARGET, SEARCH], challenge: [LIBRARY_INFO_TARGET], tags: ["digest", "basic"] };
  const [a, b, refused] = [write("/a"), write("/b"), write("/r", "read-only")];
  const all = { ...reads, write: [a, b, refused] };

  it("records every target and saves every write when no substring is given, as before #435", () => {
    expect(recordPlan(all, [])).toEqual({
      reads: [
        { target: LIBRARY_INFO_TARGET },
        { target: SEARCH },
        { target: LIBRARY_INFO_TARGET, tag: "digest" },
        { target: LIBRARY_INFO_TARGET, tag: "basic" },
      ],
      sessions: writeSessions([a, b, refused]).map((session) => ({ ...session, save: session.writes })),
      unmatched: [],
    });
  });

  it("selects the challenge targets whose recording name contains the substring", () => {
    expect(recordPlan(all, ["digest--"])).toEqual({
      reads: [{ target: LIBRARY_INFO_TARGET, tag: "digest" }],
      sessions: [],
      unmatched: [],
    });
  });

  it("selects an open target by its recording name, not by its URL", () => {
    expect(recordPlan(all, ["ajax-search-test-library-query-x"]).reads).toEqual([{ target: SEARCH }]);
    expect(recordPlan(all, ["query=x"]).reads).toEqual([]);
  });

  it("matches case-sensitively", () => {
    expect(recordPlan(all, ["Library-Info"])).toEqual({ reads: [], sessions: [], unmatched: ["Library-Info"] });
  });

  it("sends every write of a selected write's session and saves only the selected one", () => {
    expect(recordPlan(all, ["post-b-"])).toEqual({
      reads: [],
      sessions: [{ server: "local-write", flags: WRITE_SERVER_FLAGS["local-write"], writes: [a, b], save: [b] }],
      unmatched: [],
    });
  });

  it("records the union of two substrings", () => {
    const plan = recordPlan(all, ["basic--", "post-r-"]);
    expect(plan).toEqual({
      reads: [{ target: LIBRARY_INFO_TARGET, tag: "basic" }],
      sessions: [{ server: "read-only", flags: WRITE_SERVER_FLAGS["read-only"], writes: [refused], save: [refused] }],
      unmatched: [],
    });
  });

  it("saves a write once when two substrings select it", () => {
    expect(recordPlan(all, ["post-a-", "post-"]).sessions.map(({ save }) => save)).toEqual([[a, b], [refused]]);
  });

  it("starts no write session for targets without writes", () => {
    expect(recordPlan(reads, []).sessions).toEqual([]);
  });

  it("names each substring that matches no target, in the order given", () => {
    expect(recordPlan(all, ["nope", "post-a-", "zzz"]).unmatched).toEqual(["nope", "zzz"]);
  });

  // Q1 (a): Book 13 read back alone shows the date only after the write before it in its session
  it("brings the whole session of the custom date read-back and saves only its file", () => {
    const [, readBack] = CUSTOM_DATE_TARGETS;
    if (!readBack) throw new Error("CUSTOM_DATE_TARGETS lost its read-back");
    const targets = { open: OPEN_TARGETS, challenge: CHALLENGE_TARGETS, tags: CHALLENGE_TAGS, write: WRITE_TARGETS };
    const [localWrite] = writeSessions(WRITE_TARGETS);
    expect(recordPlan(targets, [writeRecordingName(readBack)])).toEqual({
      reads: [],
      sessions: [{ ...localWrite, save: [readBack] }],
      unmatched: [],
    });
  });
});

describe("parseRecordArgs", () => {
  it("takes no arguments as no selection", () => {
    expect(parseRecordArgs([])).toEqual({ only: [] });
  });

  it("takes --only more than once, in either form", () => {
    expect(parseRecordArgs(["--only", "digest--", "--only=post-"])).toEqual({ only: ["digest--", "post-"] });
  });

  it.each([[["--onyl", "x"]], [["x"]], [["--only"]]])("refuses %j with the usage line", (argv) => {
    const parsed = parseRecordArgs(argv);
    expect(parsed).toEqual({ error: expect.stringContaining("usage: pnpm record:fixtures [--only <substring>]...") });
  });

  it("names the unknown option", () => {
    expect(parseRecordArgs(["--onyl", "x"])).toEqual({ error: expect.stringContaining("--onyl") });
  });
});
