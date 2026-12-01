// #439: Calibre's answer to the write-access probe (a POST to a write module at a version that
// does not exist) maps to allowed / refused / unknown. Bodies are the ones observed on Calibre 9.18.
// #223: a refusal carries Calibre's reason, and a probe that got no answer is unknown with why.

import { describe, expect, it } from "vitest";
import { classifyWriteProbe, probeFailed } from "../../../src/domain/content-server/write-access.js";

describe("classifyWriteProbe", () => {
  it("should_read_a_403_as_refused", () => {
    expect(classifyWriteProbe(403, "Anonymous users are not allowed to make changes")).toEqual({
      access: "refused",
      reason: "Anonymous users are not allowed to make changes",
    });
  });

  it("should_read_the_404_unknown_version_as_allowed", () => {
    expect(
      classifyWriteProbe(
        404,
        "The module set_metadata is not available in version: 999. Make sure the version of calibre",
      ),
    ).toEqual({ access: "allowed" });
  });

  it("should_not_guess_on_a_404_with_another_body", () => {
    expect(classifyWriteProbe(404, "Not Found")).toEqual({ access: "unknown", reason: "HTTP 404" });
  });

  it("should_not_guess_on_any_other_status", () => {
    expect([classifyWriteProbe(200, ""), classifyWriteProbe(500, "boom"), classifyWriteProbe(401, "")]).toEqual([
      { access: "unknown", reason: "HTTP 200" },
      { access: "unknown", reason: "HTTP 500" },
      { access: "unknown", reason: "HTTP 401" },
    ]);
  });
});

// #223 mutation survivor: only a 404 says the version was read, so only a 404 with the text is allowed
describe("classifyWriteProbe, the version text on another status", () => {
  it("should_not_read_the_version_text_as_allowed_unless_the_status_is_404", () => {
    const body = "The module set_metadata is not available in version: 999.";
    expect([classifyWriteProbe(200, body), classifyWriteProbe(500, body)]).toEqual([
      { access: "unknown", reason: "HTTP 200" },
      { access: "unknown", reason: "HTTP 500" },
    ]);
  });
});

describe("probeFailed", () => {
  const url = "http://localhost:8080";

  it("should_say_the_probe_timed_out", () => {
    expect(probeFailed({ code: "timeout", retryable: true, url, attempts: 1 })).toEqual({
      access: "unknown",
      reason: "the probe timed out",
    });
  });

  it("should_say_the_probe_got_no_answer", () => {
    expect(probeFailed({ code: "unreachable", retryable: true, url })).toEqual({
      access: "unknown",
      reason: "the probe got no answer",
    });
  });

  it("should_say_the_login_failed_without_the_username", () => {
    expect([
      probeFailed({ code: "login_required", retryable: false, url }),
      probeFailed({ code: "login_refused", retryable: false, url, username: "reader" }),
    ]).toEqual([
      { access: "unknown", reason: "the login failed (login_required)" },
      { access: "unknown", reason: "the login failed (login_refused)" },
    ]);
  });

  it("should_name_any_other_failure_by_its_code", () => {
    expect(probeFailed({ code: "server_error", retryable: true, url, status: 502 })).toEqual({
      access: "unknown",
      reason: "the probe failed (server_error)",
    });
  });
});
