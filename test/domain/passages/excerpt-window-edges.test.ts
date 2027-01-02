// The edges of the excerpt's window that the Old server's cases leave open: which of two windows wins, and the exact
// lengths at which a window moves.
import { describe, expect, it } from "vitest";
import { createSnowballStemmer } from "../../../src/adapters/matching/snowball-stemmer.js";
import { excerptWindow } from "../../../src/domain/passages/excerpt-window.js";

const stemmer = createSnowballStemmer();
const startOf = (text: string, question: string, width: number): number =>
  excerptWindow(text, question, { width, stemmer }).start;

const FILLER = "Salt is dry. ".repeat(6);

describe("the window that wins", () => {
  it("holds the most weight of distinct words, be it neither the first nor the last", () => {
    const text = `Raft is one. ${FILLER}Raft met Paxos. ${FILLER}The lens is clear. ${FILLER}`;
    expect(startOf(text, "raft paxos lens", 40)).toBe(text.indexOf("Raft met"));
  });

  it("is the earliest of equal ones", () => {
    const text = `${FILLER}Paxos is one. ${FILLER}The lens is clear. ${FILLER}`;
    expect(startOf(text, "paxos lens", 40)).toBe(text.indexOf("Paxos"));
  });

  it("may open at a word that is half as rare as the rarest", () => {
    const text = `${FILLER}Raft is one. Paxos is two. ${FILLER}Raft again. ${FILLER}`;
    expect(startOf(text, "raft paxos", 40)).toBe(text.indexOf("Raft is one"));
  });

  it("does not count a word that it cuts at its end", () => {
    const text = `${FILLER}Raft is one more. Paxos has a lens. ${FILLER}`;
    // 20 characters end inside Paxos
    expect(startOf(text, "raft paxos lens", 20)).toBe(text.indexOf("Paxos"));
  });
});

describe("the words that count", () => {
  const text = `${FILLER}We go for oil. О чем это. ${FILLER}`;

  it.each([
    ["three letters count", "oil", text.indexOf("We go")],
    ["two letters do not", "go", 0],
    ["a stop word written with ё is one", "чём", 0],
  ])("%s", (_, question, start) => {
    expect(startOf(text, question, 40)).toBe(start);
  });
});

describe("where a window starts", () => {
  it("is 0 for a text of exactly the width, also when it opens inside a sentence", () => {
    const text = "end of it. Then the lamp is lit once more";
    expect(excerptWindow(text, "nothing", { width: text.length, stemmer })).toEqual({ start: 0, text });
  });

  it("is the next sentence of a head that leaves exactly two thirds of the width", () => {
    const text = `${"a".repeat(18)}. ${"B".repeat(20)}`;
    expect(startOf(text, "nothing", 30)).toBe(20);
    expect(startOf(text.slice(0, -1), "nothing", 30)).toBe(0);
  });

  it("is 0 for a word of the first sentence", () => {
    expect(startOf(`The keeper met Paxos. ${FILLER}`, "paxos", 40)).toBe(0);
  });
});

describe("where a window near the end starts, 30 wide", () => {
  const lead = "one two three four five six seven eight nine ten. ";

  it("is where the width begins, when a sentence starts there", () => {
    const end = "Salt dry. Paxos kept lamps lit";
    expect(end).toHaveLength(30);
    expect(startOf(lead + end, "paxos", 30)).toBe(lead.length);
  });

  it("is the sentence that leaves exactly two thirds of the width", () => {
    const end = "Paxos kept the lamps";
    expect(end).toHaveLength(20);
    expect(startOf(lead + end, "paxos", 30)).toBe(lead.length);
  });

  it("is the next word when the sentence leaves less and the width begins inside a word", () => {
    const text = `${lead}Paxos kept a lamp.`;
    // 30 characters from the end is the last letter of "eight"
    const start = text.length - 30;
    expect(text.slice(start, start + 6)).toBe("t nine");
    expect(startOf(text, "paxos", 30)).toBe(text.indexOf("nine"));
  });

  it("is no sentence one letter after the start of a line", () => {
    // 30 characters from the end is the second letter of "seven", too near the end for the sentence of Paxos
    const text = "one two three four five six\nseven eight. Paxos kept lamps u";
    expect(text.slice(-32, -28)).toBe("\nsev");
    expect(startOf(text, "paxos", 30)).toBe(text.indexOf("eight"));
  });
});

// the characters whose halves are the first and the last surrogates
it.each(["𝔸", "\u{10000}", "\u{10FFFF}"])("ends before a surrogate pair that it would split, %j", (pair) => {
  const text = `Paxos sees ${pair} and then all the rest of it. ${FILLER}`;
  expect(excerptWindow(text, "paxos", { width: 12, stemmer }).text).toBe("Paxos sees ");
});

it("starts at the first sentence of a text that opens with a space inside one", () => {
  const text = ` came by boat. ${FILLER}`;
  expect(startOf(text, "paxos", 40)).toBe(text.indexOf("Salt"));
});

it("starts at 1 when a line break is all that the width leaves out", () => {
  const text = "\nDry. Paxos kept the lamps lit all night long.";
  expect(startOf(text, "paxos", text.length - 1)).toBe(1);
});
