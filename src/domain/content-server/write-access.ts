// Write access: whether Calibre accepts writes from this server's login, as a zero-side-effect probe
// sees it (#223, ported from calibre-mcp #439). The Content Server checks write access before it
// checks the module version, so a POST to a write module at a version that cannot exist answers 403
// when writes are refused and 404 "not available in version" when allowed. Read from Calibre's
// source for the contract only; version-fragile, hence `unknown`.
import type { ContentServerError } from "./content-server-error.js";

/**
 * Whether Calibre accepts writes from this login: `refused` with Calibre's own reason, `unknown`
 * with why the probe could not tell. It is not the Write gate, which is this server's own setting.
 */
export type WriteAccess =
  | { access: "allowed" }
  | { access: "refused"; reason: string }
  | { access: "unknown"; reason: string };

// the 404 for a missing module version; any other 404 (wrong path, old server) proves nothing
const UNKNOWN_VERSION_BODY = /not available in version/i;

/**
 * Map the probe's HTTP answer onto a verdict; anything unexpected is `unknown`, never a guess.
 * `body` is Calibre's text, already shortened: a refusal's reason is shown to the user as it is.
 */
export function classifyWriteProbe(status: number, body: string): WriteAccess {
  if (status === 403) return { access: "refused", reason: body };
  if (status === 404 && UNKNOWN_VERSION_BODY.test(body)) return { access: "allowed" };
  return { access: "unknown", reason: `HTTP ${status}` };
}

/** The verdict of a probe that got no HTTP answer to classify. */
export function probeFailed(error: ContentServerError): WriteAccess {
  return { access: "unknown", reason: failureReason(error) };
}

// Short: the status report names the login and the Content Server's problem elsewhere.
function failureReason({ code }: ContentServerError): string {
  if (code === "timeout") return "the probe timed out";
  if (code === "unreachable") return "the probe got no answer";
  if (code === "login_required" || code === "login_refused") return `the login failed (${code})`;
  return `the probe failed (${code})`;
}
