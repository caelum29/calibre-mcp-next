// In-memory BookViewer for use-case and tool tests (#24): records the calibre:// URLs it was asked to
// open, and can refuse them as a machine without Calibre's URL handler does. Never launches anything.
import type { BookViewer, ViewerUnavailable } from "../../src/app/ports/runtime.js";
import { err, ok, type Result } from "../../src/domain/kernel/result.js";

export class FakeBookViewer implements BookViewer {
  /** Every URL `open` was called with, in order. */
  readonly opened: string[] = [];
  #failure: ViewerUnavailable | undefined;

  /** Make every later `open` fail, as when nothing handles the calibre:// scheme. */
  failWith(reason: string): void {
    this.#failure = { code: "viewer_unavailable", reason };
  }

  open(url: string): Promise<Result<void, ViewerUnavailable>> {
    this.opened.push(url);
    return Promise.resolve(this.#failure ? err(this.#failure) : ok(undefined));
  }
}
