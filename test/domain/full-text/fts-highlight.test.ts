// #308: Calibre sometimes returns snippets whose >>markers<< sit on words that aren't in the
// query (shifted past the real match). FullTextSearch.snippets must re-highlight those
// client-side, leave correctly highlighted and unmarked snippets byte-for-byte alone, and
// treat FTS5 operators as syntax, not terms.
import { describe, expect, it } from "vitest";
import { createSnowballStemmer } from "../../../src/adapters/matching/snowball-stemmer.js";
import { repairSnippets } from "../../../src/domain/full-text/fts-highlight.js";

const { stem } = createSnowballStemmer();

/** Snippets for book 1 after the repair, with the markers the Old server asked Calibre for. */
async function snippetsFor(query: string, raw: string[]): Promise<string[]> {
  return repairSnippets(query, raw, { start: ">>", end: "<<", stem });
}

// Invented text with the marker positions of the calibre-mcp #308 case: Book 560, query "event sourcing" quoted.
const BOOK_560_SHIFTED =
  "…The quay office first tried event sourcing for its mooring fees, a choice whose price we >>discuss next<<, and the clerks have kept it since.\n\nEvent sourcing\n\nBoats come and go, so event sourcing suits >>the “Night<< Tariff” table well. >>See the<< appendix for the way clerks replay event sourcing by hand.\n\nNobody on the pier calls event sourcing >>a new<< idea. >>Still<<…";
const BOOK_560_FIXED =
  "…The quay office first tried >>event sourcing<< for its mooring fees, a choice whose price we discuss next, and the clerks have kept it since.\n\n>>Event sourcing<<\n\nBoats come and go, so >>event sourcing<< suits the “Night Tariff” table well. See the appendix for the way clerks replay >>event sourcing<< by hand.\n\nNobody on the pier calls >>event sourcing<< a new idea. Still…";

// The same for Book 644's second (shifted) variant, query event sourcing unquoted.
const BOOK_644_SHIFTED =
  "…Mooring >>Fees<< and >>Refunds<<-When >>Totals<< Drift: Replaying a Quarter, Naming each Event >>Kind<<\n\nevent sourcing at the quay, Events after Sourcing-Sourcing before Events\n\nfurther reading, We >>count<< forty >>kinds<< >>of<< harbour >>event<< records->>Nobody<< >>can<< list >>them<<";
const BOOK_644_FIXED =
  "…Mooring Fees and Refunds-When Totals Drift: Replaying a Quarter, Naming each >>Event<< Kind\n\n>>event<< >>sourcing<< at the quay, >>Events<< after >>Sourcing<<->>Sourcing<< before >>Events<<\n\nfurther reading, We count forty kinds of harbour >>event<< records-Nobody can list them";

describe("FTS snippet highlight repair (#308)", () => {
  it("should_rehighlight_the_book_560_phrase_snippet_on_event_sourcing", async () => {
    expect(await snippetsFor('"event sourcing"', [BOOK_560_SHIFTED])).toEqual([BOOK_560_FIXED]);
  });

  it("should_highlight_event_sourcing_five_times_and_never_discuss_next", async () => {
    const [out] = await snippetsFor('"event sourcing"', [BOOK_560_SHIFTED]);
    expect(out!.match(/>>event sourcing<</gi)).toHaveLength(5);
    expect(out).not.toContain(">>discuss next<<");
  });

  it("should_rehighlight_the_shifted_book_644_variant_for_bare_words", async () => {
    expect(await snippetsFor("event sourcing", [BOOK_644_SHIFTED])).toEqual([BOOK_644_FIXED]);
  });

  it("should_leave_the_correct_book_755_snippet_unchanged", async () => {
    const ok =
      "…the quay bills each boat with >>event sourcing<<, so every >>Event-Sourced<< tariff’s total can be rebuilt…";
    expect(await snippetsFor('"event sourcing"', [ok])).toEqual([ok]);
  });

  it("should_repair_only_the_bad_variant_of_a_book", async () => {
    const ok = "Stemmed matches: >>events<< and >>sourced<< data.";
    const bad = "Some >>words<< about event sourcing.";
    expect(await snippetsFor("event sourcing", [ok, bad])).toEqual([ok, "Some words about >>event<< >>sourcing<<."]);
  });

  it("should_never_inject_markers_into_an_unmarked_snippet", async () => {
    const plain = "plain event sourcing text with no markers";
    expect(await snippetsFor("event sourcing", [plain])).toEqual([plain]);
  });

  it("should_not_count_boolean_operators_as_query_terms", async () => {
    // "and" is not a term of `cqrs AND sourcing`, so a highlight on it is a shifted one.
    expect(await snippetsFor("cqrs AND sourcing", ["use >>and<< cqrs with sourcing"])).toEqual([
      "use and >>cqrs<< with >>sourcing<<",
    ]);
  });

  it("should_not_count_NOT_or_NEAR_as_terms", async () => {
    expect(
      await snippetsFor('sourcing NOT kafka OR NEAR("event" "log", 5)', ["it is >>not<< near the event log"]),
    ).toEqual(["it is not near the >>event<< >>log<<"]);
  });

  it("should_match_cyrillic_terms_case_insensitively", async () => {
    expect(await snippetsFor("Архітектура", ["Це >>книга<< про архітектура систем"])).toEqual([
      "Це книга про >>архітектура<< систем",
    ]);
  });

  it("should_strip_curly_quotes_from_query_terms", async () => {
    expect(await snippetsFor("“event”", [">>the<< event"])).toEqual(["the >>event<<"]);
  });

  it("should_accept_a_prefix_query_highlight_as_valid", async () => {
    const ok = "built from >>microservices<< and queues";
    expect(await snippetsFor("micro*", [ok])).toEqual([ok]);
  });
});
