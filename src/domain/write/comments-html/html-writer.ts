// The output side of the Comments sanitiser (ADR-0049): it writes only tags it builds itself from
// the allow-list, escapes every piece of text, keeps the open elements to close them in order,
// and wraps text outside any block element in a <p>, so the value always starts with `<`.
import { attributesOf, hrefOf } from "./attributes.js";
import { escapeText } from "./escape.js";

/** Elements a Book's Comments may hold (ADR-0049). */
export const ALLOWED_ELEMENTS: ReadonlySet<string> = new Set([
  ..."p br hr b strong i em u s sub sup ul ol li a blockquote pre code table thead tbody tr th td".split(" "),
  ..."h1 h2 h3 h4 h5 h6".split(" "),
]);

/** Allowed elements that sit inside a paragraph: outside any block element they open one. */
const INLINE: ReadonlySet<string> = new Set("b strong i em u s sub sup a code br".split(" "));

const VOID: ReadonlySet<string> = new Set(["br", "hr"]);

/**
 * Removed elements that end a paragraph, as a browser shows them: `<div>a</div><div>b</div>` stays
 * two paragraphs once the divs are gone.
 */
const BREAKS: ReadonlySet<string> = new Set(
  "div section article header footer aside nav main figure figcaption address center dl dt dd details summary".split(
    " ",
  ),
);

/** One open element; `implicit` is a <p> the writer opened around loose text. */
interface OpenElement {
  name: string;
  implicit: boolean;
}

/** What the sanitiser gives: the HTML to store and what it removed, each named once. */
export interface SanitisedHtml {
  /** "" or a value that starts with `<`. */
  html: string;
  /** Elements as `<img>`, attributes as `class=`, link schemes as `href=javascript:`, comments as `<!-- -->`. */
  removed: string[];
}

/**
 * Writes sanitised HTML token by token. `lines` is for input with no allowed tag: each non-empty
 * line becomes a <p>.
 */
export class HtmlWriter {
  #out = "";
  #lines = false;
  readonly #open: OpenElement[] = [];
  /** How many elements of each name are open: a closing tag with none open costs no search. */
  readonly #openCount = new Map<string, number>();
  readonly #removed = new Set<string>();

  /** A writer for one input; `lines` when the input holds no allowed tag. */
  static forInput(lines: boolean): HtmlWriter {
    const writer = new HtmlWriter();
    writer.#lines = lines;
    return writer;
  }

  /** Records what was removed; the result names each once, in the order first met. */
  remove(label: string): void {
    this.#removed.add(label);
  }

  /** Text between tags, escaped. */
  text(raw: string): void {
    if (this.#lines) {
      this.#byLine(raw);
      return;
    }
    // whitespace between blocks stays outside them; the rest opens a paragraph unless one is open
    const rest = raw.trimStart();
    this.#out += raw.slice(0, raw.length - rest.length);
    if (rest === "") return;
    this.#paragraph();
    this.#out += escapeText(rest);
  }

  /** One tag of an element on or off the allow-list; `attrs` is what follows its name. */
  tag(name: string, closing: boolean, attrs: string): void {
    if (!ALLOWED_ELEMENTS.has(name)) {
      this.remove(`<${name}>`);
      if (BREAKS.has(name)) this.#endParagraph();
    } else if (closing) {
      this.#close(name);
    } else {
      this.#openTag(name, attrs);
    }
  }

  /** The HTML with every element still open closed, and what was removed. */
  finish(): SanitisedHtml {
    // the last line of plain text has no line break after it to trim its end; once, so linear
    if (this.#lines) this.#out = this.#out.trimEnd();
    this.#closeFrom(0);
    return { html: this.#out.trim(), removed: [...this.#removed] };
  }

  #byLine(raw: string): void {
    const lines = raw.replaceAll(/\r\n?/g, "\n").split("\n");
    lines.forEach((line, index) => {
      if (index > 0) this.#endParagraph();
      const ended = index < lines.length - 1; // a line break follows: its paragraph ends here
      const start = this.#open.length === 0 ? line.trimStart() : line;
      const piece = ended ? start.trimEnd() : start;
      if (piece === "") return;
      this.#paragraph();
      this.#out += escapeText(piece);
    });
  }

  #openTag(name: string, attrs: string): void {
    let kept = "";
    for (const attribute of attributesOf(attrs)) {
      const href = name === "a" && attribute.name === "href" && kept === "" ? hrefOf(attribute.value) : undefined;
      if (href?.ok) kept = href.attribute;
      else this.remove(href?.removed ?? `${attribute.name}=`);
    }
    if (INLINE.has(name)) this.#paragraph();
    else this.#endParagraph();
    this.#out += `<${name}${kept}>`;
    if (!VOID.has(name)) this.#push({ name, implicit: false });
  }

  #close(name: string): void {
    // a closing tag with nothing open to close is dropped
    if ((this.#openCount.get(name) ?? 0) === 0) return;
    // linear overall: every element the search passes is closed with it
    this.#closeFrom(this.#open.findLastIndex((element) => element.name === name));
  }

  #push(element: OpenElement): void {
    this.#open.push(element);
    this.#openCount.set(element.name, (this.#openCount.get(element.name) ?? 0) + 1);
  }

  #closeFrom(at: number): void {
    while (this.#open.length > at) {
      const element = this.#open.pop();
      if (!element) return; // unreachable: the stack is longer than `at`
      this.#openCount.set(element.name, (this.#openCount.get(element.name) ?? 1) - 1);
      this.#out += `</${element.name}>`;
    }
  }

  /** Opens a <p> around loose text, unless an element is open already. */
  #paragraph(): void {
    if (this.#open.length > 0) return;
    this.#out += "<p>";
    this.#push({ name: "p", implicit: true });
  }

  /** Closes the <p> opened around loose text, when nothing else is open inside it. */
  #endParagraph(): void {
    if (this.#open.length !== 1 || this.#open[0]?.implicit !== true) return;
    this.#closeFrom(0);
  }
}
