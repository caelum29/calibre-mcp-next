// Domain seam: the ISBN terms of a Calibre search expression rewritten to match both forms (#237).
import { describe, expect, it } from "vitest";
import { expandIsbns } from "../../../src/domain/book/isbn-search.js";
import { sendsBothForms } from "../../../src/domain/book/isbn-search.js";

// 0321127420 and 9780321127426 are the same ISBN (ADR-0033); 9791090636071 has no ISBN-10.
const BOTH = "(identifiers:isbn:9780321127426 or identifiers:isbn:0321127420)";
const X_BOTH = "(identifiers:isbn:9781558608320 or identifiers:isbn:155860832X)";
const ONLY_979 = "identifiers:isbn:9791090636071";

const expanded = (query: string) => ({ query, expanded: true });
const unchanged = (query: string) => ({ query, expanded: false });

describe("expandIsbns", () => {
  it.each([
    ["a bare ISBN-10", "0321127420"],
    ["a hyphenated ISBN-13", "978-0-321-12742-6"],
    ["an ISBN-13 with spaces, around it too", " 978 0 321 12742 6 "],
    ["isbn:", "isbn:0321127420"],
    ["isbn: in capitals", "ISBN:0321127420"],
    ["isbn: quoted", 'isbn:"978-0-321-12742-6"'],
    ["identifier:isbn:", "identifier:isbn:9780321127426"],
    ["identifiers:isbn: quoted", 'identifiers:isbn:"978-0-321-12742-6"'],
    ["identifiers:isbn: with a spaced ISBN in quotes", 'identifiers:isbn:"0 321 12742 0"'],
  ])("matches %s in both forms", (_, query) => {
    expect(expandIsbns(query)).toEqual(expanded(BOTH));
  });

  it("upper-cases the x check character of an ISBN-10", () => {
    expect(expandIsbns("isbn:155860832x")).toEqual(expanded(X_BOTH));
  });

  it("keeps the one form of a 979 ISBN-13, without its hyphens", () => {
    expect(expandIsbns("isbn:979-10-90636-07-1")).toEqual(expanded(ONLY_979));
    expect(expandIsbns("9791090636071")).toEqual(expanded(ONLY_979));
  });

  it("reports no expansion when the term already is the one form of a 979 ISBN-13", () => {
    expect(expandIsbns(ONLY_979)).toEqual(unchanged(ONLY_979));
  });

  it.each([
    ["an ISBN-10 failing its checksum", "isbn:0321127421"],
    ["a bare ISBN failing its checksum", "9780321127427"],
    ["an exact match", "isbn:=0321127420"],
    ["a quoted exact match", 'isbn:"=0321127420"'],
    ["a regular expression", "isbn:~0321127420"],
    ["a caret match", "isbn:^0321127420"],
    ["an ISBN inside another term's quotes", 'title:"isbn:0321127420"'],
    ["an ISBN as another field's value", "tags:0321127420"],
    ["a bare ISBN that is not the whole query", "0321127420 and tags:go"],
    ["an unclosed quote", 'title:"isbn:0321127420'],
    ["an empty query", ""],
    ["isbn: with nothing after it", "isbn:"],
    ["isbn: with its quote unclosed", 'isbn:"0321127420'],
  ])("leaves %s as written", (_, query) => {
    expect(expandIsbns(query)).toEqual(unchanged(query));
  });

  it("keeps the other terms of the query unchanged", () => {
    expect(expandIsbns("isbn:0321127420 and tags:go")).toEqual(expanded(`${BOTH} and tags:go`));
  });

  it("keeps not, or and the parentheses around an ISBN term meaning what they did", () => {
    expect(expandIsbns("not isbn:0321127420 or (tags:go and isbn:155860832X)")).toEqual(
      expanded(`not ${BOTH} or (tags:go and ${X_BOTH})`),
    );
  });

  it("keeps the spacing between terms", () => {
    expect(expandIsbns("tags:go  and\tisbn:0321127420")).toEqual(expanded(`tags:go  and\t${BOTH}`));
  });

  it("expands an ISBN term after a quoted string with an escaped quote, not inside it", () => {
    const quoted = String.raw`title:"a \"isbn:0321127420\" b"`;
    expect(expandIsbns(`${quoted} or isbn:0321127420`)).toEqual(expanded(`${quoted} or ${BOTH}`));
  });
});

// #172's reading of Calibre's escapes: Calibre replaces \\, \", \( and \) before it splits the query.
describe("expandIsbns with Calibre's escapes", () => {
  it("expands an ISBN term after a quoted value ending in an escaped backslash, which closes it", () => {
    const quoted = String.raw`title:"a\\"`;
    expect(expandIsbns(`${quoted} or isbn:0321127420`)).toEqual(expanded(`${quoted} or ${BOTH}`));
  });

  it("leaves an isbn: behind an escaped parenthesis, which keeps it inside the word before", () => {
    const query = String.raw`title:a\(isbn:0321127420`;
    expect(expandIsbns(query)).toEqual(unchanged(query));
  });
});

describe("sendsBothForms", () => {
  it.each([
    ["a bare ISBN-10", "0321127420", true],
    ["an isbn: term with a 978 ISBN-13", "isbn:9780321127426", true],
    ["a bare 979 ISBN-13", "9791090636071", false],
    ["an isbn: term with a 979 ISBN-13", "isbn:979-10-90636-07-1", false],
    ["a 979 and a 978 ISBN together", "isbn:9791090636071 or isbn:0321127420", true],
    ["no ISBN term", "tags:go", false],
    ["an ISBN failing its checksum", "isbn:0321127421", false],
  ])("says %s is %s", (_, query, expected) => {
    expect(sendsBothForms(query)).toBe(expected);
  });
});
