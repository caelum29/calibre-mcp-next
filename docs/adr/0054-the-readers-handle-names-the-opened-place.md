---
status: accepted
date: 2026-12-22
---

# The Reader's Handle names the opened place

Amends [ADR-0051](0051-the-reader-draws-a-format-in-the-view-from-bytes-fetched-through-a-handle.md), whose
Handle names only the file. Decided with Artem on 2026-12-22, grilling a finding of an architecture review of
the Reader.

Claude Desktop hands a view the result's text without `structuredContent`
([ADR-0012](0012-widgets-resolve-handles-not-caches.md)), but gives it the whole answer to the view's own tool
calls ([calibre-mcp #21](https://github.com/caelum29/calibre-mcp/issues/21)). So the Cover board and the Book
card take only the Handle from the text and ask the server for the rest. The Reader also read the PDF page,
its offset, the Library, the Book, the section and the highlight out of the sentences written for the model.
Book text that looked like such a sentence could pass for it (three fixes in
[#764](https://github.com/caelum29/calibre-mcp-next/pull/764)), and rewording a sentence could break the view.

## Decision

- **The Handle names what was opened**: the file and its version as before, and the PDF page, the offset and
  the highlight when given, and whether the PDF had Book text. The view reads nothing else from the result.
- **`calibre_reader` answers the place**: the PDF page, the offset, the section and the quote to mark, beside
  the header and the Outline. The view asks for it while pdf.js opens the file, so the two waits
  overlap. For a scan it does not convert the file again, as the Handle says there is no text.
- **Without that answer there is no Reader.** It shows its error with "Try again", where it used to show the
  PDF pages without a header. A file that changed keeps its own message, with no retry.
- **Opened at an offset with no highlight, the Reader marks the Book text there**, and the text result says
  so. The Reader state says `Highlight: marked on PDF page 2.` when it is marked and `Highlight: none.` when
  it is not, as the model did not ask for a mark. A highlight the model gave keeps the statuses of #719.
- **The mark is the match nearest to the offset**, on the opened PDF page only. Letters and digits are
  compared, NFKC and case-folded, so that ligatures and line ends do not matter. When the whole quote is not
  on that PDF page, its first 40 characters are looked for, and the Reader state says
  `Highlight: only its start is marked on PDF page 2.` With no offset the first match is marked, as before.
- **Opened at an offset, the section is the one that holds it**, in the sidebar and the Reader state as in the
  text result, until the human turns the PDF page or clicks a section. Otherwise the rule of
  [#749](https://github.com/caelum29/calibre-mcp-next/pull/749) stays: the section clicked, else the last one
  that starts on the PDF page or before it. Opened by PDF page, the text result may therefore name an earlier
  section than the sidebar; that was decided there.

## Considered options

- **Keep reading the place from the result**: `structuredContent` is stripped, so it means the sentences.
- **The highlight read from the text, the rest through the Handle**: a shorter Handle, but one sentence the
  view still depends on.

## Consequences

The Handle grows from about 200 characters to about 340 with a quote of 80 characters, and to about 1,030 with
300 characters of Cyrillic. A Handle of the old shape is refused, so a Reader in an old chat asks to open the
Book again.
