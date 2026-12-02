// Domain seam (#278): the Field edit rules step, pure. Each rule, each refusal reason, which
// refusal wins when a call breaks two rules, and the text the model reads for each refusal.
import { describe, expect, it } from "vitest";
import { describeFieldRefusal, normaliseFieldEdits } from "../../../src/domain/write/field-edit-rules.js";
import type { FieldEdits } from "../../../src/domain/write/book-update.js";

const normalised = (edits: FieldEdits) => normaliseFieldEdits(edits);

const refusalOf = (edits: FieldEdits) => {
  const result = normaliseFieldEdits(edits);
  return result.ok ? undefined : result.error;
};

describe("normaliseFieldEdits: tags", () => {
  it("trims each tag, drops empty ones and keeps one per name in the spelling first given", () => {
    expect(normalised({ tags: [" Python ", "python", "", "  ", "Go"] })).toEqual({
      ok: true,
      value: { tags: ["Python", "Go"] },
    });
  });

  it("keeps an empty list, which clears the tags", () => {
    expect(normalised({ tags: [] })).toEqual({ ok: true, value: { tags: [] } });
  });

  it("refuses a tag with a comma, naming each such tag as trimmed", () => {
    expect(refusalOf({ tags: ["ok", " a,b ", "c, d"] })).toEqual({
      code: "invalid_input",
      reason: "comma_in_tag",
      tags: ["a,b", "c, d"],
    });
  });
});

describe("normaliseFieldEdits: authors", () => {
  it("refuses an author entry with an ampersand, naming it", () => {
    expect(refusalOf({ authors: ["Ann Lee", "Smith & Jones", "A&B"] })).toEqual({
      code: "invalid_input",
      reason: "ampersand_in_author",
      authors: ["Smith & Jones", "A&B"],
    });
  });

  it("passes authors without an ampersand on as given", () => {
    expect(normalised({ authors: ["Ann Lee", "Bo Chen"] })).toEqual({
      ok: true,
      value: { authors: ["Ann Lee", "Bo Chen"] },
    });
  });
});

describe("normaliseFieldEdits: pubdate", () => {
  it.each([
    ["", ""],
    ["   ", ""],
    ["2020", "2020-01-01"],
    [" 2020 ", "2020-01-01"],
    ["2020-5", "2020-05-01"],
    ["2020-05", "2020-05-01"],
    ["2020-12", "2020-12-01"],
    ["2020-05-17", "2020-05-17"],
    [" 2020-05-17 ", "2020-05-17"],
    ["2020-02-29", "2020-02-29"],
    ["2020-12-31", "2020-12-31"],
    ["2020-05-17T10:00", "2020-05-17T10:00"],
    ["2020-05-17T10:00:00Z", "2020-05-17T10:00:00Z"],
    ["2020-05-17T23:59:59.123+02:00", "2020-05-17T23:59:59.123+02:00"],
    ["2020-05-17T00:00:00-05:30", "2020-05-17T00:00:00-05:30"],
  ])("takes %j and writes %j", (given, written) => {
    expect(normalised({ pubdate: given })).toEqual({ ok: true, value: { pubdate: written } });
  });

  it.each([
    "2020-13",
    "2020-00",
    "garbage",
    "May 2020",
    "05/06/2020",
    "2021-02-29",
    "2020-04-31",
    "2020-05-00",
    "2020-5-17",
    "20201",
    "2020-05-17x",
    "x2020",
    "2020-05-17T24:00",
    "2020-05-17T10:60",
    "2020-05-17T10:00:60",
    "2020-05-17T10",
    "2020-05-17 10:00",
    "2021-02-29T10:00:00Z",
  ])("refuses %j, naming the value", (value) => {
    expect(refusalOf({ pubdate: value })).toEqual({ code: "invalid_input", reason: "malformed_pubdate", value });
  });
});

describe("normaliseFieldEdits: pubdate months", () => {
  it.each(["2020-13-01", "2020-00-10", "2020-13-01T10:00:00Z"])("refuses %j, a day in no month", (value) => {
    expect(refusalOf({ pubdate: value })).toEqual({ code: "invalid_input", reason: "malformed_pubdate", value });
  });
});

describe("normaliseFieldEdits: rating", () => {
  it.each([0, 0.5, 3, 3.5, 5])("passes %j on in stars", (rating) => {
    expect(normalised({ rating })).toEqual({ ok: true, value: { rating } });
  });

  it.each([3.3, 3.75, 0.1, 5.5, -0.5])("refuses %j, off the half steps from 0 to 5", (rating) => {
    expect(refusalOf({ rating })).toEqual({ code: "invalid_input", reason: "rating_off_half_step", value: rating });
  });
});

describe("normaliseFieldEdits: the call as a whole", () => {
  it("passes the other Fields on untouched and adds none the call left out", () => {
    const edits: FieldEdits = {
      title: " T ",
      series: "",
      seriesIndex: 2.5,
      publisher: "P",
      languages: ["eng"],
      identifiers: { isbn: null },
      customFields: { "#shelf": "Desk" },
    };
    expect(normalised(edits)).toEqual({ ok: true, value: edits });
  });

  it("refuses on the first Field in Calibre's order that breaks a rule: authors before tags", () => {
    expect(refusalOf({ pubdate: "garbage", rating: 3.3, tags: ["a,b"], authors: ["A & B"] })?.reason).toBe(
      "ampersand_in_author",
    );
  });

  it("refuses tags before rating, and rating before pubdate", () => {
    expect(refusalOf({ pubdate: "garbage", rating: 3.3, tags: ["a,b"] })?.reason).toBe("comma_in_tag");
    expect(refusalOf({ pubdate: "garbage", rating: 3.3 })?.reason).toBe("rating_off_half_step");
  });
});

describe("describeFieldRefusal", () => {
  it("says how Calibre would store a tag with a comma, never that it splits it", () => {
    const text = describeFieldRefusal({ code: "invalid_input", reason: "comma_in_tag", tags: ["a,b", "c, d"] });
    expect(text).toBe(
      'Calibre would store each of these tags as one tag with ";" for its comma: "a,b" as "a;b", "c, d" as "c; d". Pass each tag as its own entry.',
    );
  });

  it("names authors and the entry with an ampersand", () => {
    const text = describeFieldRefusal({
      code: "invalid_input",
      reason: "ampersand_in_author",
      authors: ["Smith & Jones"],
    });
    expect(text).toBe(
      'These authors entries hold "&", which Calibre would not store as written: "Smith & Jones". Pass each author as its own entry (["Smith", "Jones"]).',
    );
  });

  it("names pubdate, the value and each accepted form with an example", () => {
    const text = describeFieldRefusal({ code: "invalid_input", reason: "malformed_pubdate", value: "May 2020" });
    expect(text).toBe(
      'pubdate "May 2020" is not a date this tool takes. Pass a year (2020), a year-month (2020-05), a day (2020-05-17), an ISO date-time (2020-05-17T10:00:00Z), or "" to clear it.',
    );
  });

  it("names rating, the value and the half steps", () => {
    const text = describeFieldRefusal({ code: "invalid_input", reason: "rating_off_half_step", value: 3.3 });
    expect(text).toBe("rating 3.3 is not a rating Calibre stores. Pass 0 to 5 in half steps (3.5); 0 clears it.");
  });
});

describe("describeFieldRefusal: the authors example", () => {
  it("leaves out the empty name a trailing ampersand gives", () => {
    const text = describeFieldRefusal({ code: "invalid_input", reason: "ampersand_in_author", authors: ["Smith &"] });
    expect(text).toContain('(["Smith"])');
  });
});

describe("normaliseFieldEdits: a tags list of only empty entries (Deviation 1 b on #316)", () => {
  it.each([[[""]], [["", "  "]]])("refuses %j: it would clear every tag", (tags) => {
    expect(refusalOf({ tags })).toEqual({ code: "invalid_input", reason: "empty_tags" });
  });

  it("refuses it before a malformed pubdate", () => {
    expect(refusalOf({ tags: [" "], pubdate: "garbage" })?.reason).toBe("empty_tags");
  });

  it("says to pass [] to clear the tags", () => {
    expect(describeFieldRefusal({ code: "invalid_input", reason: "empty_tags" })).toBe(
      "tags holds only empty entries, which would clear every tag. Pass [] to clear the tags, or the tags to keep.",
    );
  });
});

describe("normaliseFieldEdits: languages (#283)", () => {
  it.each([[["English"]], [["en"]], [["EN-us"]], [["eng"]], [["English", "eng"]]])(
    "writes %j as the one code eng",
    (languages) => {
      expect(normalised({ languages })).toEqual({ ok: true, value: { languages: ["eng"] } });
    },
  );

  it("keeps the order first given and an empty list, which clears the languages", () => {
    expect(normalised({ languages: ["Ukrainian", "en", "ukr"] })).toEqual({
      ok: true,
      value: { languages: ["ukr", "eng"] },
    });
    expect(normalised({ languages: [] })).toEqual({ ok: true, value: { languages: [] } });
  });

  it("refuses every entry Calibre would drop, naming each and why, as one refusal", () => {
    expect(refusalOf({ languages: ["Engish", "eng", "ger", "und"] })).toEqual({
      code: "invalid_input",
      reason: "unknown_language",
      languages: [
        { entry: "Engish", why: "no_code" },
        { entry: "ger", why: "bibliographic_code", use: "deu" },
        { entry: "und", why: "placeholder", code: "und" },
      ],
    });
  });

  it.each<[string, FieldEdits]>([
    ["authors", { authors: ["A & B"] }],
    ["tags", { tags: ["a,b"] }],
    ["rating", { rating: 3.3 }],
    ["pubdate", { pubdate: "garbage" }],
  ])("refuses languages before %s (Deviation 5 b on #321)", (_field, broken) => {
    expect(refusalOf({ ...broken, languages: ["Engish"] })?.reason).toBe("unknown_language");
  });
});

describe("describeFieldRefusal: unknown_language (#283)", () => {
  it("names languages, each entry and why, the 639-3 code for a 639-2/B one, and the forms taken", () => {
    const text = describeFieldRefusal({
      code: "invalid_input",
      reason: "unknown_language",
      languages: [
        { entry: "Engish", why: "no_code" },
        { entry: "ger", why: "bibliographic_code", use: "deu" },
        { entry: "und", why: "placeholder", code: "und" },
      ],
    });
    expect(text).toBe(
      'These languages entries are not languages Calibre stores, and it would drop them: "Engish" (no language by that English name or ISO 639 code), "ger" (a 639-2/B code Calibre does not read: use "deu"), "und" (the code und, which names no language). Pass each language as its English name (Ukrainian) or ISO 639 code (uk, ukr); [] clears them.',
    );
  });
});
