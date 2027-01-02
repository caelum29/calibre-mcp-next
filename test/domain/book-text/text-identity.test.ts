// A Book text's identity (#914): the Text fingerprint, and the golden test that ties what the
// normalisation makes to the Text rules version. The samples are excerpts of public-domain Books of
// the Test library as each converter gave them, plus one hand-written line for every rule.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONVERTER_LABELS, type ConverterLabel } from "../../../src/domain/book-text/converter-label.js";
import { normaliseText, ruleSetsFor } from "../../../src/domain/book-text/normalise.js";
import type { RuleSet } from "../../../src/domain/book-text/normalise/rules.js";
import { TEXT_RULES_VERSION, textFingerprint } from "../../../src/domain/book-text/text-identity.js";
import { SYNTHETIC } from "../../fixtures/book-text/synthetic.js";

const SAMPLES: Record<ConverterLabel, string> = {
  pdftotext: "pdftotext.txt",
  "ebook-convert": "ebook-convert.txt",
  "ebook-convert:plain": "ebook-convert-plain.txt",
  raw: "raw.txt",
};

const rawOf = (label: ConverterLabel): string =>
  `${readFileSync(new URL(`../../fixtures/book-text/golden/${SAMPLES[label]}`, import.meta.url), "utf8")}\n\n${SYNTHETIC}`;

// A changed fingerprint here means the server now makes another text of the same file: raise
// TEXT_RULES_VERSION and add a row for it. Never edit the row of a version that has shipped.
const FINGERPRINTS = new Map<number, Record<ConverterLabel, string>>([
  [
    1,
    {
      pdftotext: "29dfbacc12673ad14f8cd8f0289fef8f66ba5dbbf84d1ae5f39f3d79c1768fb1",
      "ebook-convert": "448afdff567797e2d19f5ac969164096ebc5099ab5b4e83430a2bcf2dae1146a",
      "ebook-convert:plain": "d456d1a2b4dffd24a2878777436e2fb725f00121b39643a7b51d2b59de8c8836",
      raw: "b7ba0d18531609fd1e24e6831ea17d85955a0426487c90c12922291b4f1cbd8b",
    },
  ],
  // 2 changed how a TXT is decoded (#869), not what the normalisation makes of a decoded text
  [
    2,
    {
      pdftotext: "29dfbacc12673ad14f8cd8f0289fef8f66ba5dbbf84d1ae5f39f3d79c1768fb1",
      "ebook-convert": "448afdff567797e2d19f5ac969164096ebc5099ab5b4e83430a2bcf2dae1146a",
      "ebook-convert:plain": "d456d1a2b4dffd24a2878777436e2fb725f00121b39643a7b51d2b59de8c8836",
      raw: "b7ba0d18531609fd1e24e6831ea17d85955a0426487c90c12922291b4f1cbd8b",
    },
  ],
  // 3 took tildes for text in EPUB output (#1046); every sample moved, as the synthetic lines gained one
  [
    3,
    {
      pdftotext: "ba6c2084ca86242dc9e63ddb5e3364ea1e770edf1532ad8a997e2159b2333f50",
      "ebook-convert": "66a8296f4768ac9b66ccabcd25816618d38fc0e1919d57f3b20bebb407a59bae",
      "ebook-convert:plain": "7788478d3bc32b17e48d2fc54cb630f23cc607c5bc4b93fb6a473c6dad1e2c01",
      raw: "22882fff22029e0ad195a5bec2a2e61010e0cfde81ffe39e06571c7c75aa30f5",
    },
  ],
  // 4 takes Calibre's backslash off a pipe in the code of a table (#1047); every sample moved, as the
  // synthetic lines gained a table
  [
    4,
    {
      pdftotext: "c6d387613bebce9ffb2434504a6187365513495589d1228b741a5089b19b418f",
      "ebook-convert": "dfd279b38add9211d84a4c64302abe46929c8ab9c4546f9c2b45bf250a800169",
      "ebook-convert:plain": "6a7f937fcfe79c8ed43e4369837b86841603b595f90b802625ecdb28b47e4a52",
      raw: "fb79acec5f54dc1666eadcfa6f75893f30571140b0c688e3da78475b2cd7c744",
    },
  ],
]);

describe("textFingerprint", () => {
  it.each([
    ["abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
    // over the UTF-8 bytes
    ["Маяк", "f3e35c5f2338aad931e85520fa55a6892339bc3c02aaf169081e7e5e612c71fb"],
  ])("is the lower-case hex SHA-256 of %j", async (text, hex) => {
    expect(await textFingerprint(text)).toBe(hex);
  });
});

describe("the Text rules version", () => {
  it("names the normalisation output of every converter's sample", async () => {
    const made = await Promise.all(
      CONVERTER_LABELS.map(async (label) => [
        label,
        await textFingerprint(normaliseText(rawOf(label), ruleSetsFor(label)).text),
      ]),
    );
    expect(
      Object.fromEntries(made),
      `The normalisation output changed: raise TEXT_RULES_VERSION (now ${TEXT_RULES_VERSION}) and record its fingerprints`,
    ).toEqual(FINGERPRINTS.get(TEXT_RULES_VERSION));
  });

  // a rule no sample triggers could change without moving a fingerprint
  it("has a sample line for every rule", () => {
    const idle = CONVERTER_LABELS.flatMap((label) => {
      const changed = new Set<string>();
      const sets: RuleSet[] = ruleSetsFor(label).map((set) => ({
        ...set,
        rules: set.rules.map((rule) => ({
          name: rule.name,
          apply: (text, code) => {
            const result = rule.apply(text, code);
            if (result.edits.length > 0) changed.add(rule.name);
            return result;
          },
        })),
      }));
      normaliseText(rawOf(label), sets);
      return sets.flatMap((set) => set.rules.filter((rule) => !changed.has(rule.name)).map((rule) => rule.name));
    });
    expect(idle).toEqual([]);
  });
});
