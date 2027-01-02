// A Reranker without a model: a test gives the scores, or breaks it. It remembers what it was asked.
import type { Reranker } from "../../src/app/ports/reranker.js";
import { err, ok } from "../../src/domain/kernel/result.js";

export class FakeReranker implements Reranker {
  readonly #scoreOf: ((text: string) => number) | "broken";
  /** The question and the texts of every call, in order. */
  readonly calls: { question: string; texts: string[] }[] = [];

  constructor(scoreOf: ((text: string) => number) | "broken") {
    this.#scoreOf = scoreOf;
  }

  rerank(question: string, texts: readonly string[], signal?: AbortSignal): ReturnType<Reranker["rerank"]> {
    this.calls.push({ question, texts: [...texts] });
    if (signal?.aborted) return Promise.resolve(err({ code: "conversion_aborted" }));
    return Promise.resolve(
      this.#scoreOf === "broken"
        ? err({ code: "models_unusable", path: "/models/reranker", reason: "broken by the test" })
        : ok(texts.map(this.#scoreOf)),
    );
  }
}
