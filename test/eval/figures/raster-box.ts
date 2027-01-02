// Where a page draws one of its raster images, in the golden set's points. pdfimages numbers the images and says no
// place; pdf.js says the place and has no number. The n-th raster of its size is the same one in both, as in the
// Old extraction score (#903).

import { execFileSync } from "node:child_process";
import { getDocument, OPS, Util } from "pdfjs-dist/legacy/build/pdf.mjs";
import { z } from "zod";

import type { Figure } from "../../../src/domain/figures/book-figures.js";
import { parsePdfImagesList } from "../../../src/domain/figures/inventory.js";
import type { Box } from "./golden-set.js";

type Raster = NonNullable<Figure["raster"]>;

// pdf.js types what it draws with as any[]
const number = z.number();
const matrixShape = z.tuple([number, number, number, number, number, number]);
type Matrix = z.infer<typeof matrixShape>;
const pageOperators = z.object({ fnArray: z.array(number), argsArray: z.array(z.array(z.unknown()).nullish()) });
const inlineImage = z.object({ width: number, height: number });

/** One raster as the page draws it. */
interface Drawn {
  width: number;
  height: number;
  box: Box;
}

const times = (a: Matrix, b: Matrix): Matrix => matrixShape.parse(Util.transform(a, b));

/** The unit square every raster is drawn in, through `matrix`. */
function boxThrough([a, b, c, d, e, f]: Matrix): Box {
  const xs = [e, e + a, e + c, e + a + c];
  const ys = [f, f + b, f + d, f + b + d];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Every raster `operators` draw, in their order; `onPage` takes PDF space to points from the top left corner. */
function drawnRasters({ fnArray, argsArray }: z.infer<typeof pageOperators>, onPage: Matrix): Drawn[] {
  const drawn: Drawn[] = [];
  const saved: Matrix[] = [];
  let matrix = onPage;
  for (const [i, operator] of fnArray.entries()) {
    const args = argsArray[i] ?? [];
    switch (operator) {
      case OPS.save:
        saved.push(matrix);
        break;
      case OPS.paintFormXObjectBegin:
        saved.push(matrix);
        if (Array.isArray(args[0])) matrix = times(matrix, matrixShape.parse(args[0]));
        break;
      case OPS.restore:
      case OPS.paintFormXObjectEnd:
        matrix = saved.pop() ?? onPage;
        break;
      case OPS.transform:
        matrix = times(matrix, matrixShape.parse(args));
        break;
      case OPS.paintImageXObject:
        drawn.push({ width: Number(args[1]), height: Number(args[2]), box: boxThrough(matrix) });
        break;
      case OPS.paintInlineImageXObject: {
        const { width, height } = inlineImage.parse(args[0]);
        drawn.push({ width, height, box: boxThrough(matrix) });
        break;
      }
    }
  }
  return drawn;
}

/** A PDF file and the program that lists its images. */
interface PdfToRead {
  path: string;
  pdfimages: string;
}

/** How many rasters of the same size pdfimages lists on the page before this one. */
function rankOf({ path, pdfimages }: PdfToRead, page: number, { image, width, height }: Raster): number {
  const range = ["-f", String(page), "-l", String(page)];
  const list = execFileSync(pdfimages, ["-list", ...range, path], { encoding: "utf8", maxBuffer: 1 << 26 });
  return parsePdfImagesList(list)
    .slice(0, image)
    .filter((raster) => raster.type === "image" && raster.width === width && raster.height === height).length;
}

/** Answers where each raster Figure of `pdf` stands; `bytes` is the same file. */
export function rasterBoxes(pdf: PdfToRead, bytes: Uint8Array) {
  // pdf.js keeps the buffer it is given
  const opened = getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  return {
    /** The box of `raster`; undefined when the page draws none of its size. */
    async boxOf(page: number, raster: Raster): Promise<Box | undefined> {
      const sheet = await (await opened.promise).getPage(page);
      const onPage = matrixShape.parse(sheet.getViewport({ scale: 1 }).transform);
      const drawn = drawnRasters(pageOperators.parse(await sheet.getOperatorList()), onPage);
      const alike = drawn.filter(({ width, height }) => width === raster.width && height === raster.height);
      return alike[rankOf(pdf, page, raster)]?.box;
    },
    close: () => opened.destroy(),
  };
}
