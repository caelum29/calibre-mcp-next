// Metadata is untrusted (it comes from the web and from file names), so a value printed after a
// label stays on that label's line: control and line-separator characters become spaces, and a
// long one is cut to the length its line was sized for. Pure.

export const oneLine = (value: string): string => value.replaceAll(/[\p{Cc}\u2028\u2029]+/gu, " ").trim();

/** `value`, or its first `max - 1` characters and `…`: a line keeps to its share of the result budget (ADR-0010). */
export const cut = (value: string, max: number): string => (value.length > max ? `${value.slice(0, max - 1)}…` : value);
