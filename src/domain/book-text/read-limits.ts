// The time limit of one Book text read, by the kind of read the caller asks for (ADR-0063). Pure.

/**
 * Which kind of read a Book text request makes: a tool call, one Book of a page that must end at `endsAt`
 * (ms on the server's clock), or one Book of an Index build whose conversion may take `conversionMs`.
 */
export type BookTextRead =
  | { kind: "call" }
  | { kind: "page"; endsAt: number }
  | { kind: "build"; conversionMs: number };
