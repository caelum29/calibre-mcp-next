// The Writer's claim: who may write into an Index, and when a claim without a sign of life is free again (ADR-0060).

/** A writer says this often that it is still there. */
export const HEARTBEAT_MS = 10_000;

const ABANDONED_AFTER_MS = 60_000;

/** The claim on an Index as others see it. */
export interface WriterClaimState {
  /** What writes, and in which process. */
  holder: string;
  /** Milliseconds since the Unix epoch. */
  since: number;
  booksDone: number;
  booksTotal: number;
}

/** Whether a claim last renewed at `heartbeatAt` may be taken over. */
export function isAbandoned(heartbeatAt: number, now: number): boolean {
  // A heartbeat that far in the future comes from a clock that was set back since; waiting for it could take days. A
  // holder that is alive finds out at its next commit.
  return Math.abs(now - heartbeatAt) >= ABANDONED_AFTER_MS;
}
