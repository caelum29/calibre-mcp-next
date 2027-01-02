// Both model adapters over a models folder on disk: when they load, offline and from where, and how each failure comes
// back as a value. The library is a fake one but in the last block, which loads the real one over files that are no model.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTransformersEmbedder } from "../../../src/adapters/models/transformers-embedder.js";
import { createTransformersReranker } from "../../../src/adapters/models/transformers-reranker.js";
import type { ModelSource } from "../../../src/adapters/models/lazy-model.js";
import { FakeModelLibrary } from "../../fakes/fake-model-library.js";
import { modelFolder, REPOSITORY } from "./model-folder.js";

let models: ReturnType<typeof modelFolder>;
let library: FakeModelLibrary;

beforeEach(() => {
  models = modelFolder();
  library = new FakeModelLibrary();
});
afterEach(() => {
  vi.unstubAllGlobals();
  models.remove();
});

/** Each adapter as one call that needs its model; a call that works answers `ok`. */
const ADAPTERS = [
  {
    name: "embedder",
    callOf: (source: ModelSource) => {
      const embedder = createTransformersEmbedder(source);
      return () => embedder.embedQuery("a question");
    },
  },
  {
    name: "reranker",
    callOf: (source: ModelSource) => {
      const reranker = createTransformersReranker(source);
      return () => reranker.rerank("a question", ["a text"]);
    },
  },
];

const OK = expect.objectContaining({ ok: true });

describe.each(ADAPTERS)("the $name over a models folder", ({ callOf }) => {
  const connect = () => callOf({ ...models.source, library: library.load });

  it("answers by what the folder holds now: empty, then broken, then right, with no restart", async () => {
    const call = connect();
    expect(await call()).toEqual({
      ok: false,
      error: { code: "models_missing", paths: [models.config, models.weights] },
    });
    models.fillBroken();
    expect(await call()).toEqual({
      ok: false,
      error: { code: "models_unusable", path: models.weights, reason: "it does not match its checksum" },
    });
    expect(library.imports).toBe(0);
    models.fill();
    expect(await call()).toEqual(OK);
  });

  it("loads the model once, from the folder, and never from the network", async () => {
    models.fill();
    const call = connect();
    expect(await Promise.all([call(), call()])).toEqual([OK, OK]);
    expect(await call()).toEqual(OK);
    expect(library.imports).toBe(1);
    expect(library.env).toMatchObject({
      allowRemoteModels: false,
      localModelPath: models.folder,
      // the library's own cache folder could hold another file under the same name
      useFSCache: false,
      // its lines would stand between the JSON lines of the Server log
      logLevel: 50,
    });
    expect(library.loaded.every((args) => args.includes(REPOSITORY))).toBe(true);
  });

  it("does not remember a model that did not load", async () => {
    models.fill();
    library.onLoad = () => Promise.reject(new Error("no memory for it"));
    const call = connect();
    const failed = {
      ok: false,
      error: {
        code: "models_unusable",
        path: models.source.files.folder() + `/${REPOSITORY}`,
        reason: "no memory for it",
      },
    };
    expect(await Promise.all([call(), call()])).toEqual([failed, failed]);
    library.onLoad = () => Promise.resolve();
    expect(await call()).toEqual(OK);
  });

  it("does not remember a run that failed", async () => {
    models.fill();
    library.onRun = () => Promise.reject(new Error("the run broke"));
    const call = connect();
    expect(await call()).toMatchObject({ ok: false, error: { code: "models_unusable", reason: "the run broke" } });
    library.onRun = () => Promise.resolve();
    expect(await call()).toEqual(OK);
  });
});

/** Lets the test hold the first run, and end it as it likes. */
function holdFirstRun() {
  const end = { finish: () => {}, fail: (_error: Error) => {} };
  const started = new Promise<void>((resolve) => {
    library.onRun = () => {
      library.onRun = () => Promise.resolve();
      resolve();
      return new Promise<void>((finish, fail) => {
        Object.assign(end, { finish, fail });
      });
    };
  });
  return { started, end };
}

/** Each adapter as one call over enough texts for three runs, and how many runs there were. */
const LONG_CALLS = [
  {
    name: "embedder",
    connect: async () => {
      const loaded = await createTransformersEmbedder({ ...models.source, library: library.load }).forPassages();
      if (!loaded.ok) throw new Error(loaded.error.code);
      const texts = Array.from({ length: 21 }, (_, i) => `text ${i}`);
      return (signal?: AbortSignal) => loaded.value.embedPassages(texts, signal);
    },
    runs: () => library.batches.length,
  },
  {
    name: "reranker",
    connect: () => {
      const reranker = createTransformersReranker({ ...models.source, library: library.load });
      return Promise.resolve((signal?: AbortSignal) => reranker.rerank("a question", ["one", "two", "three"], signal));
    },
    runs: () => library.pairs.length,
  },
];

describe.each(LONG_CALLS)("a cancelled call of the $name", ({ connect, runs }) => {
  beforeEach(() => models.fill());

  it("ends after the run under way, and the next call is answered", async () => {
    const call = await connect();
    const held = holdFirstRun();
    const controller = new AbortController();
    const cancelled = call(controller.signal);
    await held.started;
    controller.abort();
    held.end.finish();
    expect(await cancelled).toEqual({ ok: false, error: { code: "conversion_aborted" } });
    expect(runs()).toBe(1);
    expect(await call()).toEqual(OK);
    expect(runs()).toBe(4);
  });

  it("gets a value also when the model fails after the cancel, and the next call is answered", async () => {
    const call = await connect();
    const held = holdFirstRun();
    const controller = new AbortController();
    const cancelled = call(controller.signal);
    await held.started;
    controller.abort();
    held.end.fail(new Error("too late"));
    expect(await cancelled).toMatchObject({ ok: false });
    expect(runs()).toBe(1);
    expect(await call()).toEqual(OK);
  });
});

function withoutNetwork() {
  const fetched = vi.fn<typeof fetch>(() => Promise.reject(new Error("no network in this test")));
  vi.stubGlobal("fetch", fetched);
  return fetched;
}

describe("the real library", () => {
  it.each(ADAPTERS)("answers files that are no model as a value and asks no network [$name]", async ({ callOf }) => {
    const fetched = withoutNetwork();
    models.fill();
    const answer = await callOf(models.source)();
    expect(answer).toMatchObject({ ok: false, error: { code: "models_unusable" } });
    expect(fetched).not.toHaveBeenCalled();
  });
});
