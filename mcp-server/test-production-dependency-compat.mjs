import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { parse } from "java-parser";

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

test("java-parser's real CST still handles modern Java after the scoped Lodash update", () => {
  const cst = parse("package sample; public record ModKey(int value) { public int getValue() { return value; } }");
  assert.equal(cst.name, "compilationUnit");
  assert.ok(cst.children.ordinaryCompilationUnit?.length);
});
