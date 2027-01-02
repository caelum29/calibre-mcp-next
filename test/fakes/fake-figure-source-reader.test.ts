// The in-memory FigureSourceReader keeps the port's contract, so a use-case test cannot pass on what poppler does not do.
import {
  CONTRACT_PAGES,
  CONTRACT_RASTERS,
  describeFigureSourceReaderContract,
} from "../contracts/figure-source-reader.contract.js";
import { FakeFigureSourceReader } from "./fake-figure-source-reader.js";

describeFigureSourceReaderContract("in-memory fake", (missing) => {
  const reader = new FakeFigureSourceReader({ rasters: CONTRACT_RASTERS, pageText: CONTRACT_PAGES.join("") });
  reader.uninstall(missing);
  return reader;
});
