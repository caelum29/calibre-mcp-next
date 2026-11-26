// The in-memory ServerLog keeps the port's contract, so tests that read its calls read what the
// JSON-lines adapter would have written.
import { describeServerLogContract } from "../contracts/server-log.contract.js";
import { FakeServerLog } from "./fake-server-log.js";

describeServerLogContract("in-memory fake", () => {
  const now = new Date("2026-11-26T16:09:45.000Z");
  const log = new FakeServerLog(() => now);
  return {
    log,
    now,
    ended: () => log.ended.map(({ tool, call, record }) => ({ tool, call, isError: record.isError })),
  };
});
