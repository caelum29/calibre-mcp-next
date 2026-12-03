// The worktree lock shared by the session-start and Stop hooks (#264): which sessions hold a worktree.
// Retro 14: a second session worked in a worktree where another one was waiting for Artem, and each
// acted on the other's files. A session ends when its Claude Code process exits, so a dead pid frees it.

/** Whether `entry` is a lock entry this module wrote: an id, a pid above 0 and a start time. */
function isEntry(entry) {
  return (
    typeof entry === "object" &&
    entry !== null &&
    typeof entry.id === "string" &&
    Number.isInteger(entry.pid) &&
    entry.pid > 0 &&
    typeof entry.since === "string"
  );
}

/** The entries of the lock file's text; none when the file is missing or malformed. */
function entries(text) {
  try {
    const sessions = JSON.parse(text ?? "{}")?.sessions;
    return Array.isArray(sessions) ? sessions.filter((entry) => isEntry(entry)) : [];
  } catch {
    // a broken lock file must not stop a session: it is rewritten with this session alone
    return [];
  }
}

/** The lock with dead and malformed entries dropped and `me` added or refreshed, and who else holds it. */
export function lockVerdict(text, me, isAlive) {
  // /clear and resume start a new session id in the same process: its earlier entry is this session
  const others = entries(text).filter((entry) => entry.id !== me.id && entry.pid !== me.pid && isAlive(entry.pid));
  return {
    lock: { sessions: [...others, me] },
    others: others.map(({ id, since }) => ({ id, since })),
  };
}

/** The sessions in the lock file's text whose process is alive, without malformed entries. */
export function liveSessions(text, isAlive) {
  return entries(text).filter(({ pid }) => isAlive(pid));
}
