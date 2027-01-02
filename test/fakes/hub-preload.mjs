// Preloaded into the `models download` process under test, so the real entry runs: the pins become
// the test's small files, and https://huggingface.co becomes the local file server. A request to any
// other address fails.
import { registerHooks } from "node:module";

const pins = new URL("hub-pins.mjs", import.meta.url).href;

registerHooks({
  resolve: (specifier, context, nextResolve) =>
    specifier.endsWith("/model-pins.js") ? { url: pins, shortCircuit: true } : nextResolve(specifier, context),
});

const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(String(input));
  if (url.origin !== "https://huggingface.co") return Promise.reject(new Error(`not a pinned address: ${url.href}`));
  return realFetch(new URL(url.pathname, process.env.CMCP_TEST_HUB), init);
};
