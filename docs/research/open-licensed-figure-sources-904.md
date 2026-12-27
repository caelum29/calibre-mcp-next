# Open-licensed sources for the open tier of the Figures golden set

Status: research note, 2026-12-27, for [#904](https://github.com/caelum29/calibre-mcp-next/issues/904). It decides nothing and adds nothing to the Test library.

## Question

Which open-licensed sources give the open tier the layouts the Test library lacks: an EPUB with captioned
figures, a two-column PDF, a Russian text with `Рис.` Captions, and, if one offers it, a scan with a text layer?

## Answer

| kind                     | source                                                   | license                  | size                  | captioned figures            |
| ------------------------ | -------------------------------------------------------- | ------------------------ | --------------------- | ---------------------------- |
| EPUB                     | The Debian Administrator's Handbook (Bullseye edition)   | CC BY-SA 3.0, or GPL-2+  | 5,921,321 B           | 49                           |
| EPUB, fallback           | Computer Science from the Bottom Up                      | CC BY-SA (links to 3.0)  | 420,580 B             | 40, 39 of them with an SVG   |
| two-column PDF           | PLoS Biology 2004, `journal.pbio.0020050`                | CC BY (no version named) | 436,550 B, 9 pages    | 5                            |
| two-column PDF, fallback | Frontiers in Neuroinformatics 2026, `fninf.2026.1938894` | CC BY (no version named) | 2,277,352 B, 20 pages | 14                           |
| Russian PDF              | Vavilov Journal of Genetics and Breeding 2021;25(1):7-17 | CC BY 4.0                | 790,109 B, 11 pages   | 8                            |
| Russian PDF, fallback    | the same journal, 2025;29(6):896-904                     | CC BY 4.0                | 1,302,996 B, 9 pages  | 2                            |
| scan with a text layer   | NACA Report 689 (1940)                                   | US government work       | 1,399,614 B, 16 pages | not counted, labels up to 18 |

None of the seven is NC or ND.

## Method

Every file in the table was downloaded on 2026-12-27 to a scratch directory outside the repository. "Measured"
below means read from the downloaded file; "web page" means read on the publisher's site.

- `pdfinfo`, `pdfimages -list`, `pdffonts`, `pdftotext`; Caption boxes from the blocks of `pdftotext -bbox-layout`,
  image boxes from `pdftohtml -xml`. Coordinates are PDF points, origin at the top left, rounded.
- EPUB: `unzip`, then a script that counts figure elements and checks whether the title comes before the `<img>`.
- "Beside" was searched, not picked by eye: a script took the PDFs of 44 PLoS Biology articles (2004 to 2007)
  and kept Caption blocks that share the height of an image and not its width. It found 21 such Captions in 8 articles. The chosen article has all of its Captions beside the figure.
- Pages with candidate figures were rendered and looked at for the PLoS article (pages 2 to 5), the Frontiers
  article (8, 14), the 2021 Vavilov article (all), the 2025 one (all, as thumbnails) and the scan (2, 4, 10).
  EPUB figures were read as markup and not rendered.

## 1. EPUB with captioned figures

### Chosen: The Debian Administrator's Handbook

- File: <https://debian-handbook.info/download/stable/debian-handbook.epub>, linked from <https://debian-handbook.info/get/>
- License, measured in `index.html` of the EPUB: "This book is available under the terms of two licenses compatible
  with the Debian Free Software Guidelines. Creative Commons License Notice: This book is licensed under a Creative
  Commons Attribution-ShareAlike 3.0 Unported License." The second one is the GNU GPL, version 2 or later.
- Measured: 49 figures, labels `Figure N.N. `, each with one PNG. In all 49 the Caption comes **before** the image:
  `<div class="figure"><div class="figure-title">Figure 9.4. …</div>…<img src="images/ssh-R.png" alt="…"/>`. There is
  no `<figcaption>`. The `alt` repeats the Caption without its label. `ch04s02.html` has 15 figures in one file.

| section file   | label and Caption                                                | image                            | why                                                                                  |
| -------------- | ---------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------ |
| `ch01s06.html` | Figure 1.3. A package's path through the various Debian versions | `release-cycle.png`, 1024 x 1112 | three figures in one section; a diagram                                              |
| `ch09s02.html` | Figure 9.4. Forwarding a remote port with SSH                    | `ssh-R.png`                      | right after Figure 9.3 with no text between: the wrong neighbour is one element away |
| `ch04s02.html` | Figure 4.1. Boot screen                                          | `inst-boot.png`, 640 x 480       | a screenshot, 15 figures in one file                                                 |

### Fallback: Computer Science from the Bottom Up

- File: <https://www.bottomupcs.com/csbu.epub>
- License, measured in the EPUB's first page: "This work is licensed under the Creative Commons Attribution-ShareAlike
  License. To view a copy of this license, visit http://creativecommons.org/licenses/by-sa/3.0/ …"
- Measured: 40 titles `Figure N.N. …`, **after** the image, in a `<header>` of the same `<div class="figure">`, with the
  number split over nested `<span>`s. 39 have an SVG and one has no image. It is a fallback because an image path that
  takes only rasters sees nothing here; as an extra source it covers exactly that. Its `Example N.N.` titles use the
  same `figure` class and are not Figures.
- Candidates: `csbu-print_split_004.html` Figure 1.1. Abstraction; `csbu-print_split_006.html` Figure 1.4. A pipe in
  action; `csbu-print_split_038.html` Figure 6.6. Linux Three Level Page Table.

No EPUB with a real `<figcaption>` was found that could be downloaded and also passed the license rule.

## 2. Two-column PDF

### Chosen: PLoS Biology, `10.1371/journal.pbio.0020050`

Xu et al., "A Spontaneous, Recurrent Mutation in Divalent Metal Transporter-1 Exposes a Calcium Entry Pathway", 2004.

- File: <https://journals.plos.org/plosbiology/article/file?id=10.1371/journal.pbio.0020050&type=printable>
- License, measured in the PDF: "This is an open-access article distributed under the terms of the Creative Commons
  Attribution License, which permits unrestricted use, distribution, and reproduction in any medium, provided the
  original work is properly cited." The article's web page says the same.
- Measured: 5 figures, one raster each (150 ppi JPEG), on pages 2 to 6. Every Caption is **beside** its figure, on the
  right, over body text in two columns. Captions have 20 to 39 lines, so they also exercise long Captions.
- Every page also has a small logo image near its foot, which is not a Figure.

| page | label and first words                                                | Caption box       | why                             |
| ---- | -------------------------------------------------------------------- | ----------------- | ------------------------------- |
| 2    | Figure 1. Wild-Type DMT1-Expressing Cells Exhibit a Proton Current … | 405, 49, 550, 384 | 39 lines, six panels            |
| 5    | Figure 4. Voltage Dependence and Pharmacological Properties of …     | 406, 49, 549, 222 | a hyphenated word at a line end |
| 6    | Figure 5. DMT1-Like and G185R-Like Currents in Enterocytes …         | 408, 49, 552, 223 | 20 lines, the shorter figure    |

The text layer has a font quirk: `Ca²⁺` is extracted as `Ca 2þ`, and subscripts are split off. An expected Caption
compared as `exact` has to be written with that in mind.

### Fallback: Frontiers in Neuroinformatics, `10.3389/fninf.2026.1938894`

- File: <https://www.frontiersin.org/articles/10.3389/fninf.2026.1938894/pdf>
- License, measured in the PDF: "This is an open-access article distributed under the terms of the Creative Commons
  Attribution License (CC BY). The use, distribution or reproduction in other forums is permitted, provided the original
  author(s) and the copyright owner(s) are credited …"
- Measured: 14 figures. The label `FIGURE N` stands alone on its line, with no punctuation, and the Caption starts on the
  next line, below the figure, inside a frame. Page 8 has two figures side by side; page 14 has three, and in the text
  stream Figure 10 comes before Figure 9.
- Figure 2 is third-party: its Caption says it is adapted from the SimNIBS head meshes, "licensed under GPL-3.0". Do not
  use it as a Golden figure.
- Candidates: page 8, FIGURE 3 "Action potentials at Points 1–5 for Model 0; …"; page 8, FIGURE 4 "Action potentials at
  Points 1–5 for Model 1."; page 14, FIGURE 10 "Original FMD of Signal 0 with fixed M = 6, L = 100. …".

## 3. Russian text with `Рис.` Captions

### Chosen: Vavilov Journal of Genetics and Breeding, 2021;25(1):7-17

Цуканов, Левицкий, Меркулова, DOI 10.18699/VJ21.002.

- File: <https://vavilovj-icg.ru/download/04_Tsukanov_2.pdf>
- License, measured in the PDF: "Контент доступен под лицензией Creative Commons Attribution 4.0"
- Measured: 8 figures `Рис. 1.` to `Рис. 8.`, all in Cyrillic letters, with a real text layer; two columns; Captions
  below the figure. Only 4 raster images on 3 pages (5, 7, 9): the other drawings are vector.

| page | label and first words                                                    | Caption box        | why                                                                                 |
| ---- | ------------------------------------------------------------------------ | ------------------ | ----------------------------------------------------------------------------------- |
| 4    | Рис. 1. Принципиальная схема работы конвейера программ.                  | 34, 439, 246, 449  | a vector diagram over both columns with a one-line Caption                          |
| 5    | Рис. 3. Пример классификации ChIP-seq двух пиков, в которых обнаружены … | 306, 395, 547, 424 | in one column; three figures on the page; a hyphenated word                         |
| 9    | Рис. 8. Тепловая карта сравнения pAUC.                                   | 51, 314, 190, 324  | in one column, a raster; explanatory lines after the title are a block of their own |

### Fallback: the same journal, 2025;29(6):896-904

Блинков et al., DOI 10.18699/vjgb-25-96.

- File: <https://vavilovj-icg.ru/download/18_Blinkov.pdf>
- License, measured in the PDF: "Контент доступен под лицензией Creative Commons Attribution 4.0"
- Measured: 2 figures, rasters, Captions below. In both labels the last letter is **Latin** `c` (bytes `d0a0 d0b8 63`),
  so a rule that matches only the Cyrillic `Рис.` misses them. It is a fallback with only 2 figures, and a good extra
  source for that one trap.
- Candidates: page 4, "Риc. 1. Спектральный состав света, используемый в эксперименте: …"; page 7, "Риc. 2. Растения на
  30-е сутки с момента посева …".

## 4. Scan with a text layer

NACA Report 689, "Preliminary wind-tunnel investigation of an NACA 23012 airfoil with various arrangements of
venetian-blind flaps", 1940.

- Page: <https://ntrs.nasa.gov/citations/19930091766>; file:
  <https://ntrs.nasa.gov/api/citations/19930091766/downloads/19930091766.pdf>
- License, web page: "Work of the US Gov. Public Use Permitted." No license text was looked for in the file.
- Measured: 300 ppi one-bit scans, two columns, an OCR text layer with many errors (`FIGURE2.—Sections of N. A. C. A.
  23o12airfofi`), the label `FIGURE N.—`. Some labels are lost or wrong in the OCR: Figure 6 reads `FIGUREO.`, and
  Figure 3, visible on page 2, was not among the extracted labels. Some pages are turned by 90 degrees (page 10).
- Candidates: page 2, FIGURE 2 "Sections of N. A. C. A. 23012 airfoil with several arrangements of …" (three figures on
  the page, sub-captions (a) to (c) above the Caption); page 4, FIGURE 6 "Effect of retracted venetian-blind flaps on
  profile drag of airfoil." (label broken by the OCR). Words as printed, read from the rendered page.

## Looked at and left out

| source                                                                                       | reason                                                                                                                           |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Springer and Apress open-access EPUBs                                                        | the site answered 503 to a scripted download; not inspected                                                                      |
| Pressbooks at BCcampus                                                                       | 403 or 429 to a scripted download; not inspected                                                                                 |
| An Open Guide to Data Structures and Algorithms (Pressbooks at PALNI, CC BY 4.0, 11 MB EPUB) | no `<figcaption>`; its 141 Caption paragraphs hold a bare label (`Figure 2.2`) and no text, so there is no Caption text to check |
| Project Gutenberg 30155 (EPUB)                                                               | the text refers to `Fig. 3`, but a search of its markup for a `Fig. N` Caption paragraph found none                              |
| Virginia Tech open textbooks                                                                 | CC BY-NC-SA                                                                                                                      |
| Two other NACA reports, 16 MB and 31 MB                                                      | too large                                                                                                                        |

## Not checked

- A Caption **above** its figure in a PDF: none was found among the 44 PLoS Biology articles. The Debian Handbook covers
  "above" only as element order in an EPUB.
- `Fig.` as a label: no chosen source uses it at the start of a Caption.
- A Russian EPUB with figures, and a Russian PDF in one column: not searched further once the PDF was found.
- Third-party rights in the individual figures, apart from the SimNIBS one noticed above.
- Whether the Old server or Calibre reads these files well: nothing was run through either.
- Figure crop boxes: only Caption boxes are given here, the crops belong to the labelling.
- Stability of the URLs: the Debian Handbook and the Bottom Up links serve the current edition, so the file can change;
  the checksums below pin what was measured.

## Checksums (sha256)

```text
9237e15062bedfdbaf120140b690bddacf8350d072d2926804f214c2360794d6  debian-handbook.epub
53bcc9231fff16927d1601695658690cd372af28455e0ad4233c246c4af61d8a  csbu.epub
1c1fe78b7a04089fb3af1295c0c4f05a8f8c851322eadcb0391ea940b1f989f7  journal.pbio.0020050.pdf
998a048a5aa6fbb84711d451ce6968df0aa8abd90f8b01d2d6b5fff6c7ba4768  fninf.2026.1938894.pdf
20c09424308310a993fd84e0e12dd3548e995f0d809a4b37d53253ade3b6fadb  04_Tsukanov_2.pdf
f1a96f23d2d0e060c996c276cf4ad84831d03781f182f8351cd6de7bb00879b4  18_Blinkov.pdf
073cf656e3367b371f65b5e4e94f9894abd47c0de0199b189cc826470d87faeb  19930091766.pdf
```
