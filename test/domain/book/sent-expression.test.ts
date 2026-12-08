// Domain seam (#465, ADR-0042): the expression sent to Calibre for an agent's. Calibre's parser
// unescapes \\, \", \( and \) before a regex sees them, so the server escapes again each \( and \)
// of a `~` value: once inside quotes, twice outside them, where a bare ( would split the word. Every
// sent expression below was read back through Calibre 9.20's own parser (`Parser.parse`).
import { describe, expect, it } from "vitest";
import { sentExpression } from "../../../src/domain/book/sent-expression.js";

const BOTH = "(identifiers:isbn:9780321127426 or identifiers:isbn:0321127420)";

const rewritten = (query: string) => ({ query, rewritten: true });
const unchanged = (query: string) => ({ query, rewritten: false });

describe("sentExpression: regex parentheses", () => {
  it.each([
    ["an unquoted regex with no Field", String.raw`~^\(C\+\+\)$`, String.raw`~^\\\(C\+\+\\\)$`],
    ["an unquoted regex of a Field", String.raw`tags:~^\(C\+\+\)$`, String.raw`tags:~^\\\(C\+\+\\\)$`],
    ["a quoted regex with no Field", String.raw`"~a\(b"`, String.raw`"~a\\(b"`],
    [
      "a quoted regex of a Field",
      String.raw`tags:"~^scanned \(no text\)$"`,
      String.raw`tags:"~^scanned \\(no text\\)$"`,
    ],
    ["a quoted regex after a space", String.raw`tags: "~\(x"`, String.raw`tags: "~\\(x"`],
    ["a regex beside an escaped quote", String.raw`tags:"~a\"\(b"`, String.raw`tags:"~a\"\\(b"`],
    ["a regex inside parentheses", String.raw`(tags:~\(a\)) or title:x`, String.raw`(tags:~\\\(a\\\)) or title:x`],
    [
      "two regex terms joined by and",
      String.raw`tags:"~^\(a\)$" and title:~\(b\)`,
      String.raw`tags:"~^\\(a\\)$" and title:~\\\(b\\\)`,
    ],
  ])("escapes again the parentheses of %s", (_, query, sent) => {
    expect(sentExpression(query)).toEqual(rewritten(sent));
  });

  it.each([
    ["a regex written as Calibre's manual writes it", String.raw`tags:"~^\\(x\\)$"`],
    ["an unquoted regex written as Calibre's manual writes it", String.raw`~^\\(x\\)$`],
    ["a regex with no parenthesis", String.raw`~\.net`],
    ["a regex's other escapes", String.raw`tags:"~\d+\.\+"`],
    ["an escaped backslash before another character", String.raw`tags:"~a\\\.b"`],
    ["an exact match", String.raw`=\(x`],
    ["a quoted exact match", String.raw`tags:"=\(x"`],
    ["a plain value", String.raw`tags:\(x`],
    ["a super-quoted regex", String.raw`"""~\(x"""`],
    ["a super-quoted regex of a Field", String.raw`tags:"""~^scanned \(no text\)$"""`],
    ["a quoted value after a bare ~, which Calibre drops", String.raw`tags:~"\(x"`],
    ["a regex after an unclosed quote", String.raw`tags:"~\(x`],
    ["an empty expression", ""],
  ])("leaves %s as written", (_, query) => {
    expect(sentExpression(query)).toEqual(unchanged(query));
  });
});

// Added after the #465 mutation run: a super-quoted value before a regex keeps the regex's place.
describe("sentExpression: a regex after a super-quoted value", () => {
  it("escapes again the regex that follows it", () => {
    expect(sentExpression(String.raw`comments:"""a "b" c""" and tags:"~\(x"`)).toEqual(
      rewritten(String.raw`comments:"""a "b" c""" and tags:"~\\(x"`),
    );
  });
});

describe("sentExpression: ISBN forms and regex parentheses together", () => {
  it("expands the ISBN and escapes the regex in one expression", () => {
    expect(sentExpression(String.raw`isbn:0321127420 and tags:"~\(x\)"`)).toEqual(
      rewritten(String.raw`${BOTH} and tags:"~\\(x\\)"`),
    );
  });

  it("expands an ISBN alone, as before", () => {
    expect(sentExpression("isbn:0321127420")).toEqual(rewritten(BOTH));
  });
});
