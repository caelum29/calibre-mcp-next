# PROTOTYPE for #475: the description on the Book card (throwaway, never merge)

Question: how does the Book card show the Book's description? Open `index.html` (`?variant=A|B|C`, arrow keys,
a Book picker and a light/dark button in the bar). It is the real Book card view and real `calibre_book_card`
answers from the Test library, with the description added by `variants.js` and `variants.css`.

- **A, Teaser**: three lines under the details, "Show more" unfolds them in place.
- **B, Back of the cover**: a click turns the cover over; the text scrolls on its back.
- **C, Dust-jacket flap**: a tab on the cover pulls a flap out over the details; the text scrolls in it.

Texts: short is Book 8's Comments (70 chars), long is Book 21's (339, the longest in the Test library).
`stress` is not Comments: about 2,400 chars from the public-domain text of Book 3, to show a long description.

Redraw: `pnpm exec tsx prototypes/475-book-card/draw.mts` (needs Calibre and Chrome). PNGs are in `shots/`.
