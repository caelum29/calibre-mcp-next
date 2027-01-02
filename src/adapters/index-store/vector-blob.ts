// How a vector lies in a row of the Index: its numbers as 32-bit floats, little-endian. Ported from the Old server's
// src/semantic/vector.ts.

const BYTES = Float32Array.BYTES_PER_ELEMENT;

/** The bytes of a vector with `dimension` numbers. */
export function encodeVector(vector: Float32Array, dimension: number): Uint8Array {
  if (vector.length !== dimension) throw new Error(`expected a vector of ${dimension} numbers, got ${vector.length}`);
  const blob = new Uint8Array(dimension * BYTES);
  const view = new DataView(blob.buffer);
  for (const [i, x] of vector.entries()) view.setFloat32(i * BYTES, x, true);
  return blob;
}

/** The numbers of a stored vector. */
export function decodeVector(blob: Uint8Array, dimension: number): Float32Array {
  if (blob.byteLength !== dimension * BYTES) {
    throw new Error(`expected a vector of ${dimension * BYTES} bytes, got ${blob.byteLength}`);
  }
  const vector = new Float32Array(dimension);
  // a view: the blob may start anywhere in a larger buffer, where a Float32Array cannot
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  for (let i = 0; i < dimension; i++) vector[i] = view.getFloat32(i * BYTES, true);
  return vector;
}
