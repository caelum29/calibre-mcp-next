// The stop words of the Language packs, pinned word for word: the Old server's
// test/semantic/language-registry-654.test.ts. Its cases over the retrieval corpus's words wait for
// that corpus (#983).
import { describe, expect, it } from "vitest";
import { en, ru, STOPWORDS, uk } from "../../../src/domain/language/packs.js";

// ---- Frozen copy of src/semantic/snippet.ts STOPWORDS before #654 (commit ac72aedd). ----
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
