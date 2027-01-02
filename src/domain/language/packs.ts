// The compiled-in Language packs, English, Russian and Ukrainian, ported from the Old server's
// src/semantic/language/. The first pack of a script is that script's default.
import type { LanguagePack } from "./language-pack.js";

// ё and е are one letter to most writers, so both spellings must share a stop word
const yoToYe = (w: string): string => w.replaceAll("ё", "е");

/** English: the default pack for Latin-script words, also for every other Latin-script language. */
export const en: LanguagePack = {
  id: "en",
  version: 1,
  script: "Latin",
  distinctiveLetters: "",
  stopwords: new Set(
    (
      "a an the and or but nor not no so if then than as at by for from in into of off on onto out " +
      "over to up with about after before under between through during without within is am are was " +
      "were be been being do does did doing done have has had having can could will would shall should " +
      "may might must how what when where which who whom whose why this that these those there here it " +
      "its they them their we our you your he she his her i me my all any some each every both few more " +
      "most other such only own same too very just also use used using via vs"
    ).split(" "),
  ),
};

/** Russian: the default pack for Cyrillic-script words, also for a language with no pack of its own. */
export const ru: LanguagePack = {
  id: "ru",
  version: 1,
  script: "Cyrillic",
  distinctiveLetters: "ыэъё",
  stopwords: new Set(
    (
      "и в во на с со к ко у о об от до по за из изо для без над под при про через между а но или либо " +
      "да нет не ни же ли бы то это этот эта эти тот та те так как что чтобы кто где когда зачем почему " +
      "какой какая какие чем там тут здесь уже еще ещё был была были было быть есть будет он она оно они " +
      "мы вы ты я его ее её их им ему ей нас вас все всё весь вся всех свой своя свои также тоже очень " +
      "можно нужно надо"
    )
      .split(" ")
      .map(yoToYe),
  ),
};

/** Ukrainian: picked by book language or by its distinctive letters, never the Cyrillic default. */
export const uk: LanguagePack = {
  id: "uk",
  version: 1,
  script: "Cyrillic",
  distinctiveLetters: "іїєґ",
  stopwords: new Set(
    (
      "і й та або чи але а що щоб як коли де куди хто який яка яке які це цей ця ці той те ті там тут " +
      "вже ще не ні так також теж дуже можна треба потрібно був була було були бути є буде він вона " +
      "воно вони ми ви ти я його її їх їм йому їй нас вас все всі весь вся свій своя свої в у на з із " +
      "зі до від по за для без над під при про через між"
    ).split(" "),
  ),
};

/** Every compiled-in pack; Cyrillic text of another language keeps the Russian stemming. */
export const PACKS: readonly LanguagePack[] = [en, ru, uk];

/** The stop words of every pack together: topicless words, whatever the language of a query. */
export const STOPWORDS: ReadonlySet<string> = new Set(PACKS.flatMap((p) => [...p.stopwords]));
