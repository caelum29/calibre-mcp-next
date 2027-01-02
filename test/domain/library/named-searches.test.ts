// Pure seam (#498): which `search:` or `vl:` term of an expression names nothing the Library has, in
// the forms Calibre 9.21 accepts (#497, docs/test-library.md), and what the model reads about it.
import { describe, expect, it } from "vitest";
import { describeContentServerError, unparsedSearch } from "../../../src/domain/content-server/content-server-error.js";
import { describeInvalidWithin } from "../../../src/domain/full-text/full-text-hits.js";
import { hasNamedSearch, unknownNamedSearch, type NamedSearches } from "../../../src/domain/library/named-searches.js";

const named: NamedSearches = {
  savedSearches: ["Last 2 years", "Rust", 'The "good" ones (2026)'],
  virtualLibraries: ["Agent Lab", "Craft"],
};

describe("unknownNamedSearch", () => {
  it.each([
    'search:"=Rust"',
    'search:"rust"',
    "search:Rust",
    "search:=RUST",
    'SEARCH:"=Rust"',
    // Calibre drops the = of `search:=` when a quoted word follows it, and skips the space before one
    'search:="Last 2 years"',
    'search: "Last 2 years"',
    'search:"""=Last 2 years"""',
    String.raw`search:"=The \"good\" ones \(2026\)"`,
    'vl:"Agent Lab"',
    "vl:Craft",
    'VL:="Agent Lab"',
    'vl:"""Agent Lab"""',
    'vl:"Agent Lab" and search:"=Last 2 years"',
    '(tags:x or not vl:Craft) and search:"=Rust"',
    // an empty vl: is no name to Calibre: it finds no Book instead of failing
    'vl:""',
  ])("finds every name of %s", (query) => {
    expect(unknownNamedSearch(query, named)).toBeUndefined();
    expect(hasNamedSearch(query)).toBe(true);
  });

  it.each([
    ['search:"=Rustt"', 'search:"=Rustt"'],
    ['search:"Rustt"', 'search:"Rustt"'],
    ["tags:x and search:Rustt", "search:Rustt"],
    ["(search:=Rustt)", "search:=Rustt"],
    ['Search: "Rustt" or title:y', 'Search: "Rustt"'],
    // Calibre takes one = only, and no space before the name
    ['search:"==Rust"', 'search:"==Rust"'],
    ['search:"= Rust"', 'search:"= Rust"'],
    ['search:"=Rust" and search:"=Fresh"', 'search:"=Fresh"'],
    ['search:"""=Rustt"""', 'search:"""=Rustt"""'],
  ])("names the Saved search term of %s", (query, term) => {
    expect(unknownNamedSearch(query, named)).toEqual({ kind: "savedSearches", term, names: named.savedSearches });
  });

  it.each([
    ['vl:"agent lab"', 'vl:"agent lab"'],
    ['vl:"=Agent Lab"', 'vl:"=Agent Lab"'],
    ["vl:=Craft", "vl:=Craft"],
    // without quotes the name ends at the space
    ["vl:Agent Lab", "vl:Agent"],
    ['search:"=Rust" and vl:"Rust"', 'vl:"Rust"'],
  ])("names the Virtual library term of %s", (query, term) => {
    expect(unknownNamedSearch(query, named)).toEqual({ kind: "virtualLibraries", term, names: named.virtualLibraries });
  });

  it.each([
    ["a term inside quotes is text", '"search:=x" and "vl:x"'],
    ["a term inside super-quotes is text", 'title:"""see search:x and vl:y"""'],
    ["a value of another Field", "tags:search:x"],
    ["a user category of that name", "@search:x"],
    ["no such term", "(tags:detective"],
    ["the empty expression", ""],
  ])("reads no term where Calibre reads none: %s", (_, query) => {
    expect(hasNamedSearch(query)).toBe(false);
    expect(unknownNamedSearch(query, named)).toBeUndefined();
  });

  it("ignores only a leading = of a Saved search's name", () => {
    const equation = { ...named, savedSearches: ["E=mc2"] };
    expect(unknownNamedSearch('search:"E=mc2"', equation)).toBeUndefined();
    expect(unknownNamedSearch('search:"Emc2"', equation)?.term).toBe('search:"Emc2"');
  });

  it("leaves an unclosed quote to Calibre's own refusal: the quote is what is wrong", () => {
    expect(unknownNamedSearch('search:"=Rustt', named)).toBeUndefined();
    expect(unknownNamedSearch('"open vl:Nope', named)).toBeUndefined();
  });

  it("says nothing of a kind whose names are unknown, and still checks the other", () => {
    const query = 'search:"=Rustt" and vl:"Nope"';
    expect(unknownNamedSearch(query, { ...named, savedSearches: "unknown" })?.term).toBe('vl:"Nope"');
    expect(unknownNamedSearch(query, { savedSearches: "unknown", virtualLibraries: "unknown" })).toBeUndefined();
  });
});

describe("the unknown-name error", () => {
  const url = "http://localhost:8080";
  const textOf = (query: string, names: NamedSearches = named) =>
    describeContentServerError(
      unparsedSearch(url, query, { status: 500, unknownName: unknownNamedSearch(query, names) }),
    );

  it("names an unknown Saved search, lists the Library's and gives the form, without the parenthesis guess", () => {
    expect(textOf("search:Rustt")).toBe(
      'Calibre could not parse the search expression "search:Rustt": search:Rustt names no Saved search this Library has. ' +
        'Its Saved searches: "Last 2 years", "Rust", "The "good" ones (2026)". Write one as search:"=Name".',
    );
  });

  it("names an unknown Virtual library, lists the Library's and says that case and = matter", () => {
    expect(textOf("vl:craft")).toBe(
      'Calibre could not parse the search expression "vl:craft": vl:craft names no Virtual library this Library has. ' +
        'Its Virtual libraries: "Agent Lab", "Craft". Write one as vl:"Name", in its own upper and lower case and without =.',
    );
  });

  it("lists 20 names and how many more there are", () => {
    const savedSearches = Array.from({ length: 25 }, (_, i) => `Topic ${i + 1}`);
    const text = textOf("search:x", { ...named, savedSearches });
    expect(text).toContain('"Topic 19", "Topic 20", and 5 more. Write one as');
    expect(text).not.toContain("Topic 21");
  });

  it("says the Library has none of that kind", () => {
    expect(textOf("vl:Craft", { ...named, virtualLibraries: [] })).toBe(
      'Calibre could not parse the search expression "vl:Craft": vl:Craft names no Virtual library this Library has. ' +
        "It has no Virtual libraries.",
    );
  });

  it("keeps today's text when no term is unknown", () => {
    expect(textOf("(tags:x")).toBe(
      'Calibre could not parse the search expression "(tags:x": it answered HTTP 500 with no reason, as it does for an ' +
        "expression it cannot parse; an unclosed parenthesis is the usual cause. Check its quotes and parentheses, and " +
        'write fields as field:value (tags:"python" and rating:>=4).',
    );
  });

  it("says the same of `within`, instead of asking to check that the names exist", () => {
    const within = "search:Rustt";
    expect(describeInvalidWithin(within, unknownNamedSearch(within, named))).toBe(
      'Calibre could not parse `within` "search:Rustt", a Calibre search expression as calibre_find_books\' query takes: ' +
        "search:Rustt names no Saved search this Library has. " +
        'Its Saved searches: "Last 2 years", "Rust", "The "good" ones (2026)". Write one as search:"=Name".',
    );
  });

  // #1020: Calibre gives a reason from 9.22 on
  it("shows Calibre's reason for refusing `within`, when it gave one", () => {
    expect(describeInvalidWithin("(tags:x", undefined, "Invalid search expression: missing )")).toBe(
      'Calibre could not parse `within` "(tags:x", a Calibre search expression as calibre_find_books\' query takes: ' +
        "Invalid search expression: missing ). Check its quotes and parentheses, and that every vl: or search: name " +
        "in it exists in the Library.",
    );
  });

  it("keeps the text of `within` without a reason", () => {
    expect(describeInvalidWithin("(tags:x")).toBe(
      'Calibre could not parse `within` "(tags:x", a Calibre search expression as calibre_find_books\' query takes. ' +
        "Check its quotes and parentheses, and that every vl: or search: name in it exists in the Library.",
    );
  });
});
