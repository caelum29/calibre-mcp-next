// Domain seam (#283): a languages entry to the ISO 639-3 code Calibre stores, or why Calibre would
// drop it. Examples from the ticket; the last block checks every entry of the iso-639-3 package, the
// table's source, so a stale or partial generated table fails here.
import { iso6393, iso6393To1 } from "iso-639-3";
import { describe, expect, it } from "vitest";
import { languageCode } from "../../../src/domain/write/language-codes.js";

describe("languageCode: entries Calibre reads", () => {
  it.each([
    ["English", "eng"],
    ["english", "eng"],
    [" Ukrainian ", "ukr"],
    ["en", "eng"],
    ["EN-us", "eng"],
    ["en_US", "eng"],
    ["uk@latin", "ukr"],
    ["eng", "eng"],
    ["ENG", "eng"],
    ["deu", "deu"],
    ["German", "deu"],
    ["de", "deu"],
  ])("%j becomes %j", (entry, code) => {
    expect(languageCode(entry)).toEqual({ ok: true, value: code });
  });

  it("reads a 3-letter entry as a code before a name: Ron is Romanian, not the language named Ron", () => {
    expect(languageCode("Ron")).toEqual({ ok: true, value: "ron" });
  });
});

describe("languageCode: a 2-letter entry that is no ISO 639-1 code", () => {
  it("is read as a name: Au is the language avt", () => {
    expect(languageCode("Au")).toEqual({ ok: true, value: "avt" });
  });
});

describe("languageCode: entries Calibre would drop", () => {
  it.each(["Engish", "", "  ", "xx", "qqq", "-US"])("%j has no code", (entry) => {
    expect(languageCode(entry)).toEqual({ ok: false, error: { entry, why: "no_code" } });
  });

  it.each([
    ["ger", "deu"],
    ["fre", "fra"],
    ["CHI", "zho"],
  ])("%j is a 639-2/B code Calibre does not read: use %j", (entry, use) => {
    expect(languageCode(entry)).toEqual({ ok: false, error: { entry, why: "bibliographic_code", use } });
  });

  it.each([
    ["und", "und"],
    ["zxx", "zxx"],
    ["mis", "mis"],
    ["MUL", "mul"],
    ["Undetermined", "und"],
  ])("%j is the placeholder code %j, not a language", (entry, code) => {
    expect(languageCode(entry)).toEqual({ ok: false, error: { entry, why: "placeholder", code } });
  });
});

describe("languageCode: every entry of the iso-639-3 package", () => {
  const PLACEHOLDERS = new Set(["und", "zxx", "mis", "mul"]);
  const languages = iso6393.filter((l) => !PLACEHOLDERS.has(l.iso6393));

  it("reads each ISO 639-3 code as itself", () => {
    const unread = languages.filter((l) => !languageCode(l.iso6393).ok).map((l) => l.iso6393);
    expect(unread).toEqual([]);
  });

  it("reads each ISO 639-1 code as its ISO 639-3 code", () => {
    const wrong = Object.entries(iso6393To1).filter(([three, one]) => {
      const read = languageCode(one);
      return !read.ok || read.value !== three;
    });
    expect(wrong).toEqual([]);
  });

  it("reads each name Calibre does not cut or take as a code (4 letters or more, no - _ @) as its code", () => {
    const named = languages.filter((l) => l.name.length > 3 && !/[-_@]/.test(l.name));
    const wrong = named.filter((l) => {
      const read = languageCode(l.name);
      return !read.ok || read.value !== l.iso6393;
    });
    expect([named.length > 7000, wrong.map((l) => l.name)]).toEqual([true, []]);
  });
});
