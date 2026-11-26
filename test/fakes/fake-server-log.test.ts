// The in-memory ServerLog keeps the port's contract, so tests that read its calls read what the
// JSON-lines adapter would have written.
import { describeServerLogContract } from "../contracts/server-log.contract.js";
import { FakeServerLog } from "./fake-server-log.js";

describeServerLogContract("in-memory fake", () => {
  const log = new FakeServerLog();
  return {
    log,
    ended: () => log.ended.map(({ tool, call, record }) => ({ tool, call, isError: record.isError })),
  };
});
