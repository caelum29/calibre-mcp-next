import { describe, expect, it } from "vitest";
import {
  isbnToWrite,
  isValidIsbn,
  isValidIsbn10,
  isValidIsbn13,
  normalizeIsbn,
  toIsbn10,
  toIsbn13,
} from "../../../src/domain/book/isbn.js";

describe("isbn validation", () => {
  it("normalizes hyphens/spaces and upper-cases X", () => {
    expect(normalizeIsbn("0-306-40615-x")).toBe("030640615X");
  });

  it("strips the Unicode hyphens and dashes a book prints (#308)", () => {
    expect(normalizeIsbn("978\u20100\u2011306\u201240615\u20137")).toBe("9780306406157");
    expect(normalizeIsbn("0\u2212306\u221240615\u22122")).toBe("0306406152");
  });

  it("accepts a valid ISBN-10 (incl. X check digit)", () => {
    expect(isValidIsbn10("0-306-40615-2")).toBe(true);
    expect(isValidIsbn10("155860832X")).toBe(true);
  });

  it("rejects an ISBN-10 with a bad checksum", () => {
    expect(isValidIsbn10("0306406153")).toBe(false);
  });

  it("accepts a valid ISBN-13", () => {
    expect(isValidIsbn13("978-0-306-40615-7")).toBe(true);
  });

  it("rejects an ISBN-13 with a bad checksum", () => {
    expect(isValidIsbn13("9780306406158")).toBe(false);
  });

  it("dispatches on length and rejects other lengths", () => {
    expect(isValidIsbn("0-306-40615-2")).toBe(true);
    expect(isValidIsbn("978-0-306-40615-7")).toBe(true);
    expect(isValidIsbn("12345")).toBe(false);
  });
});

// #201: proposals always carry ISBN-13 so identifiers don't drift between 10/13 forms.
describe("toIsbn13 (#201)", () => {
  it("converts an ISBN-10 to its 978-prefixed ISBN-13 with a recomputed check digit", () => {
    expect(toIsbn13("0596006624")).toBe("9780596006624");
  });

  it("converts a hyphenated ISBN-10 ending in X (check digit becomes 0)", () => {
    expect(toIsbn13("1-55860-832-X")).toBe("9781558608320");
  });

  it("returns an ISBN-13 normalized but otherwise unchanged", () => {
    expect(toIsbn13("978-0-306-40615-7")).toBe("9780306406157");
  });

  it("returns an invalid value normalized but not converted", () => {
    expect(toIsbn13("0-596-00662-5")).toBe("0596006625");
  });
});

// #232: the duplicate check searches the ISBN-10 of a `978` ISBN-13 too.
describe("toIsbn10 (#232)", () => {
  it("should_give_the_isbn_10_of_a_978_isbn_13_with_a_recomputed_check_digit", () => {
    expect(toIsbn10("9780306406157")).toBe("0306406152");
  });

  it("should_give_an_x_check_character_when_the_sum_leaves_ten", () => {
    expect(toIsbn10("978-1-55860-832-0")).toBe("155860832X");
  });

  it("should_round_trip_with_toIsbn13", () => {
    expect(["0596006624", "155860832X", "0132350882"].map((isbn) => toIsbn10(toIsbn13(isbn)))).toEqual([
      "0596006624",
      "155860832X",
      "0132350882",
    ]);
  });

  it("should_give_no_isbn_10_for_a_979_isbn_13", () => {
    expect(toIsbn10("9791032305690")).toBeUndefined();
  });

  it("should_give_no_isbn_10_for_a_checksum_invalid_isbn_13", () => {
    expect(toIsbn10("9780306406158")).toBeUndefined();
  });

  it("should_give_no_isbn_10_for_an_isbn_10_or_other_input", () => {
    expect(["0306406152", "978030640615", "abc", ""].map((raw) => toIsbn10(raw))).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });
});

// #232, ADR-0033: every isbn this server writes is a bare ISBN-13; a checksum-invalid one goes as given.
describe("isbnToWrite (#232, ADR-0033)", () => {
  it("should_write_a_hyphenated_isbn_10_as_its_isbn_13", () => {
    expect(isbnToWrite("0-306-40615-2")).toBe("9780306406157");
  });

  it("should_write_an_isbn_10_with_a_lower_case_x_as_its_isbn_13", () => {
    expect(isbnToWrite("155860832x")).toBe("9781558608320");
  });

  it("should_strip_hyphens_and_spaces_from_an_isbn_13", () => {
    expect(isbnToWrite("979-10-323 0569-0")).toBe("9791032305690");
  });

  it("should_write_a_checksum_invalid_value_exactly_as_given", () => {
    expect(isbnToWrite("0-306-40615-3")).toBe("0-306-40615-3");
  });
});
