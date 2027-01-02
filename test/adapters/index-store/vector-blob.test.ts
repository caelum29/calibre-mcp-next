// A vector as a cell of the Index: 32-bit floats, one after the other. Ported from the encode and decode cases of the Old
// server's test/semantic/vector.test.ts.
import { describe, expect, it } from "vitest";
import { decodeVector as decode, encodeVector as encode } from "../../../src/adapters/index-store/vector-blob.js";
import { EMBED_DIM } from "./old-store.js";

const encodeVector = (v: Float32Array) => encode(v, EMBED_DIM);
const decodeVector = (blob: Uint8Array) => decode(blob, EMBED_DIM);

/** A 384-dim vector filled by a generator (for round-trip fidelity checks). */
const vec = (fn: (i: number) => number) => Float32Array.from({ length: EMBED_DIM }, (_, i) => fn(i));

describe("encodeVector / decodeVector", () => {
  it("round-trips a vector exactly (Float32 precision)", () => {
    const v = vec((i) => Math.sin(i) * 0.5);
    const back = decodeVector(encodeVector(v));
    // Float32 storage → compare against the Float32-rounded source, not the f64 sines.
    for (let i = 0; i < EMBED_DIM; i++) expect(back[i]).toBe(v[i]);
  });

  it("produces a 1536-byte blob", () => {
    expect(encodeVector(vec(() => 0.1)).byteLength).toBe(EMBED_DIM * 4);
  });

  it("decodes correctly from a view with a non-zero byteOffset", () => {
    const blob = encodeVector(vec((i) => i * 0.001));
    // Simulate node:sqlite handing back a view into a larger pooled buffer.
    const padded = Buffer.concat([Buffer.from([1, 2, 3]), blob]);
    const view = new Uint8Array(padded.buffer, padded.byteOffset + 3, blob.byteLength);
    expect(view.byteOffset).not.toBe(0);
    const back = decodeVector(view);
    const direct = decodeVector(blob);
    for (let i = 0; i < EMBED_DIM; i++) expect(back[i]).toBe(direct[i]);
  });

  it("rejects a wrong-length vector on encode", () => {
    expect(() => encodeVector(new Float32Array(10))).toThrow();
  });

  it("rejects a wrong-size blob on decode", () => {
    expect(() => decodeVector(new Uint8Array(100))).toThrow();
    expect(() => decodeVector(new Uint8Array(1540))).toThrow("expected a vector of 1536 bytes, got 1540");
  });
});
