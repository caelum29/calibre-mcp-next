// A DOM small enough for node:vm that keeps a real tree, so a test can select text in it (#719): elements,
// text nodes, and the parts of Range and Selection a view reads a selection with. Boundary points compare
// and clone as the DOM standard says, <br> included, since pdf.js ends each printed line with one.

type Listener = (event: object) => void;

/** A node of the tree; `data` is set on a text node only. */
class StubNode {
  parentNode: StubElement | null = null;
  childNodes: StubNode[] = [];
  constructor(
    readonly nodeType: number,
    readonly nodeName: string,
  ) {}

  /** Where the node lies from the root: the index at each level. */
  path(): number[] {
    return this.parentNode ? [...this.parentNode.path(), this.parentNode.childNodes.indexOf(this)] : [];
  }

  get length(): number {
    return this.childNodes.length;
  }

  get textContent(): string {
    return this.childNodes.map((child) => child.textContent).join("");
  }

  /** A copy of what lies from `from` to `to`, each a path; the node itself is at `at`. */
  clonePart(at: number[], from: number[], to: number[]): StubNode {
    const copy = new StubNode(this.nodeType, this.nodeName);
    this.childNodes.forEach((child, i) => {
      const start = [...at, i];
      const inside = order([...at, i + 1], from) > 0 && order(start, to) < 0;
      if (inside) copy.childNodes.push(child.clonePart(start, from, to));
    });
    return copy;
  }
}

class StubText extends StubNode {
  constructor(public data: string) {
    super(3, "#text");
  }

  override get length(): number {
    return this.data.length;
  }

  override get textContent(): string {
    return this.data;
  }

  override clonePart(at: number[], from: number[], to: number[]): StubText {
    const offsetIn = (point: number[], outside: number) => {
      const inside = point.length > at.length && at.every((step, i) => point[i] === step);
      return inside ? (point[at.length] ?? outside) : outside;
    };
    return new StubText(this.data.slice(offsetIn(from, 0), offsetIn(to, this.data.length)));
  }
}

/** An element as far as the Reader's and the Book card's scripts touch one. */
export class StubElement extends StubNode {
  readonly #listeners = new Map<string, Listener>();
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  readonly style = { setProperty: () => undefined };
  value = "";
  src = "";
  className = "";
  hidden = false;
  disabled = false;
  clientWidth = 612;
  width = 0;
  height = 0;
  clientHeight = 0;
  offsetHeight = 0;
  scrollTop = 0;
  /** How often the view asked for the element to be brought into sight. */
  scrolledTo = 0;

  constructor(readonly tag = "div") {
    super(1, tag.toUpperCase());
  }

  get children(): StubNode[] {
    return this.childNodes;
  }

  override get textContent(): string {
    return super.textContent;
  }

  override set textContent(text: string) {
    this.replaceChildren(...(text === "" ? [] : [new StubText(text)]));
  }

  append(child: StubNode): void {
    child.parentNode = this;
    this.childNodes.push(child);
  }

  appendChild(child: StubNode): StubNode {
    this.append(child);
    return child;
  }

  replaceChildren(...children: StubNode[]): void {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    for (const child of children) this.append(child);
  }

  addEventListener(type: string, listener: Listener): void {
    this.#listeners.set(type, listener);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  focus(): void {}

  /** Where the element stands: a stub lays nothing out, so a test that needs places says them. */
  getBoundingClientRect(): { top: number } {
    return { top: 0 };
  }

  scrollIntoView(): void {
    this.scrolledTo += 1;
  }

  fire(type: string): void {
    this.#listeners.get(type)?.({ target: this, preventDefault: () => undefined });
  }
}

/** Which of two paths comes first in the tree: a point before a child comes before what is inside it. */
function order(a: number[], b: number[]): number {
  const at = a.findIndex((step, i) => step !== b[i]);
  if (at === -1) return a.length - b.length;
  const other = b[at];
  return other === undefined ? 1 : (a[at] ?? 0) - other;
}

/** A place in the tree: a text node and a character, or an element and a child. */
interface Point {
  node: StubNode;
  offset: number;
}

const pathOf = ({ node, offset }: Point): number[] => [...node.path(), offset];

export class StubRange {
  readonly START_TO_START = 0;
  readonly END_TO_END = 2;
  #start: Point;
  #end: Point;

  constructor(start: Point, end: Point = start) {
    this.#start = start;
    this.#end = end;
  }

  get startContainer(): StubNode {
    return this.#start.node;
  }
  get startOffset(): number {
    return this.#start.offset;
  }
  get endContainer(): StubNode {
    return this.#end.node;
  }
  get endOffset(): number {
    return this.#end.offset;
  }
  get collapsed(): boolean {
    return order(pathOf(this.#start), pathOf(this.#end)) === 0;
  }

  /** A start past the end takes the end with it, and an end before the start takes the start. */
  setStart(node: StubNode, offset: number): void {
    this.#start = { node, offset };
    if (order(pathOf(this.#start), pathOf(this.#end)) > 0) this.#end = this.#start;
  }
  setEnd(node: StubNode, offset: number): void {
    this.#end = { node, offset };
    if (order(pathOf(this.#start), pathOf(this.#end)) > 0) this.#start = this.#end;
  }

  selectNodeContents(node: StubNode): void {
    this.#start = { node, offset: 0 };
    this.#end = { node, offset: node.length };
  }

  cloneRange(): StubRange {
    return new StubRange(this.#start, this.#end);
  }

  compareBoundaryPoints(how: number, other: StubRange): number {
    const mine = how === this.START_TO_START ? this.#start : this.#end;
    const theirs = how === this.START_TO_START ? other.#start : other.#end;
    return Math.sign(order(pathOf(mine), pathOf(theirs)));
  }

  /** The text nodes glued together, as Range.toString() gives them: a <br> says nothing. */
  toString(): string {
    return this.cloneContents().textContent;
  }

  cloneContents(): StubNode {
    let root = this.#start.node;
    while (root.parentNode) root = root.parentNode;
    return root.clonePart([], pathOf(this.#start), pathOf(this.#end));
  }
}

const isText = (node: StubNode): node is StubText => node.nodeType === 3;

/** The text nodes and line ends under `node`, in order. */
const leaves = (node: StubNode): StubNode[] =>
  isText(node) || node.nodeName === "BR" ? [node] : node.childNodes.flatMap((child) => leaves(child));

/** The text under `node` as printed, a line end for each <br>. */
export const printed = (node: StubNode): string =>
  leaves(node)
    .map((leaf) => (isText(leaf) ? leaf.data : "\n"))
    .join("");

/** The place of character `index` of {@link printed}, always in a text node, as a mouse puts it. */
function pointAt(node: StubNode, index: number, atEnd: boolean): Point {
  let left = index;
  for (const leaf of leaves(node)) {
    const size = isText(leaf) ? leaf.length : 1;
    if (isText(leaf) && (atEnd ? left <= size : left < size)) return { node: leaf, offset: left };
    left -= size;
  }
  throw new Error(`no character ${index} under the node`);
}

/** The range over the first place `words` stand under `node`, line ends included. */
export function rangeOver(node: StubNode, words: string): StubRange {
  const from = printed(node).indexOf(words);
  if (from < 0) throw new Error(`not on the page: ${words}`);
  return new StubRange(pointAt(node, from, false), pointAt(node, from + words.length, true));
}

/** The document and window of one view: its elements by id, and what the human has selected. */
export function stubPage() {
  const body = new StubElement("body");
  const elements = new Map<string, StubElement>();
  const byId = (id: string): StubElement => {
    let element = elements.get(id);
    if (!element) {
      element = new StubElement();
      elements.set(id, element);
      body.append(element);
    }
    return element;
  };
  let selected: StubRange | null = null;
  const selection = {
    get rangeCount() {
      return selected ? 1 : 0;
    },
    get isCollapsed() {
      return selected?.collapsed ?? true;
    },
    getRangeAt: () => selected,
  };
  const listeners = new Map<string, Listener>();
  const document = {
    getElementById: byId,
    createElement: (tag: string) => new StubElement(tag),
    createTextNode: (data: string) => new StubText(data),
    createRange: () => new StubRange({ node: body, offset: 0 }),
    getSelection: () => selection,
    documentElement: Object.assign(new StubElement("html"), { scrollHeight: 0, scrollWidth: 0 }),
    body: new StubElement("body"),
  };
  const window = {
    devicePixelRatio: 1,
    getSelection: () => selection,
    // selectionchange is fired at the document and does not bubble, so only a capturing listener here hears it
    addEventListener: (type: string, listener: Listener, capture = false) => {
      if (type !== "selectionchange" || capture) listeners.set(type, listener);
    },
  };
  return {
    byId,
    window,
    document,
    /** A message from the frame the view sits in. */
    post: (event: object) => listeners.get("message")?.(event),
    /** The host gives the view's frame another size. */
    resize: () => listeners.get("resize")?.({}),
    /** What the browser does when the selection changes: `range` null when nothing is selected any more. */
    select: (range: StubRange | null) => {
      selected = range;
      listeners.get("selectionchange")?.({});
    },
  };
}
