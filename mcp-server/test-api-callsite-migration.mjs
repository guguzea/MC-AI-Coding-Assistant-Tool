import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectApiMigration } from "./dist/porting/api-callsite-migration.js";

function project(t, source) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mc-api-callsites-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "Test.java"), source);
  return root;
}

test("Forge: exact static call is retained; an unknown literal/overload is not assumed", async t => {
  const root = project(t, [
    "import net.minecraftforge.client.ChunkRenderTypeSet;",
    "class Test { void render() {",
    "  ChunkRenderTypeSet.none();",
    "  ChunkRenderTypeSet.of(value);",
    '  String text = "ChunkRenderTypeSet.none()"; // ChunkRenderTypeSet.none()',
    "  /* ChunkRenderTypeSet.none(); */",
    "} }",
  ].join("\n"));
  const input = { projectPath: root, sourcePlatform: "forge", sourceVersion: "1.20.1", targetPlatform: "forge", targetVersion: "1.20.4", sourceMapping: "mcp", targetMapping: "mcp" };
  const report = await inspectApiMigration(input);
  assert.equal(report.status, "partial");
  assert.deepEqual(report.callSites.map(x => [x.file, x.line, x.method, x.status]), [
    ["src/Test.java", 3, "none", "retained"], ["src/Test.java", 4, "of", "unknown"],
  ]);
  assert.equal(report.callSites[0].targetEvidence.version, "1.20.4");
  assert.equal((await inspectApiMigration({ ...input, targetMapping: "yarn" })).counts.unknown, 2);
  assert.equal((await inspectApiMigration({ ...input, targetPlatform: "bedrock" })).status, "unsupported");
  assert.equal((await inspectApiMigration({ ...input, targetVersion: "../1.20.4" })).status, "invalid");
});

test("NeoForge: compare the exact locally sourced declaration, including a return-type change", async t => {
  const root = project(t, [
    "class Test { void render() {",
    "  net.neoforged.neoforge.client.CreativeModeTabSearchRegistry.getTagSearchKeys();",
    "} }",
  ].join("\n"));
  const report = await inspectApiMigration({ projectPath: root,
    sourcePlatform: "neoforge", sourceVersion: "1.20.4", targetPlatform: "neoforge", targetVersion: "1.21.1" });
  assert.equal(report.callSites[0].status, "changed", JSON.stringify(report));
  assert.notEqual(report.callSites[0].sourceEvidence.signature, report.callSites[0].targetEvidence.signature);
});

test("Fabric: bundled API (not Fabric Loader) evidence on a retained static call", async t => {
  const root = project(t, [
    "import net.fabricmc.fabric.api.biome.v1.BiomeSelectors;",
    "class Test { void check() { BiomeSelectors.all(); } }",
  ].join("\n"));
  const report = await inspectApiMigration({ projectPath: root, sourcePlatform: "fabric", sourceVersion: "1.21.1",
    targetPlatform: "fabric", targetVersion: "1.21.4" });
  assert.equal(report.callSites[0].status, "retained", JSON.stringify(report));
  assert.match(report.callSites[0].sourceEvidence.path, /fabric-api\.json$/);
});

test("Same-name overloads use literal parameter types and retain their distinct signatures", async t => {
  const root = project(t, [
    "import net.minecraftforge.client.model.QuadTransformers;",
    "class Test { void render() {",
    "   QuadTransformers.applyingLightmap(3);",
    "   QuadTransformers.applyingLightmap(3, 7);",
    "} }",
  ].join("\n"));
  const report = await inspectApiMigration({ projectPath: root, sourcePlatform: "forge", sourceVersion: "1.20.1",
    targetPlatform: "forge", targetVersion: "1.20.4" });
  assert.deepEqual(report.callSites.map(c => c.status), ["retained", "retained"]);
  assert.match(report.callSites[0].targetEvidence.signature, /\(int\)$/);
  assert.match(report.callSites[1].targetEvidence.signature, /\(int, int\)$/);
});
