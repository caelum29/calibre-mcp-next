// How a call names a Book: its numeric book id, or its uuid (bare or as `uuid:…`). Pure.

export type BookRef = { kind: "id"; id: number } | { kind: "uuid"; uuid: string };

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

/** The Book a call names; undefined for a string that is neither a uuid nor `uuid:` plus one. */
export function parseBookRef(id: number | string): BookRef | undefined {
  if (typeof id === "number") return { kind: "id", id };
  const bare = id.trim().replace(/^uuid:/i, "");
  return UUID.test(bare) ? { kind: "uuid", uuid: bare.toLowerCase() } : undefined;
}

/**
 * The Calibre search expression that matches exactly the Book with this uuid. Safe to build by
 * hand: a parsed uuid holds only hex digits and dashes.
 */
export const uuidQuery = (uuid: string): string => `uuid:"=${uuid}"`;
