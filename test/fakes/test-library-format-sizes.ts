// The size and `mtime` of each Format file of the Test library's Books, as its recorded Book summaries read gives
// them in `format_metadata` (#491, #915).
import type { FormatSize } from "../../src/domain/book/book-files.js";

export const TEST_LIBRARY_FORMAT_SIZES: ReadonlyMap<number, FormatSize[]> = new Map([
  [3, [{ format: "EPUB", size: 378_479, mtime: "2026-11-26T07:39:59.314797+00:00" }]],
  [4, [{ format: "EPUB", size: 521_100, mtime: "2026-11-26T07:39:59.420844+00:00" }]],
  [5, [{ format: "EPUB", size: 73_101, mtime: "2026-11-26T07:39:59.448694+00:00" }]],
  [7, [{ format: "EPUB", size: 148_017, mtime: "2026-11-26T07:39:59.488424+00:00" }]],
  [
    8,
    [
      { format: "EPUB", size: 609_131, mtime: "2026-11-26T07:49:51.583125+00:00" },
      { format: "PDF", size: 2_087_572, mtime: "2026-11-26T07:50:03.475653+00:00" },
    ],
  ],
  [9, [{ format: "EPUB", size: 145_996, mtime: "2026-11-26T07:49:51.603599+00:00" }]],
  [10, [{ format: "PDF", size: 1_972_769, mtime: "2026-11-26T07:49:51.797157+00:00" }]],
  [11, [{ format: "EPUB", size: 112_531, mtime: "2026-11-26T07:57:41.132124+00:00" }]],
  [12, [{ format: "PDF", size: 2_899_776, mtime: "2026-11-26T08:17:17.406727+00:00" }]],
  [13, [{ format: "PDF", size: 56_247_252, mtime: "2026-11-26T08:18:18.959733+00:00" }]],
  [14, [{ format: "PDF", size: 9_783_715, mtime: "2026-11-26T08:19:49.804279+00:00" }]],
  [15, [{ format: "EPUB", size: 954_631, mtime: "2026-11-26T08:19:49.932263+00:00" }]],
  [16, [{ format: "EPUB", size: 609_131, mtime: "2026-12-09T14:46:28.373175+00:00" }]],
  [17, [{ format: "EPUB", size: 86_634, mtime: "2026-12-09T14:46:29.270629+00:00" }]],
  [18, [{ format: "EPUB", size: 95_211, mtime: "2026-12-09T14:46:30.144912+00:00" }]],
  [19, [{ format: "EPUB", size: 194_463, mtime: "2026-12-09T14:46:31.071800+00:00" }]],
  [20, [{ format: "EPUB", size: 161_960, mtime: "2026-12-09T14:46:31.991061+00:00" }]],
  [21, [{ format: "PDF", size: 2_401_424, mtime: "2026-12-09T14:46:33.069987+00:00" }]],
]);
