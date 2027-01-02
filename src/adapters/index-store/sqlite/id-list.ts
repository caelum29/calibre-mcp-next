// A list of ids as one SQL parameter, so that a statement has the same text for any number of them.

/** Follows a column; its parameter is an `idList`. */
export const IN_IDS = "IN (SELECT value FROM json_each(?))";

export const idList = (ids: Iterable<number>): string => JSON.stringify([...new Set(ids)]);
