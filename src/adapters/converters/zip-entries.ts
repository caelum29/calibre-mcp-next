// Reads files out of a zip (an EPUB) in process with node:zlib, so no unzip program is needed
// (ADR-0004 keeps local processes to the text converters). Only what an EPUB uses: stored and
// deflated entries, no zip64, no encryption. Each entry is capped, so a zip bomb cannot fill memory.
import { inflateRawSync } from "node:zlib";

const END_OF_DIRECTORY = 0x06_05_4b_50;
const DIRECTORY_ENTRY = 0x02_01_4b_50;
const LOCAL_HEADER = 0x04_03_4b_50;
// The end record sits in the last 22 bytes plus a comment of up to 64 KiB.
const MAX_TAIL = 22 + 0xff_ff;

interface Entry {
  method: number;
  compressedSize: number;
  localOffset: number;
}

/** Reads one entry's bytes, at most `maxBytes` inflated; undefined when it is missing, too big or damaged. */
export type ZipReader = (name: string, maxBytes?: number) => Buffer | undefined;

function directory(buf: Buffer): Map<string, Entry> | undefined {
  const from = Math.max(0, buf.length - MAX_TAIL);
  let end = -1;
  for (let at = buf.length - 22; at >= from; at -= 1) {
    if (buf.readUInt32LE(at) === END_OF_DIRECTORY) {
      end = at;
      break;
    }
  }
  if (end < 0) return undefined;
  const count = buf.readUInt16LE(end + 10);
  const entries = new Map<string, Entry>();
  let at = buf.readUInt32LE(end + 16);
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== DIRECTORY_ENTRY) return undefined;
    const nameLength = buf.readUInt16LE(at + 28);
    const name = buf.toString("utf8", at + 46, at + 46 + nameLength);
    entries.set(name, {
      method: buf.readUInt16LE(at + 10),
      compressedSize: buf.readUInt32LE(at + 20),
      localOffset: buf.readUInt32LE(at + 42),
    });
    at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return entries;
}

function entryBytes(buf: Buffer, entry: Entry, maxBytes: number): Buffer | undefined {
  const at = entry.localOffset;
  if (at + 30 > buf.length || buf.readUInt32LE(at) !== LOCAL_HEADER) return undefined;
  const start = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28);
  const data = buf.subarray(start, start + entry.compressedSize);
  if (data.length !== entry.compressedSize) return undefined;
  if (entry.method === 0) return data.length <= maxBytes ? data : undefined;
  if (entry.method !== 8) return undefined;
  try {
    return inflateRawSync(data, { maxOutputLength: maxBytes });
  } catch {
    return undefined;
  }
}

/** A reader over `bytes`, or undefined when they are not a zip this reader understands. */
export function openZip(bytes: Uint8Array, maxEntryBytes: number): ZipReader | undefined {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = buf.length >= 22 ? directory(buf) : undefined;
  if (!entries) return undefined;
  return (name, maxBytes = maxEntryBytes) => {
    const entry = entries.get(name);
    return entry && entryBytes(buf, entry, Math.min(maxBytes, maxEntryBytes));
  };
}
