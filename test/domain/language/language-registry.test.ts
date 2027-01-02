// The packs against the stemming and the stop words from before them, the Old server's
// test/semantic/language-registry-654.test.ts. Its case over the retrieval corpus's words waits for
// that corpus (#983): the edge cases are compared here.
import snowball from "snowball-stemmers";
import { describe, expect, it } from "vitest";
import { createSnowballStemmer } from "../../../src/adapters/matching/snowball-stemmer.js";
import { en, ru, STOPWORDS, uk } from "../../../src/domain/language/packs.js";
import { stemToken as stemTokenWith } from "../../../src/domain/language/stem-text.js";

const stemmer = createSnowballStemmer();
const stemToken = (token: string): string => stemTokenWith(token, stemmer);

// ---- Frozen copy of the Old server's src/semantic/stem.ts stemToken before calibre-mcp #654 (commit ac72aedd). Never edit. ----
const frozenRu = snowball.newStemmer("russian");
const frozenEn = snowball.newStemmer("english");
function frozenIsCode(tok: string): boolean {
  if (/[\d_]/.test(tok)) return true;
  return /\p{Ll}\p{Lu}/u.test(tok);
}
function frozenStemToken(tok: string): string {
  const lower = tok.toLowerCase();
  if (frozenIsCode(tok)) return lower;
  if (/\p{Script=Cyrillic}/u.test(tok)) return frozenRu.stem(lower.replaceAll("ё", "е"));
  if (/\p{Script=Latin}/u.test(tok)) return frozenEn.stem(lower);
  return lower;
}
// ---- Frozen copy of the Old server's src/semantic/snippet.ts STOPWORDS before calibre-mcp #654 (commit ac72aedd). ----
const FROZEN_STOPWORDS = new Set(
  (
    "a an the and or but nor not no so if then than as at by for from in into of off on onto out " +
    "over to up with about after before under between through during without within is am are was " +
    "were be been being do does did doing done have has had having can could will would shall should " +
    "may might must how what when where which who whom whose why this that these those there here it " +
    "its they them their we our you your he she his her i me my all any some each every both few more " +
    "most other such only own same too very just also use used using via vs " +
    "и в во на с со к ко у о об от до по за из изо для без над под при про через между а но или либо " +
    "да нет не ни же ли бы то это этот эта эти тот та те так как что чтобы кто где когда зачем почему " +
    "какой какая какие чем там тут здесь уже еще ещё был была были было быть есть будет он она оно они " +
    "мы вы ты я его ее её их им ему ей нас вас все всё весь вся всех свой своя свои также тоже очень " +
    "можно нужно надо"
  )
    .split(" ")
    .map((w) => w.replaceAll("ё", "е")),
);

// The uk pack's snippet stop words (#654 L2), in pack order.
const UK_STOPWORDS = (
  "і й та або чи але а що щоб як коли де куди хто який яка яке які це цей ця ці той те ті там тут " +
  "вже ще не ні так також теж дуже можна треба потрібно був була було були бути є буде він вона " +
  "воно вони ми ви ти я його її їх їм йому їй нас вас все всі весь вся свій своя свої в у на з із " +
  "зі до від по за для без над під при про через між"
).split(" ");

describe("the packs' stop words", () => {
  it("keeps the English and Russian snippet stop words exactly as before", () => {
    expect([...new Set([...en.stopwords, ...ru.stopwords])].sort()).toEqual([...FROZEN_STOPWORDS].sort());
  });

  // #654 L2 adds the uk pack: its list is pinned word for word, and STOPWORDS is exactly the union
  it("pins the Ukrainian stop words and makes STOPWORDS exactly en + ru + uk", () => {
    expect({ uk: [...uk.stopwords], all: [...STOPWORDS].sort() }).toEqual({
      uk: UK_STOPWORDS,
      all: [...new Set([...FROZEN_STOPWORDS, ...UK_STOPWORDS])].sort(),
    });
  });
});

describe("language-pack registry is byte-identical to the pre-#654 stemmer", () => {
  // Edge cases: ё, mixed script, camelCase, digits, other scripts.
  const extras = [
    "ёлки",
    "Ёжик",
    "ещё",
    "Cофт",
    "sofтware",
    "ConsumerRebalanceListener",
    "utf8",
    "__init__",
    "Ωmega",
    "日本",
    "42",
    "ⅰⅱ",
    "ﬁle",
    "Straße",
  ];

  it("stems every edge case exactly as before", () => {
    const diffs = extras.flatMap((w) => {
      const [before, after] = [frozenStemToken(w), stemToken(w)];
      return before === after ? [] : [{ w, before, after }];
    });
    expect(diffs).toEqual([]);
  });
});
