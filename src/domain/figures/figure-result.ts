// What a result of calibre_get_figures says beside its images. An image is named in the text and in structuredContent,
// never by its order: a client may move the images of a result, and may show the model one of the two channels. Pure.
import { UNTRUSTED_FENCE_LEGEND, type UntrustedFence } from "../book-text/untrusted-fence.js";
import { cut, oneLine } from "../kernel/one-line.js";
import { MAX_FIGURES, SMALLER_SIDES } from "./figure-image.js";
import { sectionTitles } from "./figure-list.js";
import type { NamedFigures, ShownFigure, ShownFigures, SkippedFigure, SkipReason } from "./shown-figures.js";

// a name that matches nothing is the call's own argument, which may be anything
const NAME_CHARS = 60;

/** A Caption as both channels show it: whole, since calibre_list_figures cuts it. */
export const shownCaption = (caption: string): string => oneLine(caption);

/** The names that match nothing, as both channels show them. */
export const notFoundNames = ({ notFound }: ShownFigures): string[] =>
  notFound.map((name) => cut(oneLine(name), NAME_CHARS));

/** Why a Figure that was found has no image, and what to do about it. */
export function describeSkip(reason: SkipReason): string {
  switch (reason.code) {
    case "over_limit":
      return `a call shows up to ${MAX_FIGURES} images: pass its handle in another call`;
    case "too_large":
      return reason.alone
        ? `its image is too large for a result, even at ${SMALLER_SIDES.at(-1)} pixels: tell the user`
        : "its image does not fit beside the others: ask for it alone in another call";
    case "unread":
      return `it could not be drawn (${reason.detail}): ${reason.retryable ? "ask for it again in another call" : "tell the user"}`;
  }
}

/** The block before an image: what it is called in the rest of the result. */
export const imageTitle = ({ name }: Pick<ShownFigure, "name">): string => `Image: ${name}`;

const HOW_TO_NAME = {
  pages: "A page is named by its number in the PDF, counted from 1, not by the one printed on it.",
  labels: "To find a Figure by another label use calibre_list_figures; to see a page without one pass pages.",
};

/** What to do with the result; both channels end with it. */
export function nextStep(shown: ShownFigures, by: NamedFigures["by"]): string {
  const look =
    shown.figures.length === 0
      ? "No image is in this result, so describe none."
      : "The images are attached to this result, each under its name. Look at them before you answer, and say only what they show; if you cannot see one, say so.";
  // a handle that matches nothing fails the call
  const hint = shown.notFound.length === 0 || by === "handles" ? [] : [HOW_TO_NAME[by]];
  return [...hint, look].join(" ");
}

/** The lines of one image: what is known of it, then its section's titles and its Caption inside one fence. */
function figureLines({ name, format, handle, caption, section }: ShownFigure, fence: UntrustedFence): string {
  const facts = [
    `- ${name} (${format})`,
    ...(section ? [`section ${section.start}–${section.end} (its titles are the first line)`] : []),
    ...(caption === "" ? ["printed without Caption text"] : []),
    ...(handle === null ? [] : [`handle ${handle}`]),
  ].join(", ");
  const bookText = [...(section ? [sectionTitles(section.label)] : []), ...(caption ? [shownCaption(caption)] : [])];
  return bookText.length === 0 ? facts : `${facts}:\n${fence.wrap(bookText.join("\n"))}`;
}

const skippedLine = ({ name, handle, reason }: SkippedFigure): string =>
  `- ${name}${handle === null ? "" : `, handle ${handle}`}: ${describeSkip(reason)}`;

function skippedLines({ skipped, skippedCount }: ShownFigures): string[] {
  if (skippedCount === 0) return ["Found but not shown: 0."];
  const which = skipped.length < skippedCount ? `, the first ${skipped.length} of them` : "";
  return [`Found but not shown: ${skippedCount}${which}:`, ...skipped.map(skippedLine)];
}

/** The result as text: its images by name, what was not found or not shown, and the next step last. */
export function formatShownFigures(
  shown: ShownFigures,
  { by, fence }: { by: NamedFigures["by"]; fence: UntrustedFence },
): string {
  const { libraryId, figures } = shown;
  const names = notFoundNames(shown);
  const hasBookText = figures.some(({ caption, section }) => caption || section);
  return [
    `${figures.length} ${figures.length === 1 ? "image" : "images"}, Library ${libraryId}.`,
    ...(hasBookText ? [UNTRUSTED_FENCE_LEGEND] : []),
    ...figures.map((figure) => figureLines(figure, fence)),
    ...(names.length === 0 ? [] : [`Not found: ${names.join("; ")}.`]),
    ...skippedLines(shown),
    nextStep(shown, by),
  ].join("\n");
}
