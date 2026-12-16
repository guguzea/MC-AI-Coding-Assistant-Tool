import { gunzipSync, inflateSync } from "node:zlib";

export const SAVE_NBT_MAX_INPUT_BYTES = 2 * 1024 * 1024;
const MAX_EXPANDED = 8 * 1024 * 1024;
const MAX_DEPTH = 48;
const MAX_ITEMS = 200_000;
export type SaveNbtTag =
  | { type: "byte" | "short" | "int" | "float" | "double"; value: number }
  | { type: "long"; value: bigint }
  | { type: "string"; value: string }
  | { type: "compound"; value: Record<string, SaveNbtTag> }
  | { type: "list"; value: SaveNbtTag[]; elementType: SaveNbtTag["type"] | "end" }
  | { type: "byteArray" | "intArray"; value: number[] }
  | { type: "longArray"; value: bigint[] };
export class SaveNbtError extends Error {
  constructor(public readonly code: "NBT_LIMIT" | "NBT_FORMAT" | "NBT_COMPRESSION", message: string) {
    super(message);
    this.name = "SaveNbtError";
  }
}
const TYPES = ["end", "byte", "short", "int", "long", "float", "double", "byteArray", "string", "list", "compound", "intArray", "longArray"] as const;
const WIDTH = [0, 1, 2, 4, 8, 4, 8] as const;
const malformed = (message: string): never => { throw new SaveNbtError("NBT_FORMAT", message); };
const limited = (message: string): never => { throw new SaveNbtError("NBT_LIMIT", message); };

// NBT uses DataInput's modified UTF-8: null is C0 80 and supplementary
// characters are encoded via two UTF-16 surrogate code units.
function decodeMutf8(bytes: Buffer): string {
  const units: string[] = [];
  const continuation = (x: number | undefined): number => {
    if (x === undefined || (x & 0xc0) !== 0x80) return malformed("Invalid modified UTF-8 continuation");
    return x & 63;
  };
  for (let i = 0; i < bytes.length;) {
    const first = bytes[i++]!;
    let value: number;
    if (first > 0 && first < 0x80) value = first;
    else if ((first & 0xe0) === 0xc0) {
      value = ((first & 31) << 6) | continuation(bytes[i++]);
      if (value < 128 && !(first === 0xc0 && value === 0)) malformed("Overlong modified UTF-8");
    } else if ((first & 0xf0) === 0xe0) {
      value = ((first & 15) << 12) | (continuation(bytes[i++]) << 6) | continuation(bytes[i++]);
      if (value < 2048) malformed("Overlong modified UTF-8");
    } else return malformed("Invalid modified UTF-8 lead byte");
    units.push(String.fromCharCode(value));
  }
  return units.join("");
}

export function decodeJavaSaveNbt(input: Buffer): {
  compression: "none" | "gzip" | "zlib"; root: Extract<SaveNbtTag, { type: "compound" }>;
} {
  if (input.length > SAVE_NBT_MAX_INPUT_BYTES) limited("Input exceeds 2 MiB");
  const a = input[0], b = input[1];
  const compression = a === 0x1f && b === 0x8b ? "gzip" :
    a !== undefined && b !== undefined && (a & 15) === 8 && (a >> 4) <= 7 &&
    ((a << 8) | b) % 31 === 0 ? "zlib" : "none";
  let data = input;
  if (compression !== "none") {
    try {
      const result = (compression === "gzip" ? gunzipSync : inflateSync)(input, {
        maxOutputLength: MAX_EXPANDED, info: true,
      }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
      if (result.engine.bytesWritten !== input.length) {
        throw new SaveNbtError("NBT_COMPRESSION", "Trailing compressed input");
      }
      data = result.buffer;
    } catch (error) {
      if (error instanceof SaveNbtError) throw error;
      if ((error as NodeJS.ErrnoException)?.code === "ERR_BUFFER_TOO_LARGE") limited("Expanded input exceeds 8 MiB");
      throw new SaveNbtError("NBT_COMPRESSION", "Invalid gzip or zlib stream");
    }
  }

  let pos = 0;
  let budget = MAX_ITEMS;
  const take = (n: number): number => {
    if (n < 0 || n > data.length - pos) return malformed("Truncated NBT payload");
    const offset = pos;
    pos += n;
    return offset;
  };
  const consume = (n: number): void => {
    if (n > budget) limited("NBT item count exceeds limit");
    budget -= n;
  };
  const int = () => data.readInt32BE(take(4));
  const byte = () => data.readUInt8(take(1));
  const str = () => {
    const n = data.readUInt16BE(take(2));
    const offset = take(n);
    return decodeMutf8(data.subarray(offset, offset + n));
  };
  const count = (): number => {
    const n = int();
    if (n < 0) return malformed("Negative NBT collection length");
    if (n > budget) limited("NBT collection exceeds item limit");
    return n;
  };
  const tag = (id: number, depth: number): SaveNbtTag => {
    if (depth > MAX_DEPTH) limited("NBT nesting exceeds 48 levels");
    consume(1);
    switch (id) {
      case 1: return { type: "byte", value: data.readInt8(take(1)) };
      case 2: return { type: "short", value: data.readInt16BE(take(2)) };
      case 3: return { type: "int", value: int() };
      case 4: return { type: "long", value: data.readBigInt64BE(take(8)) };
      case 5: return { type: "float", value: data.readFloatBE(take(4)) };
      case 6: return { type: "double", value: data.readDoubleBE(take(8)) };
      case 7: case 11: case 12: {
        const n = count();
        consume(n);
        const width = id === 7 ? 1 : id === 11 ? 4 : 8;
        const start = take(n * width);
        if (id === 12) return { type: "longArray", value: Array.from({ length: n }, (_, i) => data.readBigInt64BE(start + 8 * i)) };
        return { type: id === 7 ? "byteArray" : "intArray", value: Array.from({ length: n }, (_, i) => id === 7 ? data.readInt8(start + i) : data.readInt32BE(start + 4 * i)) };
      }
      case 8: return { type: "string", value: str() };
      case 9: {
        const kind = byte(), n = count();
        const elementType = TYPES[kind];
        if (elementType === undefined || (kind === 0 && n !== 0)) return malformed("Invalid NBT list type");
        if (n * (kind <= 6 ? (WIDTH[kind] || 1) : 1) > data.length - pos) return malformed("Truncated NBT list");
        const value: SaveNbtTag[] = [];
        for (let i = 0; i < n; i++) value.push(tag(kind, depth + 1));
        return { type: "list", value, elementType };
      }
      case 10: {
        const value: Record<string, SaveNbtTag> = Object.create(null);
        for (let child = byte(); child !== 0; child = byte()) {
          if (child >= TYPES.length) return malformed("Unknown NBT tag type");
          const key = str();
          if (Object.prototype.hasOwnProperty.call(value, key)) return malformed("Duplicate NBT compound key");
          value[key] = tag(child, depth + 1);
        }
        return { type: "compound", value };
      }
      default: return malformed("Unknown NBT tag type");
    }
  };
  if (byte() !== 10) return malformed("Expected named big-endian Java NBT root compound");
  str();
  const root = tag(10, 0);
  if (root.type !== "compound" || pos !== data.length) return malformed("Trailing NBT input");
  return { compression, root };
}
