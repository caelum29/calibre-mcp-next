# Figures golden set

Checks an extraction of Figures against Golden figures: is each one found, is its Caption right, is its crop right,
and does its page have the right number of entries
([ADR-0058](../../../docs/adr/0058-figures-are-a-slice-of-their-own-in-two-parts.md),
[#853](https://github.com/caelum29/calibre-mcp-next/issues/853)).

## Two tiers

- **Open tier**, `open-tier.json`: 13 Golden figures and 3 negative pages of Test library Books. It is part of
  `pnpm check` where `assets/test-library/` has the book files. Elsewhere, CI included, it is skipped and prints
  why.
- **Local tier**: 34 Golden figures of Artem's library, in a file of the same shape outside this repository.
  `FIGURES_LOCAL_TIER` names it; unset, nothing is said of it. It only reports. Its Captions and book files are
  never committed; its report names a Figure by Book id and Figure label. On Artem's Mac it is `local-tier.json`
  in the folder that [#903](https://github.com/caelum29/calibre-mcp-next/issues/903) names.

`pnpm figures:golden` runs both and prints the section a pull request carries. It exits 0 only when the open
tier ran and passed. `--answers <file>`, repeatable, scores recorded answers in place of our extraction:
`old-answers.json` holds the Old server's for the open tier, and `local-old-answers.json` beside the local set
holds the rest. The merge-ready check does not accept such a run.

## A verdict

| check   | values, from worst to best                                                                                 |
| ------- | ---------------------------------------------------------------------------------------------------------- |
| found   | the page, or the EPUB document, has an entry with the label                                                |
| Caption | `none` (not found), `wrong`, `prefix` (it was cut), `exact` after NFC and with white space collapsed       |
| crop    | `none`, `wrong figure` (overlap under 0.3), `loose`, `ok` (at least 0.7); for an EPUB the right image file |
| entries | `wrong`, `ok` (as many captioned Figures on the page as expected)                                          |

Clean means exact, ok and ok. Each figure has two verdicts in the set's file: `old`, its Old extraction score,
which never changes, and `frozen`, what our extraction gives. The loader refuses a `frozen` worse than `old`.

- **Worse than frozen:** the open tier fails. Repair the extraction.
- **Better than frozen:** it fails too, until `frozen` has the new verdict. Give the reason in the pull request.

The local tier's "before" is its `frozen` too. After the pull request merges, write the new verdicts into the local
file, or the next table hides what it loses.

Image tokens per figure, which #853 wants in the report, wait for the first images (#967).

## When Figures code changes

A file of `src/` with the word "figure" or "figures" in its path is Figures code. A pull request that changes one
pastes what this prints on the Mac, outside a code block; the merge-ready check refuses it without:

```bash
FIGURES_LOCAL_TIER=<path> pnpm -s figures:golden
```

A change that moves Figures from another path, the PDF converter for one, is not caught: run it anyway.

## Files

- `golden-set.ts`: the shape of a tier. Expected Captions hold the normalised form the server returns.
- `extraction.ts`: the interface an extraction is measured through.
- `connected.ts`: the extraction it runs. #965 connects the first one.
- `score.ts`, `tier.ts`, `golden-main.ts`: the checks, the run and its report, the command.
