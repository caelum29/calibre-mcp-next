// The Result type for expected failures (ADR-0016): a port or use-case returns a failure as a
// value; `throw` is for bugs only. Hand-written on purpose, no library.

export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

export function ok<T>(value: T) {
  return { ok: true as const, value };
}

export function err<E>(error: E) {
  return { ok: false as const, error };
}
