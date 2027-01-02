// The Figures of one Format of a Book with what the Place of each is found from. A domain service for the tools that
// name Figures, since use-cases never call each other (ADR-0019).
import { ok, type Result } from "../kernel/result.js";
import { bookPlaces, type BookPlaces, type PlacedText } from "../outline/place.js";
import type { BookFigures } from "./book-figures.js";

/** The ports of Figures and Book texts as this step uses them, since domain/ cannot import a port. */
interface FigureSourcePorts<Request, Failure> {
  inventories: {
    figures: (
      request: Request,
    ) => Promise<Result<{ inventory: BookFigures | undefined; textFingerprint: string }, Failure>>;
  };
  texts: { bookText: (request: Request) => Promise<Result<PlacedText & { textFingerprint: string }, Failure>> };
}

/** The Figures of one Format, and what the Place of each is found from. */
export interface PlacedFigures {
  inventory: BookFigures;
  textFingerprint: string;
  /** Undefined when the offsets of the Figures point into another text. */
  places: BookPlaces | undefined;
}

/**
 * The Figures of the Format `request` names and the Places of its text, both from the cache after the first read;
 * undefined for a Format without an inventory.
 */
export async function placedFigures<Request, Failure>(
  { inventories, texts }: FigureSourcePorts<Request, Failure>,
  request: Request,
): Promise<Result<PlacedFigures | undefined, Failure>> {
  const found = await inventories.figures(request);
  if (!found.ok) return found;
  const { inventory, textFingerprint } = found.value;
  if (!inventory) return ok(undefined);
  const text = await texts.bookText(request);
  if (!text.ok) return text;
  // the file was replaced between the two reads: the offsets point into the text before it
  const sameText = text.value.textFingerprint === textFingerprint;
  return ok({ inventory, textFingerprint, places: sameText ? bookPlaces(text.value) : undefined });
}
