// The Old server's proposal rules, ported as characterization (ADR-0017), over what Calibre's metadata
// sources find (#461): warnings stand where the Old server lowered a confidence number.
import { describe, expect, it } from "vitest";
import { buildProposal, chooseCandidate, type ProposedBook } from "../../../src/domain/curation/metadata-proposal.js";
import type { LookupCandidate } from "../../../src/domain/curation/metadata-lookup.js";

function book(over: Partial<ProposedBook> = {}): ProposedBook {
  return { title: "", authors: [], identifiers: {}, ...over };
}

const hit = (over: LookupCandidate = {}): LookupCandidate => over;

/** A hit that carries this ISBN. */
const withIsbn = (isbn: string): LookupCandidate => hit({ identifiers: { isbn } });

describe("buildProposal", () => {
  it("fills a raw-filename title and Unknown authors", () => {
    const current = book({ title: "795731065", authors: ["Unknown"] });
    const p = buildProposal(current, hit({ title: "Real Title", authors: ["A. Author"] }));
    expect(p.changes).toMatchObject({ title: "Real Title", authors: ["A. Author"] });
    const titleField = p.fields.find((f) => f.field === "title");
    expect(titleField?.reason).toBe("weak"); // raw filename present → weak, not missing
  });

  it("does NOT clobber a good existing title or authors", () => {
    const current = book({ title: "A Perfectly Good Title", authors: ["Jane Doe"], publisher: "Acme" });
    const p = buildProposal(current, hit({ title: "Different", authors: ["Someone Else"], publisher: "Other" }));
    expect(p.changes).not.toHaveProperty("title");
    expect(p.changes).not.toHaveProperty("authors");
    expect(p.changes).not.toHaveProperty("publisher"); // already present → untouched
  });

  it("adds a missing isbn as an identifiers object but never overwrites one", () => {
    const missing = buildProposal(book({ title: "x" }), withIsbn("9780306406157"));
    expect(missing.changes.identifiers).toEqual({ isbn: "9780306406157" });

    const present = buildProposal(book({ title: "x", identifiers: { isbn: "111" } }), withIsbn("9780306406157"));
    expect(present.changes).not.toHaveProperty("identifiers");
  });

  it("treats Calibre's 0101-01-01 undefined-date sentinel as a missing pubdate", () => {
    const sentinel = buildProposal(
      book({ title: "x", published: "0101-01-01T00:00:00+00:00" }),
      hit({ published: "2020" }),
    );
    expect(sentinel.changes.pubdate).toBe("2020");
    expect(sentinel.fields.find((f) => f.field === "pubdate")?.reason).toBe("missing");

    const real = buildProposal(
      book({ title: "x", published: "2018-05-01T00:00:00+00:00" }),
      hit({ published: "2020" }),
    );
    expect(real.changes).not.toHaveProperty("pubdate");
  });

  it("only emits update_book-allowlisted fields", () => {
    const p = buildProposal(
      book({ title: "12345" }),
      hit({
        title: "T",
        authors: ["A"],
        publisher: "P",
        published: "2020-01-01",
        series: { name: "S", index: 2 },
        identifiers: { isbn: "9780306406157" },
      }),
    );
    const allowed = new Set(["title", "authors", "publisher", "pubdate", "series", "seriesIndex", "identifiers"]);
    expect(Object.keys(p.changes).every((k) => allowed.has(k))).toBe(true);
  });
});

// #201: provider names, junk current authors, author-as-publisher and ISBN form.
describe("buildProposal — author/publisher/ISBN normalization (#201)", () => {
  it("proposes provider 'Last, First' authors as 'First Last'", () => {
    const p = buildProposal(book({ title: "x" }), hit({ authors: ["Graham, Paul"] }));
    expect(p.changes.authors).toEqual(["Paul Graham"]);
  });

  it("splits a glued provider author string into separate people", () => {
    const p = buildProposal(book({ title: "x" }), hit({ authors: ["Jez Humble, Joanne Molesky"] }));
    expect(p.changes.authors).toEqual(["Jez Humble", "Joanne Molesky"]);
  });

  it("treats a year-only current author as weak and proposes the provider's", () => {
    const p = buildProposal(book({ title: "x", authors: ["2007"] }), hit({ authors: ["Paul Graham"] }));
    expect(p.fields.find((f) => f.field === "authors")).toMatchObject({ proposed: ["Paul Graham"], reason: "weak" });
  });

  it("treats a glued current author string as weak and proposes the provider's", () => {
    const p = buildProposal(
      book({ title: "x", authors: ["Ian Miell, Aidan Hobson Sayers"] }),
      hit({ authors: ["Ian Miell", "Aidan Hobson Sayers"] }),
    );
    expect(p.changes.authors).toEqual(["Ian Miell", "Aidan Hobson Sayers"]);
  });

  it("still never replaces a good current author", () => {
    const p = buildProposal(book({ title: "x", authors: ["Paul Graham"] }), hit({ authors: ["Someone Else"] }));
    expect(p.changes).not.toHaveProperty("authors");
  });

  it("drops a provider publisher that is really the authors string", () => {
    const p = buildProposal(
      book({ title: "x" }),
      hit({ authors: ["Matt Stephens", "Doug Rosenberg"], publisher: "Matt Stephens, Doug Rosenberg" }),
    );
    expect(p.changes).not.toHaveProperty("publisher");
  });

  it("drops a provider publisher that names the book's current author", () => {
    const p = buildProposal(book({ title: "x", authors: ["Paul Graham"] }), hit({ publisher: "Graham, Paul" }));
    expect(p.changes).not.toHaveProperty("publisher");
  });

  it("keeps a real publisher even when it shares a word with an author", () => {
    const p = buildProposal(book({ title: "x" }), hit({ authors: ["Tim O'Reilly"], publisher: "O'Reilly Media" }));
    expect(p.changes.publisher).toBe("O'Reilly Media");
  });

  it("emits the proposed isbn identifier as ISBN-13", () => {
    const p = buildProposal(book({ title: "x" }), withIsbn("0596006624"));
    expect(p.changes.identifiers).toEqual({ isbn: "9780596006624" });
  });
});

describe("buildProposal — author/publisher edge cases (#201)", () => {
  it("does not treat a list with one junk entry beside a real name as weak", () => {
    const p = buildProposal(book({ title: "x", authors: ["Paul Graham", "2007"] }), hit({ authors: ["Paul Graham"] }));
    expect(p.changes).not.toHaveProperty("authors");
  });

  it("keeps a publisher that names a press alongside an author", () => {
    const p = buildProposal(
      book({ title: "x" }),
      hit({ authors: ["Paul Graham"], publisher: "Paul Graham, Bay Area Press" }),
    );
    expect(p.changes.publisher).toBe("Paul Graham, Bay Area Press");
  });

  it("proposes no authors when the hit carries none, even over weak current authors", () => {
    const p = buildProposal(book({ title: "x", authors: ["Unknown"] }), hit({ publisher: "P" }));
    expect(p.changes).not.toHaveProperty("authors");
  });
});

// #198: an ISBN that belongs to another book (e.g. scraped from an ad page) yields a hit whose
// title has nothing to do with the book's real title — the proposal must not look trustworthy.
describe("buildProposal — title cross-check (#198)", () => {
  const PYTEST = book({ title: "Python Testing with pytest", authors: ["Unknown"] });
  const WENGROW = hit({
    title: "A Common-Sense Guide to Data Structures and Algorithms",
    authors: ["Jay Wengrow"],
  });

  it("warns about the mismatch, naming both titles", () => {
    const { warnings } = buildProposal(PYTEST, WENGROW);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("Python Testing with pytest");
    expect(warnings[0]).toContain("A Common-Sense Guide to Data Structures and Algorithms");
  });

  it.each([
    [
      "the hit's title only adds a subtitle",
      PYTEST,
      "Python Testing with pytest: Simple, Rapid, Effective, and Scalable",
    ],
    [
      "the titles differ in case, punctuation and a leading article",
      book({ title: "The Pragmatic Programmer" }),
      "pragmatic programmer, the",
    ],
    ["the current title is a raw filename", book({ title: "215479-01" }), "Head First Design Patterns"],
    ["the current title is empty", book({ title: "" }), "Head First Design Patterns"],
  ])("does not warn when %s", (_, current, title) => {
    expect(buildProposal(current, hit({ title })).warnings).toEqual([]);
  });

  it("does not warn when the hit carries no title", () => {
    expect(buildProposal(PYTEST, hit({ authors: ["Brian Okken"] })).warnings).toEqual([]);
  });
});

// Artem's review: a mixed author list (real names + one suspect entry) is NOT weak; only an
// all-suspect list may be replaced by the provider's.
describe("buildProposal — weak authors require every entry to be suspect (#201)", () => {
  it("does not replace a mixed list of a real name plus one glued entry", () => {
    const p = buildProposal(
      book({ title: "x", authors: ["Paul Graham", "Graham, Paul"] }),
      hit({ authors: ["Someone Else"] }),
    );
    expect(p.changes).not.toHaveProperty("authors");
  });

  it("replaces a list where every entry is suspect", () => {
    const p = buildProposal(book({ title: "x", authors: ["2007", "Graham, Paul"] }), hit({ authors: ["Paul Graham"] }));
    expect(p.changes.authors).toEqual(["Paul Graham"]);
  });

  it("treats Unknown beside a suspect entry as weak", () => {
    const p = buildProposal(book({ title: "x", authors: ["Unknown", "2007"] }), hit({ authors: ["Paul Graham"] }));
    expect(p.changes.authors).toEqual(["Paul Graham"]);
  });
});

describe("buildProposal over what Calibre finds (#461)", () => {
  it("proposes a series with its number", () => {
    const found = hit({ series: { name: "Discworld", index: 8 } });
    expect(buildProposal(book({ title: "Guards! Guards!" }), found).changes).toEqual({
      series: "Discworld",
      seriesIndex: 8,
    });
    const inSeries = book({ title: "Guards! Guards!", series: { name: "City Watch", index: 1 } });
    expect(buildProposal(inSeries, found).changes).toEqual({});
  });

  it("never proposes the placeholder author a source gives when it knows none", () => {
    // recorded for the second result of the SICP lookup (#457)
    expect(
      buildProposal(book({ title: "x", authors: ["Unknown"] }), hit({ authors: ["Unknown Author"] })).changes,
    ).toEqual({});
  });

  it("never proposes an ISBN that fails its checksum", () => {
    expect(buildProposal(book({ title: "x" }), withIsbn("9780306406158")).changes).toEqual({});
  });

  it("proposes no comments, tags, rating or languages", () => {
    const found = hit({ comments: "<p>About</p>", tags: ["Computers"], rating: 5, languages: ["English"] });
    expect(buildProposal(book({ title: "x" }), found).changes).toEqual({});
  });

  it("leaves out the Fields the Library's owner told Calibre not to take from downloads", () => {
    const found = hit({ publisher: "Ace", published: "1965-08-01", series: { name: "Dune", index: 1 } });
    expect(buildProposal(book({ title: "Dune" }), found, ["tags", "publisher", "series"]).changes).toEqual({
      pubdate: "1965-08-01",
    });
  });
});

describe("chooseCandidate (#461)", () => {
  const other = hit({ title: "Python Crash Course" });
  const right = hit({ title: "Python Testing with pytest, Second Edition" });

  it("takes the first result whose title agrees with the Book's real title", () => {
    const chosen = chooseCandidate(book({ title: "Python Testing with pytest" }), [other, right]);
    expect(chosen).toEqual({ candidate: right, agrees: true });
  });

  it("takes Calibre's best match when no title agrees, and says so", () => {
    const chosen = chooseCandidate(book({ title: "Dune" }), [other, right]);
    expect(chosen).toEqual({ candidate: other, agrees: false });
  });

  it("takes Calibre's best match for a Book whose title is a raw file name", () => {
    expect(chooseCandidate(book({ title: "795731065" }), [other, right])).toEqual({ candidate: other, agrees: true });
  });

  it("has none to take when nothing was found", () => {
    expect(chooseCandidate(book({ title: "Dune" }), [])).toBeUndefined();
  });
});
