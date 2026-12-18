import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { lexAndParse, parse } from "./dist/vendor/java-parser.mjs";
import { parse as officialParse } from "java-parser";

const require = createRequire(import.meta.url);

test("MCP launches Node with an ordinary argument unchanged", () => {
  const sdkRequire = createRequire(require.resolve("@modelcontextprotocol/sdk/client/stdio.js"));
  const spawn = sdkRequire("cross-spawn");
  const arg = "loader docs example";
  const result = spawn.sync(process.execPath, [
    "-e", "process.stdout.write(process.argv[1])", arg,
  ], { encoding: "utf8", timeout: 10_000, windowsHide: true });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, arg);
});

test("MCP's Express proxy address module keeps loopback trust scoped", () => {
  const sdkRequire = createRequire(require.resolve("@modelcontextprotocol/sdk/server/index.js"));
  const expressRequire = createRequire(sdkRequire.resolve("express"));
  const isLoopback = expressRequire("proxy-addr").compile("loopback");
  assert.equal(isLoopback("127.0.0.1"), true);
  assert.equal(isLoopback("::1"), true);
  assert.equal(isLoopback("203.0.113.10"), false);
});

test("bundled Java parser agrees with the locked source CST and rejects malformed Java", () => {
  const source = "package sample; public record ModKey(int value) { public int getValue() { return value; } }";
  const cst = parse(source);
  assert.equal(cst.name, "compilationUnit");
  // Chevrotain token constructors are module-local; compare the observable CST instead.
  function shape(node) {
    return node.children
      ? [node.name, node.location, Object.entries(node.children).map(([k, v]) => [k, v.map(shape)])]
      : [node.image, node.tokenType.name, node.startOffset, node.endOffset,
          node.startLine, node.endLine, node.startColumn, node.endColumn];
  }
  assert.deepEqual(shape(cst), shape(officialParse(source)));
  const analyzed = lexAndParse(source);
  assert.deepEqual(shape(analyzed.cst), shape(cst));
  assert(analyzed.tokens.some(token => token.image === "ModKey"));
  assert.throws(() => parse("package sample; public record {"));
});

test("the emitted parser reports the actual audited graph, bytes and bundled license notices", () => {
  const read = name => readFileSync(new URL("./dist/vendor/" + name, import.meta.url));
  const provenance = JSON.parse(read("java-parser.provenance.json"));
  assert.equal(provenance.sha256, createHash("sha256").update(read(provenance.artifact)).digest("hex"));
  assert.deepEqual(provenance.externalImports, []);
  const licenses = read("java-parser.LICENSES.txt").toString("utf8");
  const lock = JSON.parse(readFileSync(new URL("./package-lock.json", import.meta.url), "utf8"));
  assert.equal(provenance.packages.length, 10);
  assert.equal(provenance.packages.filter(row => row.analyzed).length, 9);
  assert.equal(provenance.packages.filter(row => row.bytesInBundle > 0).length, 8);
  assert.equal(provenance.packages.find(row => row.name === "@chevrotain/types")?.analyzed, false);
  assert.equal(provenance.packages.find(row => row.name === "@chevrotain/cst-dts-gen")?.bytesInBundle, 0);
  for (const {name, version, integrity} of provenance.packages) {
    const locked = lock.packages["node_modules/" + name];
    assert.equal(locked.dev, true, name);
    assert.equal(locked.integrity, integrity, name);
    assert.equal(locked.version, version, name);
    assert.ok(licenses.includes("=== " + name + "@" + version + " · "), name);
  }
  for (const name of ["lodash", "lodash-es"]) {
    const row = provenance.packages.find(row => row.name === name);
    assert.equal(row?.version, "4.18.1");
    assert(row.bytesInBundle > 0, name);
  }
});
