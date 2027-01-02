// Why a search model gives no answer, as values (ADR-0016). `models download` mends a file that is missing or wrong.

export type ModelError =
  /** Files of a model are not in the models folder; `paths` names each in full. */
  | { code: "models_missing"; paths: string[] }
  /** The files are there and one fails its check, or the model does not load or run. `path` is that file, or the model's folder. */
  | { code: "models_unusable"; path: string; reason: string };

/** What can end a run over several texts: also the cancel of the call, as for a Book's download (ADR-0063). */
export type ModelRunError = ModelError | { code: "conversion_aborted" };
