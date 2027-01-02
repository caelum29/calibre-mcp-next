// A Language pack's data: what the domain knows of one language. Its stemmer is no part of it: an
// algorithm sits behind the Stemmer port, and this type names the languages that port can be asked for.

/** The languages that have a Language pack. */
export type LanguageId = "en" | "ru" | "uk";
