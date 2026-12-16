---
status: accepted
date: 2026-12-16
---

# Comments are read and written as sanitised HTML, in one parameter

Decided with Artem on 2026-12-16, grilling
[#477](https://github.com/caelum29/calibre-mcp-next/issues/477#issuecomment-7772704250) (rows 15 to 23; rows 3 and 4 of the earlier outcome, whole replace and the cut-mark refusal, stand).

Supersedes [ADR-0045](0045-comments-are-written-as-markdown-or-sanitised-html-in-separate-parameters.md),
which gave `calibre_update_book` two forms, Markdown (`comments_md`) and sanitised HTML
(`comments_html`), and kept the Markdown view of
[#472](https://github.com/caelum29/calibre-mcp-next/issues/472) as the way `calibre_get_book` shows
Comments. Artem asked for one form instead while its first ticket,
[#515](https://github.com/caelum29/calibre-mcp-next/issues/515) (pull request #667), was in review: what the
model reads is what it writes, so no Markdown-to-HTML step sits between them and a Book whose Comments
hold a table or a heading is edited without loss.

The facts of ADR-0045 hold. Calibre stores a value after stripping its ends and turning an empty one
into none; it never sanitises. Its `/cdb/set-fields` answer returns a value that starts with `<`
unchanged and wraps plain text in `<p class="description">`, while `/ajax/book` returns what is stored.
Calibre's web UI shows Comments in a browser, so an unchecked value is a script in someone's browser.

## Decision

- **One write parameter, `comments`, takes HTML.** `comments_md`, `comments_html`, the Markdown
  fallback and `comments_format` are not built. Text without an allow-listed tag: each non-empty
  line becomes a `<p>`; text outside any block element is wrapped in `<p>`. Markdown typed in is stored literally. A call replaces the whole Comments; `""`
  or whitespace clears them. `calibre_update_books` takes `comments` only to refuse it, with a steer to
  `calibre_update_book`, as it does `title`.
- **The sanitiser rebuilds, it does not filter.** It reads tags with the linear markup scanner and
  writes its output from tokens, so nothing of the input passes through as it came. Allowed elements:
  `p br hr b strong i em u s sub sup ul ol li a h1-h6 blockquote pre code table thead tbody tr th td`.
  The only attribute kept is `href` on `a`, for http(s) and mailto. All text is escaped, unclosed tags
  are closed, stray closing tags dropped, and `script` and `style` go with their content. What was
  removed (`img`, `class`, `style`, `on…`, other link schemes) is named in the result, not refused. No
  dependency is added; the tests include a corpus of known XSS vectors.
- **The stored value starts with `<`** (a block element, as bare text is wrapped), so Calibre returns it unchanged in both read paths and
  the read-back check (equal after trimming, [ADR-0027](0027-an-unconfirmed-write-is-checked-by-one-read.md))
  holds without new code. Probe [#514](https://github.com/caelum29/calibre-mcp-next/issues/514)
  recorded both answers on the Test library, and its recordings stand.
- **`calibre_get_book` shows Comments as stored HTML**, and so custom columns of datatype `comments`
  whose `interpret_as` is `html`, inside the Untrusted fence in both channels
  ([ADR-0010](0010-results-readable-in-both-channels.md)). There is no Markdown opt-in. The
  HTML-to-Markdown converter stays for Notes.
- **Shortened in views, whole on request.** The default cut is 6,000 chars of HTML (of 1,292 Books of a
  real Library, 10 have 4,000+ chars and none 8,000+, so the cut touches almost none). The cut mark names `calibre_get_book` with `full_comments=true`,
  which returns the whole text up to a ceiling of 30,000 chars, for comments columns too. Past the
  ceiling it is cut again with the mark. A write whose value holds a cut mark is refused: the text
  was shown cut, and writing it back would drop the rest.
- **The diff** shows `before` as the old Comments in stored HTML, up to 6,000 chars, inside the fence
  in both channels, with a cut mark that says the rest is not shown and this write replaced it;
  `after` is its length and first 120 chars, lengths counted on stored HTML.
- **Lost markup is named.** The result lists the elements the old Comments held and the new value
  lacks (`table`, `h2`, `img`), in the text and as `lost_markup` in `structuredContent`. It never
  refuses: a model that read a Book through a lossy view still gets its write.
- **Custom columns of datatype `comments`** are written through `custom_fields`: an `html` column takes
  HTML through the same sanitiser, `long-text` and `short-text` are written as given, and a `markdown`
  column is refused, because Calibre answers it with rendered HTML and a write cannot be verified.

## Considered options

- **Markdown and HTML as two parameters (ADR-0045).** The Markdown form is short for a model to
  write, but it loses what Markdown cannot show on the first edit, adds a converter whose output must
  round-trip with the read view, and needs `comments` as a third name to steer between them.
- **Markdown view to read, HTML to write.** Cheaper to read, but the model has to turn what it saw
  into HTML, and a table it never saw is gone after the write; a lost-markup line only reports it.
- **`comments_format` on `calibre_get_book` (Markdown by default, HTML on request).** Keeps both
  views, but a model that edits must remember to ask for HTML first.
- **A sanitiser library (`sanitize-html` and its parser).** More tested, but a dependency tree of its
  own in a project with eight runtime dependencies; a small allow-list rebuilt from tokens needs none.
- **Refuse HTML the allow-list does not cover.** Tells the model more, but each refusal is another
  call, and Calibre's own metadata downloads put `img` and the like in Comments.

## Consequences

- HTML is longer than the Markdown view of the same Comments, so a Book with long Comments costs more
  context to read; the 6,000-char cut and `full_comments` bound it.
- A model that writes Comments it did not read whole (the view is cut at 6,000 chars) loses what it
  did not read; the lost-markup line names markup that disappears, and the description of
  `calibre_update_book` tells the model to read the Comments with `full_comments` first.
- The allow-list is code we maintain; a tag Calibre's viewer shows but the list lacks is removed
  until it is added. `img` is the known case.
- `calibre_update_book` carries one parameter name for Comments where ADR-0045 had three, and
  `calibre_get_book` gains `full_comments`; each ticket checks the `tools/list` budget
  ([ADR-0008](0008-narrow-tools-for-host-tool-search.md)).
- The tickets that build this are listed in row 23 of the grilling outcome.
