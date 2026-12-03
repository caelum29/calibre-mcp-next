// The worktree lock behind the session-start and Stop hooks (#264): a second session started in a
// worktree where another one was waiting, switched its branch and left RED files, and the first
// session's Stop hook then asked it to fix them. The lock lists every live session in a worktree.
import { describe, expect, it } from "vitest";
import { liveSessions, lockVerdict } from "../../scripts/lib/worktree-lock.mjs";

const ME = { id: "me", pid: 100, since: "2026-11-30T16:35:00.000Z" };
const OTHER = { id: "other", pid: 200, since: "2026-11-30T16:00:00.000Z" };

const alive =
  (...pids: number[]) =>
  (pid: number) =>
    pids.includes(pid);

const lockText = (...sessions: unknown[]) => JSON.stringify({ sessions });

describe("lockVerdict", () => {
  it("adds this session to an empty worktree, with no one else there", () => {
    expect(lockVerdict(undefined, ME, alive())).toEqual({ lock: { sessions: [ME] }, others: [] });
  });

  it("refreshes this session's own entry and finds no one else", () => {
    const old = { id: "me", pid: 99, since: "2026-11-29T10:00:00.000Z" };
    expect(lockVerdict(lockText(old), ME, alive(99))).toEqual({ lock: { sessions: [ME] }, others: [] });
  });

  it("drops another session whose process is dead", () => {
    expect(lockVerdict(lockText(OTHER), ME, alive())).toEqual({ lock: { sessions: [ME] }, others: [] });
  });

  it("keeps another live session and names it", () => {
    expect(lockVerdict(lockText(OTHER), ME, alive(200))).toEqual({
      lock: { sessions: [OTHER, ME] },
      others: [{ id: "other", since: "2026-11-30T16:00:00.000Z" }],
    });
  });

  it("keeps only the live ones of several other sessions", () => {
    const third = { id: "third", pid: 300, since: "2026-11-30T17:00:00.000Z" };
    expect(lockVerdict(lockText(OTHER, third), ME, alive(300)).others).toEqual([
      { id: "third", since: "2026-11-30T17:00:00.000Z" },
    ]);
  });

  it.each([
    ["text that is not JSON", "{not json"],
    ["JSON without a sessions list", '{"id":"other"}'],
    ["a sessions value that is not a list", '{"sessions":{"id":"other"}}'],
    ["JSON null", "null"],
  ])("replaces %s with this session alone", (_label, text) => {
    expect(lockVerdict(text, ME, alive(200))).toEqual({ lock: { sessions: [ME] }, others: [] });
  });

  it.each([
    ["no id", { pid: 200, since: OTHER.since }],
    ["an id that is not text", { id: 7, pid: 200, since: OTHER.since }],
    ["no pid", { id: "other", since: OTHER.since }],
    ["a pid that is not a whole number", { id: "other", pid: "200", since: OTHER.since }],
    ["a pid below 1", { id: "other", pid: 0, since: OTHER.since }],
    ["no start time", { id: "other", pid: 200 }],
    ["an entry that is not an object", "other"],
    ["a null entry", null],
  ])("drops an entry with %s", (_label, entry) => {
    expect(lockVerdict(lockText(entry), ME, alive(0, 200))).toEqual({ lock: { sessions: [ME] }, others: [] });
  });

  it("keeps a live session listed next to a null entry", () => {
    expect(lockVerdict(lockText(null, OTHER), ME, alive(200)).lock).toEqual({ sessions: [OTHER, ME] });
  });

  // review of #264: /clear and resume start a new session id in the same Claude Code process
  it("drops an entry of an earlier session id in this session's process", () => {
    const earlier = { id: "before-clear", pid: ME.pid, since: "2026-11-30T15:00:00.000Z" };
    expect(lockVerdict(lockText(earlier), ME, alive(ME.pid))).toEqual({ lock: { sessions: [ME] }, others: [] });
  });
});

// #347: `pnpm worktree:clean` keeps a worktree that a live session holds
describe("liveSessions", () => {
  it("keeps a live session and drops a dead one and a malformed entry", () => {
    const dead = { id: "dead", pid: 300, since: OTHER.since };
    expect(liveSessions(lockText(dead, { pid: 200 }, OTHER), alive(200))).toEqual([OTHER]);
  });

  it.each([
    ["a missing lock file", undefined],
    ["text that is not JSON", "{not json"],
  ])("finds no session in %s", (_label, text) => {
    expect(liveSessions(text, alive(200))).toEqual([]);
  });
});
