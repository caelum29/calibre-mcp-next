// A translation's copyright page prints the original edition's ISBN too (#305): the scan skips it
// after a translation marker and, in Cyrillic text, prefers an ISBN of a Cyrillic-script group.
import { describe, expect, it } from "vitest";
import { extractIsbns } from "../../../src/domain/book/extract-isbn.js";
import { isbnInText } from "../../../src/domain/book/file-probe.js";

const ORIGINAL = "978-0-306-40615-7"; // an English-group ISBN-13
const ORIGINAL_NORM = "9780306406157";
const RUSSIAN = "978-5-4461-0512-0";
const RUSSIAN_NORM = "9785446105120";
const CYRILLIC_FILLER = "Все права защищены. Никакая часть данной книги не может быть воспроизведена.";

/** The original's ISBN `gap` characters after the end of a marker, counted to its first digit. */
const markedAt = (gap: number): string => `translated from${".".repeat(gap - "ISBN ".length)}ISBN ${ORIGINAL}`;

/** Two ISBNs, English group first, before some Cyrillic letters. */
const pairBefore = (cyrillic: string): string => `ISBN ${ORIGINAL}\nISBN ${RUSSIAN}\n${cyrillic}`;

describe("extractIsbns — the original's ISBN after a translation marker (#305)", () => {
  it("yields the translation's own ISBN when the original's follows 'translation of … edition of'", () => {
    const text = `Authorized Russian translation of the English edition of Foo, ISBN ${ORIGINAL}.\nISBN ${RUSSIAN}`;
    expect(isbnInText(text)).toBe(RUSSIAN_NORM);
    expect(extractIsbns(text)).toEqual([RUSSIAN_NORM]);
  });

  it.each([
    "translation of",
    "translated from",
    "English edition of",
    "original edition",
    "Original English language edition",
    "перевод с",
    "переклад з",
    "оригинальное издание",
    "оригінальне видання",
  ])("drops a candidate printed after '%s'", (phrase) => {
    expect(extractIsbns(`${phrase} Foo, ISBN ${ORIGINAL}.\nISBN ${RUSSIAN}`)).toEqual([RUSSIAN_NORM]);
  });

  it("reads the marker case-insensitively", () => {
    expect(extractIsbns(`TRANSLATED FROM the English: ISBN ${ORIGINAL}`)).toEqual([]);
  });

  it("drops a candidate whose marker ends 200 characters before it, and keeps one 201 characters after", () => {
    expect(extractIsbns(markedAt(200))).toEqual([]);
    expect(extractIsbns(markedAt(201))).toEqual([ORIGINAL_NORM]);
  });

  it("drops a marked candidate in labelledOnly scans too", () => {
    expect(extractIsbns(`translation of Foo, ISBN ${ORIGINAL}`, 5, { labeledOnly: true })).toEqual([]);
  });

  it("drops a bare candidate after a marker", () => {
    expect(extractIsbns(`translation of Foo ${ORIGINAL} and more text`)).toEqual([]);
  });
});

describe("extractIsbns — 'англ' after the original's ISBN (#305)", () => {
  it("yields the 978-5 ISBN when the first one is marked 'англ.'", () => {
    expect(isbnInText(`ISBN ${ORIGINAL} англ.\nISBN ${RUSSIAN}`)).toBe(RUSSIAN_NORM);
  });

  it.each(["англ", "(англ.)", "[англ.]", "  (АНГЛ)"])("drops a candidate followed by '%s'", (mark) => {
    expect(extractIsbns(`ISBN ${ORIGINAL}${mark.startsWith(" ") ? "" : " "}${mark}`)).toEqual([]);
  });

  it("keeps a candidate when 'англ' starts more than 10 characters after it", () => {
    expect(extractIsbns(`ISBN ${ORIGINAL} ${".".repeat(10)}англ.`)).toEqual([ORIGINAL_NORM]);
  });

  it("keeps a candidate when a word stands between it and 'англ'", () => {
    expect(extractIsbns(`ISBN ${RUSSIAN} (пер. с англ.)`)).toEqual([RUSSIAN_NORM]);
  });
});

describe("extractIsbns — a Cyrillic-script registration group in Cyrillic text (#305)", () => {
  it("yields the 978-5 ISBN printed after an English-group one, with no marker", () => {
    const text = `${CYRILLIC_FILLER}\nISBN ${ORIGINAL}\nISBN ${RUSSIAN}\n${CYRILLIC_FILLER}`;
    expect(isbnInText(text)).toBe(RUSSIAN_NORM);
  });

  it.each([
    ["978-601-79894-5-3", "9786017989453"],
    ["978-617-7680-12-2", "9786177680122"],
    ["978-966-7880-12-5", "9789667880125"],
    ["978-985-12-3456-7", "9789851234567"],
  ])("ranks %s before an English-group ISBN", (isbn, norm) => {
    expect(extractIsbns(`${CYRILLIC_FILLER}\nISBN ${ORIGINAL}\nISBN ${isbn}`)).toEqual([norm, ORIGINAL_NORM]);
  });

  it("ranks a group-5 ISBN-10 before an English-group ISBN-13", () => {
    expect(extractIsbns(`${CYRILLIC_FILLER}\nISBN ${ORIGINAL}\nISBN 5-4461-0512-5`)).toEqual([
      "5446105125",
      ORIGINAL_NORM,
    ]);
  });

  it("still ranks a labelled ISBN before a bare one of the script's group", () => {
    // A word between them: an ISBN on the line after a labelled one is in the labelled run (#308).
    const text = `${CYRILLIC_FILLER}\nISBN ${ORIGINAL}\nштрихкод ${RUSSIAN}`;
    expect(extractIsbns(text)).toEqual([ORIGINAL_NORM, RUSSIAN_NORM]);
  });

  it("keeps the order when Cyrillic letters are only half the text's letters", () => {
    // Latin letters: ISBN twice, 8 in all; 8 Cyrillic letters is not most of them, 9 is.
    expect(extractIsbns(pairBefore("абвгдежз"))).toEqual([ORIGINAL_NORM, RUSSIAN_NORM]);
    expect(extractIsbns(pairBefore("абвгдежзи"))).toEqual([RUSSIAN_NORM, ORIGINAL_NORM]);
  });

  it("yields nothing when the only ISBN of a Cyrillic text follows a translation phrase", () => {
    const text = `${CYRILLIC_FILLER}\nОригинальное издание: Foo, ISBN ${ORIGINAL}.\n${CYRILLIC_FILLER}`;
    expect(isbnInText(text)).toBeUndefined();
  });
});

describe("extractIsbns — English books keep their order (#305)", () => {
  it("still yields the first of a print and an EPUB ISBN", () => {
    const text = "Copyright © 2024\nISBN 978-1-4919-5269-6 (print)\nISBN 978-0-596-00712-6 (EPUB)\nAll rights reserved";
    expect(isbnInText(text)).toBe("9781491952696");
  });

  it("does not rank a 978-5 ISBN first in Latin text", () => {
    expect(extractIsbns(`Copyright page\nISBN ${ORIGINAL}\nISBN ${RUSSIAN}`)).toEqual([ORIGINAL_NORM, RUSSIAN_NORM]);
  });
});

describe("extractIsbns — a marker does not drop an ISBN of the text's own script group (#305)", () => {
  it("keeps the translation's own ISBN after a translator credit in a Cyrillic bibliographic block", () => {
    const text = `Иванов И. Книга / [перевод с английского П. П. Петрова]. — Москва : Издательство, 2024. — 208 с.\nISBN ${RUSSIAN}`;
    expect(isbnInText(text)).toBe(RUSSIAN_NORM);
  });

  it("still drops a 978-5 ISBN after a marker in Latin text", () => {
    const text = `Translated from the Russian edition, ISBN ${RUSSIAN}.\nISBN ${ORIGINAL}`;
    expect(extractIsbns(text)).toEqual([ORIGINAL_NORM]);
  });
});

describe("extractIsbns — a marker names the ISBNs listed after it, up to a sentence end or a line break (#305)", () => {
  it("drops both forms of the original's ISBN listed after the marker", () => {
    const text = `translation of the English edition of Foo, ISBN 0-306-40615-2, ISBN ${ORIGINAL}.\nISBN ${RUSSIAN}`;
    expect(extractIsbns(text)).toEqual([RUSSIAN_NORM]);
  });

  it("drops the original's print and EPUB ISBNs and keeps the translation's own on the next line", () => {
    const text = `Translated from the English; ISBN 978-1-4919-5269-6 (print), ISBN 978-0-596-00712-6 (EPUB)\nISBN 978-3-16-148410-0`;
    expect(extractIsbns(text)).toEqual(["9783161484100"]);
  });

  it("keeps an ISBN after a sentence end", () => {
    expect(extractIsbns(`translated from Foo, ISBN ${ORIGINAL}. ISBN ${RUSSIAN}`)).toEqual([RUSSIAN_NORM]);
  });

  it("drops the first ISBN after the marker even when a line break comes before it", () => {
    expect(
      extractIsbns(`translation of Foo,\n\n2nd edition ISBN ${ORIGINAL} © 2023 Someone.\nISBN ${RUSSIAN}`),
    ).toEqual([RUSSIAN_NORM]);
  });
});

describe("extractIsbns — where a marker's reach starts and ends (#305)", () => {
  it("measures the window the same deep inside a text", () => {
    const deep = `${"Preface text. ".repeat(40)}\n`;
    expect(extractIsbns(deep + markedAt(200))).toEqual([]);
    expect(extractIsbns(deep + markedAt(201))).toEqual([ORIGINAL_NORM]);
  });

  it("does not count an ISBN printed before the marker as listed with it", () => {
    const text = `ISBN ${RUSSIAN}\nAuthorized translation of Foo, ISBN ${ORIGINAL}`;
    expect(extractIsbns(text)).toEqual([RUSSIAN_NORM]);
  });

  it("keeps the ISBN on the line after the original's in labeledOnly scans", () => {
    const text = `translation of Foo, ISBN ${ORIGINAL}.\nISBN ${RUSSIAN}`;
    expect(extractIsbns(text, 5, { labeledOnly: true })).toEqual([RUSSIAN_NORM]);
  });
});

describe("extractIsbns — a marker is whole words (#305)", () => {
  it("keeps an ISBN after a word that only starts like a marker", () => {
    const text = `${CYRILLIC_FILLER}\nПеревод сделан издательством. ISBN ${ORIGINAL}`;
    expect(extractIsbns(text)).toEqual([ORIGINAL_NORM]);
  });
});

describe("extractIsbns — an original title is no translation marker (#305)", () => {
  it.each(["Original title", "French original title :", "Titre original :"])(
    "keeps the translation's own ISBN after '%s'",
    (phrase) => {
      expect(extractIsbns(`${phrase} Foo\nEDITIONS Bar, Paris\nISBN EPUB : 978-3-16-148410-0`)).toEqual([
        "9783161484100",
      ]);
    },
  );
});
