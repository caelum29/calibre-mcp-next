// Metadata is untrusted (it comes from the web and from file names), so a value printed after a
// label stays on that label's line: control and line-separator characters become spaces. Pure.

export const oneLine = (value: string): string => value.replaceAll(/[\p{Cc}\u2028\u2029]+/gu, " ").trim();

/** RED stub (#385). */
export const cut = (value: string, max: number): string => {
  throw new Error(`not implemented: cut(${value.length}, ${max})`);
};
