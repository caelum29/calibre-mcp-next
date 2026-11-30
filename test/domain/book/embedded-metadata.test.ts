// Domain seam (#33): the title and authors a file carries itself, as read from an EPUB's OPF and
// from pdfinfo's report. Untrusted input: entities are decoded, nothing else is interpreted.
import { describe, expect, it } from "vitest";
import { parseOpfMetadata, parsePdfInfo } from "../../../src/domain/book/embedded-metadata.js";

describe("parseOpfMetadata", () => {
  it("should_read_the_first_title_and_every_creator", () => {
    const opf = `<package><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:title id="t">Learning Go &amp; More</dc:title><dc:title>Subtitle</dc:title>
<dc:creator opf:role="aut">Jon Bodner</dc:creator>
<DC:Creator>  Ann &#x4C;ee &#77;ay </DC:Creator>
</metadata></package>`;
    expect(parseOpfMetadata(opf)).toEqual({ title: "Learning Go & More", authors: ["Jon Bodner", "Ann Lee May"] });
  });

  it("should_read_nothing_from_an_opf_without_them_or_with_empty_ones", () => {
    expect([
      parseOpfMetadata("<package/>"),
      parseOpfMetadata("<dc:title> </dc:title><dc:creator></dc:creator>"),
    ]).toEqual([{}, {}]);
  });

  it("should_keep_an_entity_out_of_range_or_unknown_as_written_and_collapse_runs_of_spaces", () => {
    expect(parseOpfMetadata("<dc:title>A&#0;B &#x110000; &#X41; &nbsp;  C\n\tD</dc:title>")).toEqual({
      title: "A&#0;B &#x110000; A &nbsp; C D",
    });
  });

  it("should_skip_a_self_closing_title_and_read_the_next_one", () => {
    expect(parseOpfMetadata("<dc:title/><dc:creator>X</dc:creator><dc:title>Real</dc:title>")).toEqual({
      title: "Real",
      authors: ["X"],
    });
  });

  it("should_skip_an_unclosed_title", () => {
    expect(parseOpfMetadata("<dc:title>Never closed")).toEqual({});
  });
});

describe("parsePdfInfo", () => {
  it("should_read_the_title_and_split_the_authors", () => {
    const report =
      "Title:           Advanced Microservices\nSubject:  \nAuthor:          Thomas Hunter II; Ann Lee & Bo Ray\nPages:           1\n";
    expect(parsePdfInfo(report)).toEqual({
      title: "Advanced Microservices",
      authors: ["Thomas Hunter II", "Ann Lee", "Bo Ray"],
    });
  });

  it("should_read_nothing_from_a_report_without_them_or_with_blank_ones", () => {
    expect([parsePdfInfo("Pages: 3\n"), parsePdfInfo("Title:   \nAuthor: \n")]).toEqual([{}, {}]);
  });
});
