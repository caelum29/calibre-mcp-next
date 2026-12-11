// Types for score.mjs, so the TypeScript tests can import it without allowJs.
import type { Section } from "./body.mjs";

/** The closing ticket's triage label, `none` without one. */
export type TicketLabel = "afk" | "hitl" | "none";

/** One PR as the scorer needs it: its hard triggers, its ticket's label and its items with Artem's decisions. */
export interface PrRecord {
  number: number;
  triggers: string[];
  ticket: TicketLabel;
  items: { id: string; section: Section; decision?: string }[];
}

/** The classifier's label. */
export type Label = "routine" | "critical";

/** One verdict of the classifier, as its rubric defines it. */
export interface Verdict {
  item: string;
  kind: "deviation" | "frozen";
  label: Label;
  rule: string;
  why: string;
  frozenKind?: 1 | 2 | 3 | 4;
}

/** A Deviation the report lists, with its verdict when it has one. */
export interface ListedItem {
  pr: number;
  item: string;
  decision: string;
  label?: Label;
  rule?: string;
  why?: string;
}

/** Accepted and overridden Deviations in one cell of the table. */
export interface Cell {
  accepted: number;
  overridden: number;
}

/** The report's data, PASS or FAIL included (#587 decision 6). */
export interface Score {
  deviations: { total: number; cells: Record<Label | "unlabelled", Cell> };
  /** Overridden Deviations not labelled critical. */
  dangerous: ListedItem[];
  /** Decisions the parser could not read, counted as overrides. */
  unreadable: ListedItem[];
  overridden: { critical: number; total: number };
  prs: {
    total: number;
    triggered: number;
    untriggered: number;
    criticalUntriggered: number;
    share: number;
    load: number;
  };
  pass: boolean;
  overridesByTicket: Record<TicketLabel, { prs: number; overrides: number }>;
  /** Accepted and overridden Deviations per rule and label, the most used rule first. */
  rules: ({ rule: string; label: Label } & Cell)[];
  frozen: {
    total: number;
    rows: { frozenKind: 1 | 2 | 3 | 4; routine: number; critical: number }[];
    unlabelled: number;
  };
}

/** The share of PRs no hard trigger reaches that critical labels may fall on. */
export const SHARE_BAR: number;

/** The report's data for `prs` and the classifier's `verdicts` per PR number; a missing verdict fails closed. */
export function score(prs: readonly PrRecord[], verdicts: ReadonlyMap<number, readonly Verdict[]>): Score;
