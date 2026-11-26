// Ambient types for snowball-stemmers (ISC, a pure-JS port of the official Snowball stemmers).
// The package ships no .d.ts, so this declares the one call the Stemmer adapter makes.
declare module "snowball-stemmers" {
  interface SnowballStemmer {
    stem(word: string): string;
  }
  const snowball: { newStemmer(language: string): SnowballStemmer };
  export default snowball;
}
