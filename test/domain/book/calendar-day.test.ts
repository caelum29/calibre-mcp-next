// The day rule (#393): the day a human set in Calibre, read back from the UTC instant Calibre stores
// for local midnight, right for Libraries from UTC−11 to UTC+12.
import { describe, expect, it } from "vitest";
import { calendarDay, publicationYear } from "../../../src/domain/book/calendar-day.js";

describe("calendarDay", () => {
  it("should_read_book_8s_kyiv_midnight_as_the_first_of_june", () => {
    expect(calendarDay("1998-05-31T21:00:00+00:00")).toBe("1998-06-01");
  });

  it("should_read_new_years_eve_21h_utc_as_the_first_of_january_of_the_next_year", () => {
    expect(calendarDay("2019-12-31T21:00:00+00:00")).toBe("2020-01-01");
  });

  it("should_read_a_utc_midnight_as_that_day", () => {
    expect(calendarDay("1892-10-14T00:00:00+00:00")).toBe("1892-10-14");
  });

  it("should_read_a_utc_minus_11_midnight_as_that_day", () => {
    expect(calendarDay("2020-01-01T11:00:00+00:00")).toBe("2020-01-01");
  });

  it("should_read_a_utc_plus_11_midnight_as_that_day", () => {
    expect(calendarDay("2019-12-31T13:00:00+00:00")).toBe("2020-01-01");
  });

  it("should_read_a_utc_plus_12_midnight_as_that_day", () => {
    expect(calendarDay("2019-12-31T12:00:00+00:00")).toBe("2020-01-01");
  });

  it("should_read_an_instant_given_with_an_offset_as_a_utc_one", () => {
    expect(calendarDay("2020-01-01T00:00:00+03:00")).toBe("2020-01-01");
  });

  it("should_give_back_a_value_it_cannot_read_as_it_came", () => {
    expect(calendarDay("sometime in May")).toBe("sometime in May");
  });
});

describe("publicationYear", () => {
  it("should_give_no_year_for_a_hand_mangled_date_that_only_holds_one", () => {
    expect(publicationYear("about 1813- or so")).toBeUndefined();
  });
});
