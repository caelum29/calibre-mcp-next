// The length rule of the Untrusted fence (ADR-0010, #478): a short Field's value from outside the
// Library (a title, an author, a tag) is shown bare, and goes inside the fence only when it is long. Pure.

/** A value of more than this many characters is long. */
export const LONG_VALUE_CHARS = 200;

/**
 * Fences `value` when it is long and returns it as it is otherwise. `shown` is what a text line
 * prints of the value (cut, on one line): the value decides, and `shown` is what comes back.
 */
export type FenceLongValue = (value: string, shown?: string) => string;

/** The wrapper for one result's short Field values; `wrap` is the result's fence. */
export function fenceLongValues(wrap: (text: string) => string): FenceLongValue {
  return () => {
    throw new Error(`not implemented: ${typeof wrap}`);
  };
}
