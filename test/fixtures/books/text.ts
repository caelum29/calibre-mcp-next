// Deterministic prose for fixture books: the same chapters every run, with a searchable marker in
// each chapter so a test can find where a passage went (`marker-<id>-ch2`).

export interface Chapter {
  title: string;
  paragraphs: string[];
}

const SENTENCES = [
  "The lighthouse keeper counted the ships that passed in the night.",
  "Nobody on the shore knew why the lamp had been lit a day early.",
  "A short letter, folded twice, lay under the brass telescope.",
  "By morning the fog had lifted and the harbour looked ordinary again.",
  "She wrote the date in the margin, as she always did, and closed the book.",
  "The ferry horn sounded twice, which meant the tide was turning.",
  "He remembered the first rule of the island: never leave a gate open.",
  "Rain drummed on the slate roof while the kettle began to sing.",
];

/** `count` chapters of three paragraphs each; `id` makes the markers unique per book. */
export function chapters(id: string, count = 3): Chapter[] {
  return Array.from({ length: count }, (_, i) => {
    const n = i + 1;
    const pick = (offset: number): string =>
      [0, 1, 2].map((k) => SENTENCES[(i * 3 + offset + k) % SENTENCES.length]).join(" ");
    return {
      title: `Chapter ${n}`,
      paragraphs: [pick(0), `The marker for this chapter is marker-${id}-ch${n}. ${pick(1)}`, pick(2)],
    };
  });
}

/** Cyrillic chapters, for tests of encodings and file names. */
export function cyrillicChapters(id: string): Chapter[] {
  return [1, 2].map((n) => ({
    title: `Глава ${n}`,
    paragraphs: [
      `Маяк стоял на краю острова, и смотритель каждый вечер зажигал лампу. Маркер: marker-${id}-ch${n}.`,
      "Туман рассеялся к утру, и гавань снова выглядела обычной. Паром дал два гудка.",
    ],
  }));
}

/** Lines of prose that give a one-page PDF a text layer: over 200 non-white-space characters (#307). */
export const PAGE_LINES = SENTENCES.slice(0, 5);

/** The same lines as one paragraph: the raw text of a PDF page a fake converter returns. */
export const PAGE_OF_PROSE = PAGE_LINES.join(" ");
