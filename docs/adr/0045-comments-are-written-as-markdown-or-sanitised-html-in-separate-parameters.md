---
status: superseded
date: 2026-12-08
---

# Comments are written as Markdown or as sanitised HTML, in separate parameters

Superseded by [ADR-0049](0049-comments-are-read-and-written-as-sanitised-html-in-one-parameter.md): Artem chose one form, HTML, for reading and writing.

Decided with Artem on 2026-12-08, grilling
[#477](https://github.com/caelum29/calibre-mcp-next/issues/477#issuecomment-7532931106) (rows 1 to 13).

`calibre_get_book` shows a Book's Comments as Markdown, the one-line-per-paragraph view of the
[#472](https://github.com/caelum29/calibre-mcp-next/issues/472) ticket
([ADR-0010](0010-results-readable-in-both-channels.md)). Calibre stores them as HTML. When Calibre
stores a value it only strips its ends and turns an empty one into none; it never sanitises. Its
`/cdb/set-fields` answer returns a value that starts with `<` unchanged, and wraps plain text in
`<p class="description">`, while `/ajax/book` returns what is stored. A write of HTML as given would
therefore reach the Library unchecked, and a write of plain text would not read back as written.

## Decision

- **Three parameters of `calibre_update_book`, all setting the Field `comments`; any two in one call
  are refused.**
  - `comments_md`: Markdown, the mirror of what `calibre_get_book` shows. One non-empty line is one
    paragraph, `- ` lines are a list, `**bold**`, `*italic*` and `[text](url)` for http(s) and mailto
    links; anything else, including HTML typed in it, is literal and escaped.
  - `comments_html`: HTML kept to an allow-list (`p br hr b strong i em u s sub sup ul ol li a h1-h6
    blockquote pre code table thead tbody tr th td`, links only http(s) and mailto). The rest (scripts,
    styles, `img`, event attributes, other link schemes) is removed, and the result names what was
    removed instead of refusing the call. Bare text is wrapped in `<p>`.
  - `comments`: the Calibre name, taken as `comments_md` so a model that tries it first does not hit an
    unknown parameter. A value that holds an allow-listed HTML tag is refused with a steer to
    `comments_html` (`comments_md` writes the tags as text).
- **The stored value always starts with `<`**, so Calibre returns it unchanged in both read paths and
  the existing read-back check (equal after trimming,
  [ADR-0027](0027-an-unconfirmed-write-is-checked-by-one-read.md)) holds without new code. The first
  step of the ticket is a live write on the Test library that records both answers.
- **A call replaces the whole Comments**; `""` or whitespace clears them. A value that carries
  `calibre_get_book`'s cut mark is refused: the text was shown cut, and writing it back would drop the
  rest.
- **`calibre_update_books` takes all three names only to refuse them**, with a steer to
  `calibre_update_book`, as it does `title`: Comments are one Book's own.
- **The diff shows `before` as the Markdown view (up to 6,000 chars) inside the Untrusted fence, in both
  channels**, since it is text from outside the Library, and `after` as its length and first 120
  chars. When the old HTML held what Markdown does not show (headings, tables, images) the result
  names those elements.
- **Custom columns of datatype `comments`** are written through `custom_fields`: an `html` column takes
  Markdown, `long-text` and `short-text` are written as given, and a `markdown` column is refused,
  because Calibre answers it with rendered HTML and a write cannot be verified.
- **`calibre_get_book` gets `comments_format`** (`markdown` by default, or `html` as stored, with the
  same fence and cap) so a Book with rich markup can be edited without loss.

## Considered options

- **Markdown only, `comments` as the one parameter.** One parameter, but a Book whose Comments hold
  tables or headings loses them on the first edit, and a model has no way to keep them.
- **Raw HTML as given.** Lossless, but Calibre does not sanitise a value that starts with `<`, so
  whatever a model wrote from a Book's text would be stored unchecked.
- **One `comments` plus a `comments_format` flag.** Fewer parameters, but HTML sent without the flag is
  silently escaped as text; the name of a parameter that carries its form cannot be forgotten.
- **Refuse HTML the allow-list does not cover.** Tells the model more, but each refusal is another
  call, and Calibre's own metadata downloads put `img` and the like in Comments.

## Consequences

- Each of the two update tools gains about 300 characters of `tools/list`, which sat at 60,964 of
  65,000 ([ADR-0008](0008-narrow-tools-for-host-tool-search.md)).
- A round trip through `comments_md` of a Book whose HTML is richer than Markdown loses the extra
  markup; the result says which elements, and `comments_format: html` with `comments_html` avoids it,
  except for what the allow-list removes (`img`).
- The allow-list is code we maintain; a tag Calibre's viewer shows but the list lacks is removed until
  it is added.
