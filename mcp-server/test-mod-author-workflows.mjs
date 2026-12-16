import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const SERVER = dirname(fileURLToPath(import.meta.url));
const repo = resolve(SERVER, "..");
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "mc-skill-author-workflows-")));
const project = join(tmp, "Forge Author Project");
const src = "src/main/java/dev/example/Demo.java";
const recipe = "src/main/resources/data/demo/recipes/test.json";
const data = process.env.MC_SKILL_DATA || join(repo, "data");
const env = {
  ...process.env, MC_SKILL_DATA: data, MC_SKILL_CACHE: join(tmp, "empty-cache"),
  MC_SKILL_AUTO_MODE: "1", MC_SKILL_PROJECT_ROOT: tmp, MC_SKILL_PLAYTEST_ROOT: tmp,
  MC_SKILL_SKIP_DOWNLOAD: "1", MC_SKILL_SKIP_DATA_DOWNLOAD: "1",
};
const put = (root, file, contents) => {
  const full = join(root, file);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, typeof contents === "string" ? contents : JSON.stringify(contents));
};
const sha = s => createHash("sha256").update(s).digest("hex");
const source = [
  "package dev.example;",
  "import net.minecraftforge.fml.common.Mod;",
  "import net.minecraftforge.client.ChunkRenderTypeSet;",
  '@Mod(Demo.MOD_ID) public class Demo {',
  '  public static final String MOD_ID = "demo";',
  "  void render() {",
  "    ChunkRenderTypeSet.none();",
  "    net.minecraftforge.client.model.QuadTransformers.applyingLightmap(3);",
  "    net.minecraftforge.client.model.QuadTransformers.applyingLightmap(3, 7);",
  "  }",
  "}",
].join("\n");
const goodRecipe = {
  type: "minecraft:crafting_shaped", pattern: ["#"], key: { "#": { item: "minecraft:stone" } },
  result: { item: "minecraft:stone" },
};
function cli(tool, args, rc, override = {}) {
  const flags = Object.entries(args).map(([key, value]) => "--" + key + "=" + String(value));
  const run = spawnSync(process.execPath, [join(SERVER, "dist", "cli.js"), tool, ...flags], {
    cwd: SERVER, env: { ...env, ...override }, encoding: "utf8", timeout: 30_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024,
  });
  assert.equal(run.error, undefined);
  assert.equal(run.status, rc, tool + ": " + run.stdout?.slice(0, 3500) + "\n" + run.stderr);
  const envelope = JSON.parse(run.stdout);
  assert.equal(envelope.success, rc === 0);
  return envelope.result;
}

const client = new Client({ name: "mod-author-workflows-fixture", version: "1" }, { capabilities: {} });
const transport = new StdioClientTransport({ command: process.execPath, args: [join(SERVER, "dist", "index.js")], cwd: SERVER, env, stderr: "pipe" });
let connected = false;
async function mcp(name, args) {
  const out = await client.callTool({ name, arguments: args });
  const text = out.content.find(part => part.type === "text");
  assert.ok(text, name);
  return JSON.parse(text.text);
}
try {
  put(project, "gradle.properties", "minecraft_version=1.20.1\nforge_version=47.4.0\nmod_id=demo\n");
  put(project, "build.gradle", "plugins { id 'net.minecraftforge.gradle' version '[6.0,6.2)' }\ndependencies { minecraft 'net.minecraftforge:forge:1.20.1-47.4.0' }\n");
  put(project, "src/main/resources/META-INF/mods.toml", 'modLoader="javafml"\nloaderVersion="[47,)"\nlicense="MIT"\n[[mods]]\nmodId="demo"\nversion="1.0.0"\ndisplayName="Demo"\n');
  put(project, src, source);
  put(project, recipe, goodRecipe);
  await client.connect(transport);
  connected = true;

  const build = { projectPath: project, workflow: "build" };
  const missing = await mcp("validate_project", { workflow: "build" });
  assert.equal(missing.status, "missing_prerequisite");
  assert.equal(cli("validate_project", { ...build, version: "1.20.4" }, 1).status, "failed");
  const notRun = cli("validate_project", build, 1);
  assert.equal(notRun.status, "unverified", JSON.stringify(notRun));
  assert.match(notRun.project.inputSha256, /^[a-f0-9]{64}$/);
  assert.equal(notRun.checks.find(x => x.id === "recipes").status, "passed");
  put(project, recipe, { type: "minecraft:crafting_shaped" });
  const broken = await mcp("validate_project", build);
  assert.equal(broken.status, "failed", JSON.stringify(broken));
  assert.equal(broken.checks.find(x => x.id === "recipes").details.failures[0].path, recipe);
  put(project, recipe, goodRecipe);

  const logPath = ".mc-skill/verify/build.log", receiptPath = ".mc-skill/verify/build.json";
  const log = "> Task :compileJava\nBUILD SUCCESSFUL in 1s\n";
  put(project, logPath, log);
  assert.equal(cli("validate_project", { ...build, buildLogPath: logPath }, 1).status, "unverified");
  const proof = {
    schema: "mc-skill/project-proof@1", workflow: "build", platform: "forge", version: "1.20.1",
    projectInputSha256: notRun.project.inputSha256, logSha256: sha(log), exitCode: 0,
  };
  put(project, receiptPath, proof);
  const verified = await mcp("validate_project", { ...build, buildLogPath: logPath, receiptPath });
  assert.equal(verified.status, "passed", JSON.stringify(verified));
  assert.equal(cli("validate_project", { ...build, buildLogPath: logPath, receiptPath }, 0).passed, true);
  put(project, logPath, "src/Main.java:3: error: cannot find symbol\nBUILD FAILED in 1s\n");
  assert.equal(cli("validate_project", { ...build, buildLogPath: logPath, receiptPath }, 1).status, "failed");
  put(project, logPath, log);
  put(project, src, source + "\n// change invalidates the previous input proof\n");
  assert.equal((await mcp("validate_project", { ...build, buildLogPath: logPath, receiptPath })).status, "unverified");
  put(project, src, source);

  const evidenceDir = ".mc-skill/playtest", roundId = "b24647d1-adb3-4bfb-a4f8-950d770b6f73";
  put(project, evidenceDir + "/exit-code.txt", "0\n");
  put(project, evidenceDir + "/round-status.json", { phase: "complete", roundId, exitCode: 0 });
  put(project, evidenceDir + "/state.json", { roundId, plan: { steps: 1, done: 1 } });
  put(project, evidenceDir + "/qa.log", "[QA] RESULT " + roundId + "\n[QA] DONE\n");
  put(project, evidenceDir + "/rounds.jsonl", JSON.stringify({ round: 1, roundId, ok: true, steps: 1, done: 1 }));
  const play = { projectPath: project, workflow: "playtest", evidenceDir };
  assert.equal((await mcp("validate_project", play)).status, "unverified");
  const playProof = ".mc-skill/verify/playtest.json";
  put(project, playProof, { ...proof, workflow: "playtest", roundId });
  assert.equal(cli("validate_project", { ...play, receiptPath: playProof }, 0).status, "passed");
  put(project, evidenceDir + "/round-status.json", { phase: "running", roundId: "3134c36b-6603-4557-b7c4-359b25724c2f" });
  assert.equal((await mcp("validate_project", { ...play, receiptPath: playProof })).status, "unverified");

  const migration = { projectPath: project, targetPlatform: "forge", targetVersion: "1.20.4", includeApiMigration: true };
  const retained = await mcp("analyze_porting_path", migration);
  assert.equal(retained.apiMigration?.callSites.find(x => x.method === "none")?.status, "retained", JSON.stringify(retained).slice(0, 5000));
  const overloads = retained.apiMigration.callSites.filter(x => x.method === "applyingLightmap");
  assert.equal(overloads.length, 2);
  assert.match(overloads[0].targetEvidence.signature, /\(int\)$/);
  assert.match(overloads[1].targetEvidence.signature, /\(int, int\)$/);

  const neo = join(tmp, "NeoForge Author Project");
  put(neo, "gradle.properties", "minecraft_version=1.20.4\nneo_version=20.4.237\n");
  put(neo, "build.gradle", "plugins { id 'net.neoforged.moddev' version '2.0.91' }\ndependencies { implementation 'net.neoforged:neoforge:20.4.237' }\n");
  put(neo, "src/main/resources/META-INF/neoforge.mods.toml", 'modLoader="javafml"\nloaderVersion="[2,)"\nlicense="MIT"\n[[mods]]\nmodId="demo"\nversion="1.0.0"\ndisplayName="Demo"\n');
  put(neo, src, "class Demo { void f(){ net.neoforged.neoforge.client.CreativeModeTabSearchRegistry.getTagSearchKeys(); } }");
  const neoArgs = { projectPath: neo, targetPlatform: "neoforge", targetVersion: "1.21.1", includeApiMigration: true };
  const neoReport = cli("analyze_porting_path", neoArgs, 0);
  const changed = neoReport.apiMigration.callSites.find(x => x.method === "getTagSearchKeys");
  assert.equal(changed?.status, "changed", JSON.stringify(neoReport.apiMigration));
  assert.notEqual(changed.sourceEvidence.signature, changed.targetEvidence.signature);
  const portCheck = await mcp("validate_project", { projectPath: neo, workflow: "port", targetPlatform: "neoforge", targetVersion: "1.21.1" });
  assert.equal(portCheck.checks.find(x => x.id === "port").status, "failed", JSON.stringify(portCheck));

  const fabric = join(tmp, "Fabric Author Project");
  put(fabric, "gradle.properties", "minecraft_version=1.21.1\nloader_version=0.16.10\n");
  put(fabric, "build.gradle", "plugins { id 'fabric-loom' version '1.8-SNAPSHOT' }\ndependencies { modImplementation 'net.fabricmc:fabric-loader:0.16.10' }\n");
  put(fabric, "src/main/resources/fabric.mod.json", { schemaVersion: 1, id: "demo", version: "1.0.0", depends: { minecraft: "1.21.1" } });
  put(fabric, src, "import net.fabricmc.fabric.api.biome.v1.BiomeSelectors;\nclass Demo { void f(){ BiomeSelectors.all(); } }");
  const fabricReport = await mcp("analyze_porting_path", {
    projectPath: fabric, targetPlatform: "fabric", targetVersion: "1.21.4", includeApiMigration: true,
  });
  const predicate = fabricReport.apiMigration.callSites.find(x => x.method === "all");
  assert.equal(predicate?.status, "retained", JSON.stringify(fabricReport.apiMigration));
  assert.match(predicate.sourceEvidence.path, /fabric-api\.json$/);

  const migratedCli = cli("analyze_porting_path", { ...migration, targetMapping: "yarn" }, 0);
  assert.equal(migratedCli.apiMigration.callSites.find(x => x.method === "none").status, "unknown");
  assert.equal(cli("validate_project", { projectPath: project, workflow: "port", targetPlatform: "forge" }, 1).status, "missing_prerequisite");
  const bedrock = await mcp("analyze_porting_path", { ...migration, targetPlatform: "bedrock" });
  assert.equal(bedrock.apiMigration?.status, "unsupported", JSON.stringify(bedrock));

  const oldDiag = await mcp("diagnose_data_paths", {});
  assert.equal(oldDiag.planningOnly, undefined);
  const officePlan = await mcp("diagnose_data_paths", { projectPath: project, downloadPlan: true, intent: "docs" });
  assert.equal(officePlan.selection?.platform, "forge", JSON.stringify(officePlan).slice(0, 1600));
  assert.equal(officePlan.selection.version, "1.20.1");
  assert.equal(officePlan.planningOnly, true);
  assert.equal(officePlan.downloaded, false);
  assert.ok(officePlan.coverage.knownLocalBytes > 0);
  const devPlan = await mcp("diagnose_data_paths", { projectPath: project, downloadPlan: true, intent: "develop" });
  assert.ok(devPlan.artifacts.every(x => !x.path.includes("/mappings/")), "develop does not force an optional mapping artifact");
  const bedrockPlan = cli("diagnose_data_paths", { platform: "bedrock", version: "stable", intent: "api" }, 0);
  assert.equal(bedrockPlan.selection.version, "stable");
  assert.equal(bedrockPlan.coverage.totalRemoteBytes, null);
  assert.ok(bedrockPlan.artifacts.some(x => x.path.endsWith("scriptapi-typed.json")));
  const emptyData = join(tmp, "missing-corpus");
  mkdirSync(emptyData);
  const incomplete = cli("diagnose_data_paths", { platform: "forge", version: "1.20.1", intent: "docs" }, 1, { MC_SKILL_DATA: emptyData });
  assert.equal(incomplete.complete, false);
  assert.equal(incomplete.capabilities[0].state, "missing");
  assert.equal(cli("diagnose_data_paths", { platform: "bedrock", version: "stable", intent: "mappings" }, 1).capabilities[0].state, "not_applicable");

  console.log("test-mod-author-workflows: ok (registered MCP stdio + real CLI; build / port / playtest / migration / data plan)");
} finally {
  if (connected) await client.close();
  rmSync(tmp, { recursive: true, force: true });
}
