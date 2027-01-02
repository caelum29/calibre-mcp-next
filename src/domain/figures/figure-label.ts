// Which Figures a label names (GLOSSARY: Figure label): "3-2", "Fig. 3.2" and "Рис. 3.2" are one label, and two
// Figures of a Book can carry it. Pure.
import { canonicalLabel } from "./captions.js";
import type { Figure } from "./book-figures.js";

// the words a Caption starts with; "Table 3.2" keeps its word, so that it names no Figure
const FIGURE_WORD = /^(?:figure|fig|рисунок|рис)\.?\s*/iu;

/** The number of a label in the form two are compared in; a letter after it counts. */
const numberOf = (label: string): string =>
  canonicalLabel(
    label
      .trim()
      .replace(FIGURE_WORD, "")
      .replace(/[.:,]+$/u, ""),
  ).toLowerCase();

/** The Figures that the labels of a call name. */
export interface LabelledFigures {
  /** The first ones of each label, as many as were allowed. */
  chosen: Figure[];
  /** The others that carry one of the labels. */
  rest: Figure[];
  /** The labels no Figure has, as the call gave them. */
  notFound: string[];
}

/** At most `max` of the `figures` that `labels` name: the first of each label, then the second of each, and so on. */
export function figuresByLabel(figures: readonly Figure[], labels: readonly string[], max: number): LabelledFigures {
  const matches = labels.map((label) => {
    const number = numberOf(label);
    return figures.filter((figure) => numberOf(figure.label) === number);
  });
  const depth = Math.max(0, ...matches.map((found) => found.length));
  const inTurn = Array.from({ length: depth }, (_, turn) => matches.flatMap((found) => found.slice(turn, turn + 1)));
  const named = [...new Set(inTurn.flat())];
  return {
    chosen: named.slice(0, max),
    rest: named.slice(max),
    notFound: [...new Set(labels.filter((_, i) => matches[i]?.length === 0))],
  };
}
