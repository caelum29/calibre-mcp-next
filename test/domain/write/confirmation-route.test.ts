// Domain seam (#838): the route of a confirmed write, over a fake Signer and steps that record what ran.
// Which step runs, in which Library, and which refusal comes before any step is one table here; what a
// Preview shows and whether the Books changed is each use-case's own test.
import { describe, expect, it } from "vitest";
import { err, ok, type Result } from "../../../src/domain/kernel/result.js";
import type { BoundToOtherLibrary, LibraryRequest } from "../../../src/domain/library/library-choice.js";
import { CONFIRMATION_TTL_MS, issueBinding, readBinding } from "../../../src/domain/write/confirmation.js";
import {
  runConfirmationRoute,
  type ConfirmationAnswer,
  type ConfirmationSteps,
} from "../../../src/domain/write/confirmation-route.js";
import { FakeSigner } from "../../fakes/fake-signer.js";

const NOW = Date.parse("2026-12-26T09:00:00Z");
const signer = new FakeSigner();
const BOOKS = [{ id: 3, lastModified: "2026-11-26T07:50:17+00:00" }];
const shown = { shape: "books", books: BOOKS } as const;
const previewed = { purpose: "remove_books", libraryId: "novels", call: "call-of-3", ...shown } as const;

type Steps = ConfirmationSteps<"remove_books", unknown, { code: string }>;
type Resolved = Result<string, { code: "library_not_found" } | BoundToOtherLibrary>;

/** One run of the route for the call `call-of-3`: its answer, the Libraries asked for and the steps that ran. */
async function run(
  confirmation?: ConfirmationAnswer,
  { steps = {}, resolved = ok("novels") }: { steps?: Partial<Steps>; resolved?: Resolved } = {},
) {
  const asked: LibraryRequest[] = [];
  const ran: unknown[] = [];
  const result = await runConfirmationRoute(
    {
      signer,
      now: () => NOW,
      resolve: (request) => {
        asked.push(request);
        return Promise.resolve(resolved);
      },
    },
    { purpose: "remove_books", call: "call-of-3", library: "Novels", confirmation },
    {
      preview: ({ libraryId }) => {
        ran.push(["preview", libraryId]);
        return Promise.resolve(ok("a Preview"));
      },
      declined: (libraryId, binding) => {
        ran.push(["declined", libraryId, binding.books]);
        return "the human's no";
      },
      confirm: ({ libraryId }, binding) => {
        ran.push(["confirm", libraryId, binding.books]);
        return Promise.resolve(ok("the write"));
      },
      ...steps,
    } satisfies Steps,
  );
  return { result, asked, ran };
}

const answer = (over: { call?: string; now?: number; accepted?: boolean } = {}): ConfirmationAnswer => ({
  token: issueBinding(signer, { ...previewed, call: over.call ?? previewed.call }, over.now ?? NOW).token,
  accepted: over.accepted ?? true,
});

const refused = (reason: string) => ({ ok: false, error: { code: "confirmation_invalid", reason } });
const NAMED = { requested: "Novels", purpose: "write" };
const BOUND = { ...NAMED, boundLibraryId: "novels" };
const elsewhere: Resolved = err({ code: "bound_to_other_library" });

const failed = () => Promise.resolve(err({ code: "timeout" }));

describe("the route of a confirmed write", () => {
  it.each([
    {
      given: "no Confirmation",
      confirmation: undefined,
      expected: { result: ok("a Preview"), asked: [NAMED], ran: [["preview", "novels"]] },
    },
    {
      given: "an unreadable Confirmation",
      confirmation: { token: "forged", accepted: true },
      expected: { result: refused("unreadable"), asked: [], ran: [] },
    },
    {
      given: "an expired Confirmation",
      confirmation: answer({ now: NOW - CONFIRMATION_TTL_MS }),
      expected: { result: refused("expired"), asked: [], ran: [] },
    },
    {
      given: "another call's Confirmation",
      confirmation: answer({ call: "call-of-4" }),
      expected: { result: refused("other_call"), asked: [], ran: [] },
    },
    {
      given: "another Library's Confirmation",
      confirmation: answer(),
      resolved: elsewhere,
      expected: { result: refused("other_call"), asked: [BOUND], ran: [] },
    },
    {
      given: "another Library's Confirmation the human declined",
      confirmation: answer({ accepted: false }),
      resolved: elsewhere,
      expected: { result: refused("other_call"), asked: [BOUND], ran: [] },
    },
    {
      given: "a declined Confirmation",
      confirmation: answer({ accepted: false }),
      expected: { result: ok("the human's no"), asked: [BOUND], ran: [["declined", "novels", BOOKS]] },
    },
    {
      given: "an accepted Confirmation",
      confirmation: answer(),
      expected: { result: ok("the write"), asked: [BOUND], ran: [["confirm", "novels", BOOKS]] },
    },
  ])("$given", async ({ confirmation, resolved = ok("novels"), expected }) => {
    expect(await run(confirmation, { resolved })).toEqual(expected);
  });

  it.each([
    ["no Confirmation", undefined],
    ["a Confirmation", answer()],
  ])(
    "runs no step when the Library of a call with %s is not found, and says so as the resolver did",
    async (_, given) => {
      const { result, ran } = await run(given, { resolved: err({ code: "library_not_found" }) });
      expect(result).toEqual({ ok: false, error: { code: "library_not_found" } });
      expect(ran).toEqual([]);
    },
  );

  it("names the Library on a failure of the Preview and of the write", async () => {
    const named = { ok: false, error: { code: "timeout", libraryId: "novels" } };
    expect((await run(undefined, { steps: { preview: failed } })).result).toEqual(named);
    expect((await run(answer(), { steps: { confirm: failed } })).result).toEqual(named);
  });
});

describe("the Confirmation a step issues", () => {
  it.each([
    ["the Preview", undefined, "preview"],
    ["the confirming call, for a new Preview,", answer(), "confirm"],
  ] as const)("reads back for the same call when %s issues it", async (_, given, step) => {
    const tokens: string[] = [];
    const issues: Steps["preview"] = ({ issue }) => {
      const issued = issue(shown);
      tokens.push(issued.confirmation);
      return Promise.resolve(ok(issued.expiresAt));
    };
    const { result } = await run(given, { steps: { [step]: issues } });
    expect(result).toEqual(ok("2026-12-26T09:10:00.000Z"));
    const [token = ""] = tokens;
    const read = readBinding(signer, token, { purpose: "remove_books", call: "call-of-3", now: NOW });
    expect(read).toEqual(ok({ ...previewed, expiresAt: NOW + CONFIRMATION_TTL_MS }));
    expect((await run({ token, accepted: true })).result).toEqual(ok("the write"));
  });
});
