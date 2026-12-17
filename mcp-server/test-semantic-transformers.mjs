import assert from "node:assert/strict";
import { register } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const mocked = `
import { isAbsolute } from "node:path";
export const env = {};
export const calls = [];
export const output = { width: 384, rows: null, truncate: false };
export async function pipeline(task, model, options) {
  calls.push({ task, model, options, remote: env.allowRemoteModels, local: env.allowLocalModels });
  // v4 discovers config before it looks at options.cache_dir.
  if (!isAbsolute(model)) throw new Error("model preflight requires an absolute path");
  if (model.includes("missing")) throw new Error("model absent");
  return async (texts, options) => {
    if (options.pooling !== "mean" || options.normalize !== true) throw new Error("wrong pooling");
    return { dims: [output.rows ?? texts.length, output.width],
      data: new Float32Array(texts.length * output.width - (output.truncate ? 1 : 0)) };
  };
}`;
const packageURL = "data:text/javascript," + encodeURIComponent(mocked);
register("data:text/javascript," + encodeURIComponent(
  `export async function resolve(specifier, context, next) {
    return specifier === "@huggingface/transformers"
      ? { url: ${JSON.stringify(packageURL)}, shortCircuit: true }
      : next(specifier, context);
  }`,
));
globalThis.fetch = () => { throw new Error("unexpected outbound request"); };
const { calls, output } = await import(packageURL);
const { getEmbedder, EMBEDDING_DIM, EMBEDDING_MODEL } = await import(process.argv[2]
  ? pathToFileURL(resolve(process.argv[2])).href : "./dist/docs-platform/semantic/embeddings.js");
assert.equal(EMBEDDING_DIM, 384);
assert.equal(EMBEDDING_MODEL, "Xenova/all-MiniLM-L6-v2");
const root = resolve("fixture-a");
const first = getEmbedder(root);
assert.equal(getEmbedder(root), first);
const [embedder] = await Promise.all([first, getEmbedder(resolve("fixture-b"))]);
assert.deepEqual(calls.map(x => x.options.cache_dir), [join(root, "_models"), join(resolve("fixture-b"), "_models")]);
for (const { task, model, options, remote, local } of calls) {
  assert.equal(task, "feature-extraction");
  assert.equal(model, join(options.cache_dir, EMBEDDING_MODEL));
  assert.deepEqual(options, { device:"cpu", dtype:"q8", cache_dir: options.cache_dir, local_files_only:true });
  assert.equal(remote, false);
  assert.equal(local, true);
}
assert.deepEqual(await embedder.embed([]), []);
assert.deepEqual((await embedder.embed(["one", "two"])).map(row => row.length), [384, 384]);
output.width = 385;
await assert.rejects(embedder.embed(["bad dimension"]), /Invalid embedding shape/);
output.width = 384; output.rows = 2;
await assert.rejects(embedder.embed(["bad batch"]), /Invalid embedding shape/);
output.rows = null; output.truncate = true;
await assert.rejects(embedder.embed(["truncated tensor"]), /Invalid embedding shape/);
const missing = resolve("fixture-missing");
const failed = getEmbedder(missing);
await assert.rejects(failed, /model absent/);
const retry = getEmbedder(missing);
assert.notEqual(retry, failed);
await assert.rejects(retry, /model absent/);
console.log("PASS: CPU q8, local-only per root, batch shape and missing-model retry (mock; no model)");
