import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync, deflateSync } from "node:zlib";
import { decodeJavaSaveNbt as decode, SAVE_NBT_MAX_INPUT_BYTES } from "./dist/validate/save-nbt.js";

const b = (...v) => Buffer.from(v);
const root = (...tags) => Buffer.concat([b(10, 0, 0), ...tags, b(0)]);
const named = (id, name, value) => Buffer.concat([b(id, 0, name.length), Buffer.from(name), value]);
const n = (v) => { const buf = Buffer.alloc(4); buf.writeInt32BE(v); return buf; };
const code = (expected) => (e) => e.name === "SaveNbtError" && e.code === expected;

test("typed values, null prototype, lists, signed longs and all compression options", () => {
  const raw = root(named(1, "__proto__", b(255)), named(2, "short", b(0, 5)), named(3, "int", n(5)),
    named(4, "large", b(0x7f,255,255,255,255,255,255,255)), named(7, "bytes", Buffer.concat([n(2), b(255,1)])),
    named(9, "list", Buffer.concat([b(3), n(1), n(7)])), named(9, "empty", Buffer.concat([b(8), n(0)])));
  for (const [kind, input] of [["none", raw], ["gzip", gzipSync(raw)], ["zlib", deflateSync(raw)]]) {
    const { compression, root: result } = decode(input);
    assert.equal(compression, kind);
    assert.equal(Object.getPrototypeOf(result.value), null);
    assert.deepEqual(result.value.__proto__, {type:"byte",value:-1});
    assert.deepEqual(result.value.short, {type:"short",value:5});
    assert.deepEqual(result.value.int, {type:"int",value:5});
    assert.equal(result.value.large.value, 9223372036854775807n);
    assert.deepEqual(result.value.bytes.value, [-1,1]);
    assert.deepEqual(result.value.list.value, [{type:"int",value:7}]);
    assert.equal(result.value.empty.elementType, "string");
  }
});

test("modified UTF-8 preserves encoded NULL and supplementary code units", () => {
  const raw = root(named(8,"text",b(0,8,0xc0,0x80,0xed,0xa0,0xbd,0xed,0xb8,0x80)));
  assert.equal(decode(raw).root.value.text.value, String.fromCharCode(0,0xd83d,0xde00));
  assert.throws(() => decode(root(named(8,"text",b(0,2,0xc1,0x81)))), code("NBT_FORMAT"));
});

test("rejects malformed, ambiguous, truncated and trailing input", () => {
  const cases = [b(1), b(10,0,0), b(10,0,0,0,42),
    root(named(1,"x",b(1)),named(1,"x",b(2))), root(named(11,"x",n(-1))),
    root(named(9,"x",Buffer.concat([b(0),n(1)]))), root(named(44,"x",b(0)))];
  for (const input of cases) assert.throws(() => decode(input), code("NBT_FORMAT"));
  assert.throws(() => decode(gzipSync(root()).subarray(0, 13)), code("NBT_COMPRESSION"));
  assert.throws(() => decode(Buffer.concat([deflateSync(root()), b(5)])), code("NBT_COMPRESSION"));
});

test("bounds on source size, inflate output, collection count and depth", () => {
  assert.throws(() => decode(Buffer.alloc(SAVE_NBT_MAX_INPUT_BYTES + 1)), code("NBT_LIMIT"));
  assert.throws(() => decode(gzipSync(Buffer.alloc(8 * 1024 * 1024 + 1))), code("NBT_LIMIT"));
  assert.throws(() => decode(root(named(7,"many",n(200_001)))), code("NBT_LIMIT"));
  let contents = b(0);
  for (let i = 0; i < 50; i++) contents = Buffer.concat([named(10,"c",contents),b(0)]);
  assert.throws(() => decode(Buffer.concat([b(10,0,0),contents])), code("NBT_LIMIT"));
});
