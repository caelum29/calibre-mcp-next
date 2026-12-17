// The `comments_chars` of a Book search (ADR-0050, #681): how much of each Book's Comments a page
// shows, what a call may ask for and why one is refused. Pure.
import type { JsonValue } from "../kernel/json.js";
import { err, ok, type Result } from "../kernel/result.js";
import { DEFAULT_COMMENTS_CHARS } from "./comments-excerpt.js";
import { showsComments, type BookInclude } from "./include.js";

export const COMMENTS_CHARS = { min: 20, max: 1000 } as const;

// What one page's Comments may add up to, so no page overflows the result budget (ADR-0010).
const PAGE_COMMENTS_CHARS = 10_000;

/** A `comments_chars` the server refuses. */
export type InvalidCommentsChars =
  | { code: "invalid_input"; reason: "comments_chars_range"; commentsChars: number }
  | { code: "invalid_input"; reason: "comments_chars_without_comments" }
  | { code: "invalid_input"; reason: "comments_chars_budget"; commentsChars: number; limit: number };

export function isCommentsChars(value: JsonValue | undefined): value is number {
  return (
    typeof value === "number" && Number.isInteger(value) && value >= COMMENTS_CHARS.min && value <= COMMENTS_CHARS.max
  );
}

/** What a page asks of the Comments: the Fields it shows, the call's or its Cursor's length, the call's own limit. */
export interface CommentsAsked {
  include: BookInclude | undefined;
  commentsChars: number | undefined;
  limit: number;
}

/** Why a page cannot show the Comments as asked; a count (limit 0) shows none, so it is never refused. */
export function checkCommentsChars(asked: CommentsAsked): Result<void, InvalidCommentsChars> {
  const { include, commentsChars, limit } = asked;
  if (limit === 0 || commentsChars === undefined) return ok(undefined);
  const refused = { code: "invalid_input" } as const;
  if (!isCommentsChars(commentsChars)) return err({ ...refused, reason: "comments_chars_range", commentsChars });
  if (!showsComments(include)) {
    return err({ ...refused, reason: "comments_chars_without_comments" });
  }
  return limit * commentsChars > PAGE_COMMENTS_CHARS
    ? err({ ...refused, reason: "comments_chars_budget", commentsChars, limit })
    : ok(undefined);
}

const count = (n: number): string => n.toLocaleString("en-US");

const RANGE = `${count(COMMENTS_CHARS.min)} to ${count(COMMENTS_CHARS.max)}`;

/** The parameter's description in tools/list. */
export const COMMENTS_CHARS_PARAM = `Characters of each Book's Comments to show, ${RANGE}; default ${DEFAULT_COMMENTS_CHARS}. Only with comments in include.`;

/** What the model reads when calibre_find_books refused a `comments_chars`: why, and the fix. */
export function describeInvalidCommentsChars(error: InvalidCommentsChars, withCursor: boolean): string {
  switch (error.reason) {
    case "comments_chars_range":
      return `comments_chars is ${error.commentsChars}: it takes ${RANGE} characters of each Book's Comments. Pass a number in that range, or leave it out for ${DEFAULT_COMMENTS_CHARS}.`;
    case "comments_chars_without_comments":
      return `comments_chars sets how much of each Book's Comments a page shows, and this call shows none. Add comments to include, e.g. include "comments", or leave comments_chars out.`;
    case "comments_chars_budget": {
      const { commentsChars: chars, limit } = error;
      const fit = (other: number) => Math.floor(PAGE_COMMENTS_CHARS / other);
      // a Cursor holds its comments_chars, so with one only the limit can go down
      const fix = withCursor
        ? `Pass limit ${fit(chars)} or less with this cursor, or search again without it and with a lower comments_chars.`
        : `Lower one of them: comments_chars to ${fit(limit)}, or limit to ${fit(chars)}.`;
      return `comments_chars ${chars} times limit ${limit} is ${count(limit * chars)} characters of Comments, and a page holds at most ${count(PAGE_COMMENTS_CHARS)}. ${fix}`;
    }
  }
}
