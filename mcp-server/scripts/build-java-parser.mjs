/** Build the release's self-contained Java CST parser from audited, locked npm inputs. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build, version as esbuildVersion } from "esbuild";

const SERVER = fileURLToPath(new URL("../", import.meta.url));
const OUT_DIR = join(SERVER, "dist", "vendor");
const ENTRY = "node_modules/java-parser/src/index.js";
const OUTPUT = "dist/vendor/java-parser.mjs";
const SBOM = "java-parser.provenance.json";
const LICENSES = "java-parser.LICENSES.txt";
// This *exact* reviewable input list must agree with esbuild's observed graph.
const approved = new Map([
  ["@chevrotain/cst-dts-gen", ["11.2.0", "Apache-2.0", "LICENSE.txt"]],
  ["@chevrotain/gast", ["11.2.0", "Apache-2.0", "LICENSE.txt"]],
  ["@chevrotain/regexp-to-ast", ["11.2.0", "Apache-2.0", "LICENSE.txt"]],
  ["@chevrotain/types", ["11.2.0", "Apache-2.0", "LICENSE.txt"]],
  ["@chevrotain/utils", ["11.2.0", "Apache-2.0", "LICENSE.txt"]],
  ["chevrotain", ["11.2.0", "Apache-2.0", "LICENSE.txt"]],
  ["chevrotain-allstar", ["0.3.1", "MIT", "LICENSE"]],
  ["java-parser", ["3.0.1", "Apache-2.0", "LICENSE"]],
  ["lodash", ["4.18.1", "MIT", "LICENSE"]],
  ["lodash-es", ["4.18.1", "MIT", "LICENSE"]],
]);
const hash = (data) => createHash("sha256").update(data).digest("hex");
const lock = JSON.parse(readFileSync(join(SERVER, "package-lock.json"), "utf8"));
const packed = await build({
  absWorkingDir: SERVER,
  entryPoints: [ENTRY],
  outfile: OUTPUT,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  legalComments: "eof",
  metafile: true,
  write: false,
});

const outputs = Object.values(packed.metafile.outputs);
assert.equal(outputs.length, 1, "expected a single pure-JS parser");
assert.deepEqual(outputs[0].imports, [], "Java CST parser may not load any external dependency");
assert.deepEqual(outputs[0].exports.sort(), ["BaseJavaCstVisitor", "BaseJavaCstVisitorWithDefaults", "default", "lexAndParse", "parse"]);
assert.equal(packed.outputFiles.length, 1);
assert.equal(packed.outputFiles[0].path, resolve(SERVER, OUTPUT));

function packageOf(input) {
  const slash = input.replaceAll("\\", "/");
  const m = /^node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(slash);
  assert(m && approved.has(m[1]) && !slash.slice(m[0].length).split("/").includes("node_modules"),
    "Unreviewed parser input: " + slash);
  return m[1];
}
const inputs = new Set(Object.keys(packed.metafile.inputs).map(packageOf));
const expectedInputs = [...approved.keys()].filter(name => name !== "@chevrotain/types");
assert.deepEqual([...inputs].sort(), expectedInputs.sort(), "Review every parser input graph change");
const bytesInBundle = new Map();
for (const [file, { bytesInOutput }] of Object.entries(outputs[0].inputs)) {
  const name = packageOf(file);
  if (bytesInOutput > 0) bytesInBundle.set(name, (bytesInBundle.get(name) ?? 0) + bytesInOutput);
}
const expectedEmitted = expectedInputs.filter(name => name !== "@chevrotain/cst-dts-gen");
assert.deepEqual([...bytesInBundle.keys()].sort(), expectedEmitted, "Review every emitted dependency change");
const notices = [];
const packages = [];
for (const [name, [version, license, licenseFile]] of approved) {
  const dir = join(SERVER, "node_modules", name);
  const installed = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const pin = lock.packages["node_modules/" + name];
  assert.equal(installed.name, name);
  assert.equal(installed.version, version, name);
  assert.equal(installed.license, license, name);
  assert.equal(pin?.version, version, name);
  assert.match(pin?.integrity ?? "", /^sha512-[A-Za-z0-9+/]+=*$/, name);
  assert.equal(new URL(pin.resolved).origin, "https://registry.npmjs.org", name);
  const terms = readFileSync(join(dir, licenseFile), "utf8");
  assert(terms.trim().length > 50, "Missing license terms for " + name);
  notices.push("=== " + name + "@" + version + " · " + license + " (" + licenseFile + ") ===\n" + terms);
  const notice = lstatSync(join(dir, "NOTICE"), { throwIfNoEntry: false });
  if (notice?.isFile()) notices.push("=== " + name + " NOTICE ===\n" + readFileSync(join(dir, "NOTICE"), "utf8"));
  packages.push({
    name, version, license, licenseFile, licenseSha256: hash(terms), registry: pin.resolved, integrity: pin.integrity,
    analyzed: inputs.has(name), bytesInBundle: bytesInBundle.get(name) ?? 0,
  });
}
assert.equal(lock.packages["node_modules/esbuild"]?.version, esbuildVersion);
const data = packed.outputFiles[0].contents;
const manifest = JSON.stringify({
  artifact: "java-parser.mjs",
  sha256: hash(data),
  builder: "esbuild@" + esbuildVersion,
  install: "npm ci from mcp-server/package-lock.json; audit with dev dependencies included",
  externalImports: [],
  packages,
}, null, 2) + "\n";

// Writes only the three fixed build outputs under non-symlink dist/vendor.
const dist = join(SERVER, "dist");
for (const dir of [dist, OUT_DIR]) {
  const present = lstatSync(dir, { throwIfNoEntry: false });
  if (!present) mkdirSync(dir);
  else assert(present.isDirectory() && !present.isSymbolicLink(), "Not a regular build directory: " + dir);
}
for (const [name, bytes] of [["java-parser.mjs", data], [SBOM, manifest], [LICENSES, notices.join("\n\n")]]) {
  const out = join(OUT_DIR, name);
  const present = lstatSync(out, { throwIfNoEntry: false });
  assert(!present || (present.isFile() && !present.isSymbolicLink() && present.nlink === 1), "Not a regular build file: " + out);
  writeFileSync(out, bytes);
}
