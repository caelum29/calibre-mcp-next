// Why a Content Server call failed, as a value (ADR-0016). Each variant carries the facts the
// message needs and says whether trying again can help: only timeouts, connection errors and 5xx
// are retryable. Tools turn this into a message in one place per error union.
import type { ErrorCode } from "./error-codes.js";

type Code<C extends ErrorCode> = C;

export type ContentServerError =
  | { code: Code<"login_required">; retryable: false; url: string }
  | { code: Code<"login_refused">; retryable: false; url: string; username: string }
  | { code: Code<"timeout">; retryable: true; url: string; attempts: number }
  | { code: Code<"unreachable">; retryable: true; url: string }
  | { code: Code<"server_error">; retryable: true; url: string; status: number }
  | { code: Code<"bad_response">; retryable: false; url: string; status: number };
