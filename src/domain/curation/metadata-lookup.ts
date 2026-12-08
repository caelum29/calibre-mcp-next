// A metadata lookup (ADR-0041): Calibre's metadata sources asked about one Book through the Content
// Server's `/metadata-download` (Calibre 9.19+), and the Books they found, best match first. Nothing
// is written: a later Metadata proposal picks from the candidates. Shapes as #457 recorded them.

/** The first Calibre whose Content Server looks metadata up (`/metadata-download`). */
export const METADATA_LOOKUP_SINCE = "9.19";

/** What a lookup asks the sources for; Calibre refuses a lookup with none of the three. */
export interface LookupQuery {
  title?: string;
  authors?: string[];
  /** By identifier type (`isbn`, `amazon`); an ISBN alone is the most precise lookup. */
  identifiers?: Record<string, string>;
}

/** One Book the sources found, merged across them by Calibre; only the Fields some source gave. */
export interface LookupCandidate {
  title?: string;
  authors?: string[];
  publisher?: string;
  /** The publication day, `YYYY-MM-DD`: Calibre sends only the date. */
  published?: string;
  series?: { name: string; index: number };
  /** Stars, ½ to 5 in half steps, as a Book's rating; absent when no source rated it. */
  rating?: number;
  tags?: string[];
  identifiers?: Record<string, string>;
  /** Language names in the Content Server's own language (`English`), not the codes a Book holds. */
  languages?: string[];
  /** HTML from the web, untrusted. */
  comments?: string;
}

/** What one lookup found. */
export interface MetadataLookup {
  /** Best match first, as Calibre ranks them; empty when no source found the Book. */
  candidates: LookupCandidate[];
  /** Fields the Library's owner told Calibre never to take from downloaded metadata (`tags`). */
  ignoredFields: string[];
}
