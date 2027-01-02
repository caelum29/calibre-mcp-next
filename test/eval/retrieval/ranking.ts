// The one interface the retrieval eval asks a ranking through: index a Book, then ask one query in one
// mode and get Book ids, spans or Figure ids back. A porting step connects the server's ranking to it.

/** The three tiers of the Baseline (ADR-0057): the hash embedder, and the models with the rerank on and off. */
export const TIERS = ["hash", "rerank-on", "rerank-off"] as const;
export type Tier = (typeof TIERS)[number];

/** The modes every Golden query is asked in: both halves fused, and each half alone. */
export const MODES = ["hybrid", "vector", "keyword"] as const;
export type Mode = (typeof MODES)[number];

/** A Figure of a corpus Book, as its inventory lists it. */
export interface CorpusFigure {
  index: number;
  page: number;
  captioned: boolean;
  label: string;
  caption: string;
}

/**
 * A Book of the retrieval corpus. Its text holds no Figure marker: the ranking places one per Figure as for a
 * PDF, where every Figure of the corpus is on page 1.
 */
export interface CorpusBook {
  bookId: number;
  title: string;
  authors: readonly string[];
  language: string;
  text: string;
  figures: readonly CorpusFigure[];
}

/** One query in one mode. `bookId` asks inside that Book; `figures` asks for Figures. */
export interface Question {
  query: string;
  mode: Mode;
  bookId?: number;
  figures: boolean;
}

/**
 * A ranked hit: a Book, or inside one Book the span of a Passage in the text that holds figure markers, or a
 * Figure of a Book.
 */
export type Hit = { bookId: number } | { start: number; end: number } | { bookId: number; figure: number };

/** What the eval needs of a ranking. */
export interface Ranking {
  indexBook(book: CorpusBook): Promise<void>;
  /** The top hits of one question, best first. */
  ask(question: Question): Promise<readonly Hit[]>;
}

/** The ranking of one tier, or why that tier cannot run. */
export type Connect = (tier: Tier) => Promise<{ ranking: Ranking } | { missing: string }>;
