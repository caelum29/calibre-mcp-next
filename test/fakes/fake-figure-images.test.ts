// The in-memory PdfImageReader and ImageConverter keep their ports' contracts, so a use-case test cannot pass on what
// poppler and sips do not do.
import { describeImageConverterContract } from "../contracts/image-converter.contract.js";
import { CONTRACT_PDF, describePdfImageReaderContract } from "../contracts/pdf-image-reader.contract.js";
import { FakeImageConverter } from "./fake-image-converter.js";
import { FakePdfImageReader, pngHeader } from "./fake-pdf-image-reader.js";

describePdfImageReaderContract("in-memory fake", (missing) => {
  const { pageCount, rasterSide, word } = CONTRACT_PDF;
  const words = { 2: [{ text: word, x0: 100, y0: 330, x1: 140, y1: 340 }] };
  const reader = new FakePdfImageReader({ pageCount, rasterSide, words });
  if (missing) reader.uninstall(missing);
  return reader;
});

describeImageConverterContract("in-memory fake", {
  make: ({ macOs }) => {
    const converter = new FakeImageConverter();
    if (!macOs) converter.leaveMacOs();
    return converter;
  },
  png: (width, height) => Promise.resolve(pngHeader(width, height)),
});
