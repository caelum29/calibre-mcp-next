// Runs a test's step while a fake Content Server is handling its first write (#978): the write is
// applied, `act` runs, and only then does the answer come back, so a test can cancel or hold the
// call exactly there. Later writes pass straight through.
import type { ContentServerWrites } from "../../src/app/ports/content-server.js";

type Act = () => void | Promise<void>;

const once = (act: Act) => {
  let done = false;
  return async (): Promise<void> => {
    if (done) return;
    done = true;
    await act();
  };
};

export function atFirstAdd(server: ContentServerWrites, act: Act): void {
  const send = server.addBook.bind(server);
  const step = once(act);
  server.addBook = async (...args) => {
    const sent = await send(...args);
    await step();
    return sent;
  };
}

export function atFirstSetFields(server: ContentServerWrites, act: Act): void {
  const send = server.setFields.bind(server);
  const step = once(act);
  server.setFields = async (call) => {
    const sent = await send(call);
    await step();
    return sent;
  };
}
