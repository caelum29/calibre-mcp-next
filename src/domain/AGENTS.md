# src/domain/ — pure types and logic

One group per GLOSSARY area (kernel, library, content-server, book, book-text, outline, reading,
passages, full-text, annotations, notes, diagnosis, write, widget, curation, ranking, language, models, figures, index-text, index-file, index-run). A file here imports
other domain files only: no `node:`, no packages. I/O sits behind a port in `src/app/ports/`, and
the use-case passes the data in.

- **Scan markup with `outline/markup-tags.ts`**, never with `[\s\S]*?` or `[^>]*>`: those rescan
  to the end of the text from every unclosed tag, so a hostile EPUB stalls the server. The
  architecture test rejects them here.
- **The text a tool returns is built here**: `format*` and `describe*` functions are pure, so a tool
  only picks which one to call.
- **Porting an old domain module:** the first commit is the old code with its old tests, changed only
  as the formatter and linter require, green, no assertion changed; `pnpm port:check` proves it
  and the PR pastes its output; adapt after
  ([ADR-0017](../../docs/adr/0017-port-old-domain-with-its-tests-as-characterization.md)).
