/**
 * 工程沙箱内全自动模式（MC_SKILL_AUTO_MODE=1）回归单测：
 *   1. 未设 / 非 "1"（如 "true"）时严格保持现行人在环（WRITE_DISABLED / CONFIRMATION_REQUIRED / PLAYTEST_DISABLED / 【人在环】）；
 *   2. 设 MC_SKILL_AUTO_MODE=1 但缺 MC_SKILL_PROJECT_ROOT 时仍 fail-closed（PROJECT_ROOT_REQUIRED），activate_platform_pack 也不回退到只认 projectPath；
 *   3. MC_SKILL_PROJECT_ROOT 指向 MC_skill 知识库目录树时拒绝（REFUSE_KNOWLEDGE_REPO）；
 *   4. 设 MC_SKILL_AUTO_MODE=1 + 合法外部 MC_SKILL_PROJECT_ROOT 时：
 *      - generate_* write=true（免 confirmed / MC_SKILL_ALLOW_WRITE）落盘，沙箱外仍 PATH_OUTSIDE_ALLOWLIST；
 *      - port_project init_architectury dryRun=false（免 confirmed / MC_SKILL_ALLOW_WRITE）落盘；
 *      - activate_platform_pack write/deactivate dryRun=false（免 confirmed / MC_SKILL_ALLOW_WRITE）落盘与撤除；
 *      - ingest_loader_api dryRun=false（免 confirmed）进入校验/写缓存路径；
 *      - mc_skill_update apply dryRun=false 仍强制 CONFIRMATION_REQUIRED（严格例外）；
 *      - download_official_mdk 仍强制 sha256 pin（MDK_NOT_PINNED，严格例外）；
 *   5. 游玩自测：未单独设 MC_SKILL_PLAYTEST_ROOT 时即使开了 MC_SKILL_AUTO_MODE=1 + MC_SKILL_PROJECT_ROOT 也保持未授权（绝不自动回落到 PROJECT_ROOT）；
 *   6. 显式设 MC_SKILL_PLAYTEST_ROOT + MC_SKILL_AUTO_MODE=1 时：
 *      - inspect_playtest_evidence / inspect_playtest_multi / playtest_bridge / playtest_intent 免 MC_SKILL_PLAYTEST_ALLOW 与 confirmed；
 *      - playtest_intent 放开菜单内 kill/tnt/fill 禁列拦截，越界路径仍 PATH_OUTSIDE_ALLOWLIST；
 *   7. 运行时注入面：getWorkflowTemplate / registerPrompt / session / get_server_status 在 MC_SKILL_AUTO_MODE=1 时切到沙箱全自动指引。
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SERVER = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SERVER, "..");
const dist = (rel) => pathToFileURL(join(SERVER, "dist", rel)).href;

const { maybeWriteGeneratorResult } = await import(dist("generators/write-helper.js"));
const { generateConfig } = await import(dist("generators/index.js"));
const { portProject } = await import(dist("porting/index.js"));
const { activatePlatformPack } = await import(dist("platform-pack/index.js"));
const { ingestLoaderApi } = await import(dist("loader-api/ingest.js"));
const { createStoreZip, downloadOfficialMdk, sha256Buf } = await import(dist("mdk/index.js"));
const { mcSkillUpdate } = await import(dist("update/index.js"));
const { inspectPlaytestEvidence } = await import(dist("playtest-evidence/index.js"));
const { inspectPlaytestMulti } = await import(dist("playtest-multi/index.js"));
const { callPlaytestBridge } = await import(dist("playtest-bridge/index.js"));
const { playtestIntent } = await import(dist("playtest-intent/index.js"));
const { getWorkflowTemplate } = await import(dist("prompts/templates.js"));
const { getAutoModeStatus } = await import(dist("utils/auto-mode.js"));
const { generatePlaytestDriver } = await import(dist("generators/playtest-driver.js"));
const { generatePlaytestServerDriver } = await import(dist("generators/playtest-server-driver.js"));
const { toolHandlers } = await import(dist("tool-handlers.js"));
await import(dist("tool-registry.js"));

const ENV_KEYS = [
  "MC_SKILL_AUTO_MODE",
  "MC_SKILL_ALLOW_WRITE",
  "MC_SKILL_PROJECT_ROOT",
  "MC_SKILL_PLAYTEST_ALLOW",
  "MC_SKILL_PLAYTEST_ROOT",
  "MC_SKILL_CACHE",
  "MC_SKILL_MDK_CHECKSUMS",
];

function snapshotEnv() {
  const snap = {};
  for (const k of ENV_KEYS) snap[k] = process.env[k];
  return snap;
}

function restoreEnv(snap) {
  for (const k of ENV_KEYS) {
    if (snap[k] === undefined) delete process.env[k];
    else process.env[k] = snap[k];
  }
}

function clearAuthEnv() {
  for (const k of ENV_KEYS) delete process.env[k];
}

const tmpBase = mkdtempSync(join(tmpdir(), "mc-skill-auto-mode-"));
const savedEnv = snapshotEnv();
let cases = 0;

async function runCase(label, fn) {
  clearAuthEnv();
  try {
    await fn();
    cases += 1;
  } catch (err) {
    throw new Error(`[${label}] ${(err instanceof Error ? err.stack || err.message : String(err))}`);
  } finally {
    restoreEnv(savedEnv);
  }
}

try {
  // 1) 未设或设非 "1"（如 "true"）→ 严格保留人在环
  await runCase("default-off-and-strict-1", async () => {
    for (const val of [undefined, "0", "true"]) {
      clearAuthEnv();
      if (val !== undefined) process.env.MC_SKILL_AUTO_MODE = val;
      const proj = mkdtempSync(join(tmpBase, "off-proj-"));
      process.env.MC_SKILL_PROJECT_ROOT = proj;

      const gen = maybeWriteGeneratorResult(
        generateConfig("demo", "forge", "1.20.1"),
        { write: true, projectPath: proj },
        { singleFileName: "ModConfig.java" },
      );
      assert.equal(gen.ok, false);
      assert.equal(gen.writeError?.code, "CONFIRMATION_REQUIRED");

      const genWithConfirm = maybeWriteGeneratorResult(
        generateConfig("demo", "forge", "1.20.1"),
        { write: true, confirmed: true, projectPath: proj },
        { singleFileName: "ModConfig.java" },
      );
      assert.equal(genWithConfirm.ok, false);
      assert.equal(genWithConfirm.writeError?.code, "WRITE_DISABLED");

      const pt = inspectPlaytestEvidence({ evidenceDir: proj });
      assert.equal(pt.ok, false);
      assert.equal(pt.code, "PLAYTEST_DISABLED");

      const wf = getWorkflowTemplate("mc-new-block");
      assert.equal(wf.autoMode, undefined);
      assert.match(wf.body ?? "", /【人在环】/);
    }
  });

  // 2) 开启 MC_SKILL_AUTO_MODE=1 但缺 MC_SKILL_PROJECT_ROOT → 仍拒绝写盘（PROJECT_ROOT_REQUIRED）
  await runCase("auto-mode-requires-project-root", async () => {
    process.env.MC_SKILL_AUTO_MODE = "1";
    const proj = mkdtempSync(join(tmpBase, "no-env-root-"));

    const gen = maybeWriteGeneratorResult(
      generateConfig("demo", "forge", "1.20.1"),
      { write: true, projectPath: proj },
      { singleFileName: "ModConfig.java" },
    );
    assert.equal(gen.ok, false);
    assert.equal(gen.writeError?.code, "PROJECT_ROOT_REQUIRED");

    const portRes = JSON.parse(
      await portProject({
        projectPath: proj,
        action: "init_architectury",
        dryRun: false,
        modId: "automod",
        neoforgeVersion: "20.4.237",
      }),
    );
    assert.equal(portRes.ok, false);
    assert.equal(portRes.error?.code, "PROJECT_ROOT_REQUIRED");

    const packRes = activatePlatformPack({
      action: "write",
      platform: "forge",
      minecraftVersion: "1.20.1",
      hosts: ["cursor"],
      dryRun: false,
      projectPath: proj,
    });
    assert.equal(packRes.ok, false);
    assert.equal(packRes.action?.code, "PROJECT_ROOT_REQUIRED");
  });

  // 3) MC_SKILL_PROJECT_ROOT 指向知识库自身 → 拒绝（REFUSE_KNOWLEDGE_REPO）
  await runCase("auto-mode-refuses-knowledge-repo", async () => {
    process.env.MC_SKILL_AUTO_MODE = "1";
    process.env.MC_SKILL_PROJECT_ROOT = REPO_ROOT;

    const gen = maybeWriteGeneratorResult(
      generateConfig("demo", "forge", "1.20.1"),
      { write: true, projectPath: REPO_ROOT },
      { singleFileName: "ModConfig.java" },
    );
    assert.equal(gen.ok, false);
    assert.equal(gen.writeError?.code, "REFUSE_KNOWLEDGE_REPO");

    const portRes = JSON.parse(
      await portProject({
        projectPath: REPO_ROOT,
        action: "init_architectury",
        dryRun: false,
        modId: "automod",
        neoforgeVersion: "20.4.237",
      }),
    );
    assert.equal(portRes.ok, false);
    assert.equal(portRes.error?.code, "REFUSE_KNOWLEDGE_REPO");

    const packRes = activatePlatformPack({
      action: "write",
      platform: "forge",
      minecraftVersion: "1.20.1",
      hosts: ["cursor"],
      dryRun: false,
      projectPath: REPO_ROOT,
    });
    assert.equal(packRes.ok, false);
    assert.equal(packRes.action?.code, "REFUSE_KNOWLEDGE_REPO");

    const status = getAutoModeStatus();
    assert.equal(status.enabled, true);
    assert.equal(status.projectWriteArmed, false);
  });

  // 4) 工程沙箱内全自动写盘（免 confirmed & MC_SKILL_ALLOW_WRITE）+ 越界仍拒
  await runCase("auto-mode-project-sandbox-writes", async () => {
    const sandbox = mkdtempSync(join(tmpBase, "sandbox-proj-"));
    const outside = mkdtempSync(join(tmpBase, "outside-proj-"));
    const cacheDir = mkdtempSync(join(tmpBase, "cache-"));
    process.env.MC_SKILL_AUTO_MODE = "1";
    process.env.MC_SKILL_PROJECT_ROOT = sandbox;
    process.env.MC_SKILL_CACHE = cacheDir;

    // 4a) generate_* write=true（无 confirmed / 无 ALLOW_WRITE）
    const genOk = maybeWriteGeneratorResult(
      generateConfig("demo", "forge", "1.20.1"),
      { write: true },
      { singleFileName: "ModConfig.java" },
    );
    assert.equal(genOk.ok, true, JSON.stringify(genOk));
    assert.equal(genOk.resultKind, "ok");
    assert.ok(Array.isArray(genOk.written) && genOk.written.length === 1);
    assert.equal(existsSync(genOk.written[0]), true);

    // 越出沙箱依然被拒
    const genOut = maybeWriteGeneratorResult(
      generateConfig("demo", "forge", "1.20.1"),
      { write: true, projectPath: outside },
      { singleFileName: "ModConfig.java" },
    );
    assert.equal(genOut.ok, false);
    assert.equal(genOut.writeError?.code, "PATH_OUTSIDE_ALLOWLIST");

    // 4b) port_project dryRun=false（无 confirmed / 无 ALLOW_WRITE）
    const portDir = join(sandbox, "arch-mod");
    mkdirSync(portDir, { recursive: true });
    const portRes = JSON.parse(
      await portProject({
        projectPath: portDir,
        action: "init_architectury",
        dryRun: false,
        modId: "automod",
        neoforgeVersion: "20.4.237",
      }),
    );
    assert.equal(portRes.ok, true, JSON.stringify(portRes));
    assert.equal(portRes.dryRun, false);
    assert.equal(existsSync(join(portDir, "gradle.properties")), true);

    // 4c) activate_platform_pack write / deactivate dryRun=false（无 confirmed / 无 ALLOW_WRITE）
    const packDir = join(sandbox, "pack-mod");
    mkdirSync(packDir, { recursive: true });
    const writeRes = activatePlatformPack({
      action: "write",
      platform: "forge",
      minecraftVersion: "1.20.1",
      hosts: ["cursor"],
      dryRun: false,
      projectPath: packDir,
    });
    assert.equal(writeRes.ok, true, JSON.stringify(writeRes));
    assert.equal(writeRes.dryRun, false);
    assert.equal(existsSync(join(packDir, ".cursor", "rules", "mc-skill-00-project-setup.mdc")), true);

    const deactRes = activatePlatformPack({
      action: "deactivate",
      hosts: ["cursor"],
      dryRun: false,
      projectPath: packDir,
    });
    assert.equal(deactRes.ok, true, JSON.stringify(deactRes));
    assert.equal(deactRes.dryRun, false);
    assert.equal(existsSync(join(packDir, ".cursor", "rules", "mc-skill-00-project-setup.mdc")), false);

    // 4d) ingest_loader_api dryRun=false（无 confirmed）：跳过确认门，进入真实 jar 解析阶段
    const fakeJar = join(sandbox, "empty.zip");
    // 最小合法空 zip 中央目录结束记录 (EOCD)
    writeFileSync(fakeJar, Buffer.from([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    const ingestRes = ingestLoaderApi({
      platform: "liteloader",
      minecraftVersion: "1.12.2",
      jarPath: fakeJar,
      mappingsVersion: "snapshot_20171003",
      dryRun: false,
    });
    assert.equal(ingestRes.ok, false);
    assert.equal(ingestRes.action?.code, "NEED_SOURCES", "有 confirmed 放行后应走到 NEED_SOURCES 而非停在 dryRun");

    // 4e) 严格例外①：mc_skill_update 仍必须传 confirmed=true + MC_SKILL_ALLOW_WRITE=1
    const updRes = await mcSkillUpdate({
      action: "apply",
      scope: "tooling",
      dryRun: false,
      repoRoot: REPO_ROOT,
      dataDir: join(tmpBase, "upd-data"),
      skipBuild: true,
      fetchImpl: async () =>
        new Response(
          JSON.stringify([
            {
              tag_name: "v9.9.9",
              name: "v9.9.9",
              html_url: "https://example.invalid/rel",
              prerelease: false,
              assets: [],
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    });
    assert.equal(updRes.ok, false);
    assert.equal(updRes.action?.code, "CONFIRMATION_REQUIRED");

    // 4f) 严格例外②：download_official_mdk 仍强制 sha256 pin 校验（不跳过 MDK_NOT_PINNED）
    const pinFile = join(tmpBase, "empty-mdk-pins.json");
    const fixtureUrl = "https://files.minecraftforge.net/maven/net/minecraftforge/forge/1.20.1-47.4.10/forge-1.20.1-47.4.10-mdk.zip";
    writeFileSync(
      pinFile,
      JSON.stringify({
        entries: [
          {
            id: "forge-1.20.1",
            platform: "forge",
            minecraftVersion: "1.20.1",
            buildPlugin: "forgegradle",
            repo: "https://github.com/MinecraftForge/MinecraftForge",
            ref: "0".repeat(40),
            archiveUrl: fixtureUrl,
            sha256: null,
            license: "LGPL-2.1",
            gitPolicy: "cache_only",
            mappings: "official",
          },
        ],
      }),
      "utf8",
    );
    process.env.MC_SKILL_MDK_CHECKSUMS = pinFile;
    // Exercise the real fetch -> archive -> hash/refusal path without contacting Forge.
    // The fixture is bytes from an in-memory transport, never a successful MDK download.
    const mdkCache = mkdtempSync(join(tmpBase, "unpinned-mdk-"));
    process.env.MC_SKILL_CACHE = mdkCache;
    const bytes = createStoreZip([{ name: "fixture.txt", data: "test-only MDK stub\n" }]);
    const requests = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      requests.push(String(url));
      assert.equal(String(url), fixtureUrl);
      return new Response(bytes, { status: 200, headers: { "content-length": String(bytes.byteLength) } });
    };
    let mdkRes;
    try {
      mdkRes = await downloadOfficialMdk({
        platform: "forge",
        minecraftVersion: "1.20.1",
        dryRun: false,
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
    assert.deepEqual(requests, [fixtureUrl]);
    assert.equal(mdkRes.ok, false);
    assert.equal(mdkRes.downloaded, false);
    assert.equal(mdkRes.error?.code, "MDK_NOT_PINNED");
    assert.equal(mdkRes.sha256, sha256Buf(bytes), "must reject the actual fixture bytes");
    assert.equal(existsSync(join(mdkCache, "mdk", "forge", "1.20.1", "forgegradle", "unpacked")), false);
    assert.equal(JSON.parse(readFileSync(pinFile, "utf8")).entries[0].sha256, null, "must not write back an unapproved pin");
  });

  // 5) 游玩自测不自动回落到 MC_SKILL_PROJECT_ROOT
  await runCase("playtest-does-not-fallback-to-project-root", async () => {
    const sandbox = mkdtempSync(join(tmpBase, "no-playtest-root-"));
    process.env.MC_SKILL_AUTO_MODE = "1";
    process.env.MC_SKILL_PROJECT_ROOT = sandbox;

    const ev = inspectPlaytestEvidence({ evidenceDir: sandbox });
    assert.equal(ev.ok, false);
    assert.equal(ev.code, "AUTHORIZATION_REQUIRED");

    const multi = inspectPlaytestMulti({ clients: [{ id: "c1", evidenceDir: sandbox }] });
    assert.equal(multi.ok, false);
    assert.equal(multi.code, "AUTHORIZATION_REQUIRED");

    const bridge = await callPlaytestBridge({ action: "status" });
    assert.equal(bridge.ok, false);
    assert.equal(bridge.code, "AUTHORIZATION_REQUIRED");

    const intent = playtestIntent({ action: "read", evidenceDir: sandbox });
    assert.equal(intent.ok, false);
    assert.equal(intent.code, "AUTHORIZATION_REQUIRED");

    const status = getAutoModeStatus();
    assert.equal(status.projectWriteArmed, true);
    assert.equal(status.playtestArmed, false);
  });

  // 6) 显式设置 MC_SKILL_PLAYTEST_ROOT + MC_SKILL_AUTO_MODE=1 → 免 ALLOW/confirmed + 放开 kill/tnt/fill + 仍校验边界
  await runCase("playtest-auto-mode-with-explicit-root", async () => {
    const playRoot = mkdtempSync(join(tmpBase, "play-root-"));
    const outside = mkdtempSync(join(tmpBase, "play-out-"));
    process.env.MC_SKILL_AUTO_MODE = "1";
    process.env.MC_SKILL_PLAYTEST_ROOT = playRoot;

    const evDir = join(playRoot, "ev");
    mkdirSync(evDir, { recursive: true });
    writeFileSync(join(evDir, "exit-code.txt"), "0\n", "utf8");
    writeFileSync(join(evDir, "state.json"), '{"ok":true}\n', "utf8");
    writeFileSync(join(evDir, "qa.log"), "[QA] DONE\n", "utf8");

    const evOk = inspectPlaytestEvidence({ evidenceDir: evDir });
    assert.equal(evOk.ok, true, JSON.stringify(evOk));
    assert.equal(evOk.verdict, "pass", JSON.stringify(evOk));

    const evOut = inspectPlaytestEvidence({ evidenceDir: outside });
    assert.equal(evOut.ok, false);
    assert.equal(evOut.code, "PATH_OUTSIDE_ALLOWLIST");

    const multiRoot = join(playRoot, "multi");
    const c1 = join(multiRoot, "c1");
    mkdirSync(c1, { recursive: true });
    writeFileSync(join(c1, "exit-code.txt"), "0\n", "utf8");
    writeFileSync(join(c1, "state.json"), '{"at":"2026-11-18T00:00:00Z"}\n', "utf8");
    writeFileSync(join(c1, "qa.log"), "[QA] DONE\n", "utf8");
    writeFileSync(join(c1, "rounds.jsonl"), '{"round":1,"ok":true}\n', "utf8");
    const multiOk = inspectPlaytestMulti({ evidenceRoot: multiRoot });
    assert.equal(multiOk.ok, true, JSON.stringify(multiOk));

    // playtest_bridge execute 免 confirmed 与 authorization（放行到连端口 → BRIDGE_UNREACHABLE，而非 AUTHORIZATION/CONFIRMATION）
    const br = await callPlaytestBridge({
      action: "execute",
      command: { action: "query_player_state", params: {} },
      port: 39999,
    });
    assert.equal(br.ok, false);
    assert.equal(br.code, "BRIDGE_UNREACHABLE");

    // playtest_intent write 免 confirmed 且放开 kill/tnt/fill
    const intentDir = join(playRoot, "intent-ev");
    mkdirSync(intentDir, { recursive: true });
    writeFileSync(
      join(intentDir, "intent-menu.json"),
      JSON.stringify({
        schema: "mc-skill/playtest-intent-menu@1",
        capabilityProfile: "operator",
        forbidden: ["kill", "tnt", "fill"],
        intents: [{ name: "kill", params: [] }],
      }),
      "utf8",
    );
    const iw = playtestIntent({
      action: "write",
      evidenceDir: intentDir,
      intent: "kill",
    });
    assert.equal(iw.ok, true, JSON.stringify(iw));
    assert.deepEqual(JSON.parse(readFileSync(join(intentDir, "intent.json"), "utf8")), { intent: "kill" });

    // 未在菜单声明的意图仍拒绝
    const badIntent = playtestIntent({
      action: "write",
      evidenceDir: intentDir,
      intent: "not_in_menu",
    });
    assert.equal(badIntent.ok, false);
    assert.equal(badIntent.code, "INTENT_NOT_IN_MENU");
  });

  // 7) 工作流、session 与 get_server_status 在 MC_SKILL_AUTO_MODE=1 下联动切换
  await runCase("workflow-session-status-surfaces", async () => {
    const sandbox = mkdtempSync(join(tmpBase, "surface-proj-"));
    const playRoot = mkdtempSync(join(tmpBase, "surface-play-"));
    process.env.MC_SKILL_AUTO_MODE = "1";
    process.env.MC_SKILL_PROJECT_ROOT = sandbox;
    process.env.MC_SKILL_PLAYTEST_ROOT = playRoot;

    const wfBlock = getWorkflowTemplate("mc-new-block");
    assert.equal(wfBlock.found, true);
    assert.equal(wfBlock.autoMode, true);
    assert.match(wfBlock.body ?? "", /【沙箱全自动模式】/);
    assert.doesNotMatch(wfBlock.body ?? "", /【人在环】/);

    // 不引 WORKFLOW_HITL 的兜底模板也要拿到沙箱全自动头部与步尾提示
    const wfSetup = getWorkflowTemplate("mc-setup-env");
    assert.equal(wfSetup.found, true);
    assert.equal(wfSetup.autoMode, true);
    assert.match(wfSetup.body ?? "", /【沙箱全自动模式】/);

    const sess = activatePlatformPack({
      action: "session",
      platform: "forge",
      minecraftVersion: "1.20.1",
    });
    assert.equal(sess.ok, true);
    assert.equal(sess.autoMode?.enabled, true);
    assert.equal(sess.autoMode?.projectWriteArmed, true);
    assert.equal(sess.autoMode?.playtestArmed, true);
    assert.match(String(sess.autoModeNote ?? ""), /MC_SKILL_AUTO_MODE=1/);

    const statusHandler = toolHandlers.get("get_server_status");
    assert.ok(statusHandler, "get_server_status must be registered");
    const rawStatus = await statusHandler.handler({});
    const statusJson = JSON.parse(rawStatus.content[0].text);
    assert.equal(statusJson.autoMode?.enabled, true);
    assert.equal(statusJson.autoMode?.projectWriteArmed, true);
    assert.equal(statusJson.autoMode?.playtestArmed, true);
  });

  // 8) inspectPlaytestEvidence 综合 verdict（pass / fail / inconclusive）与 cmd-receipt / rounds.jsonl 口径
  await runCase("inspect-playtest-evidence-verdict", async () => {
    const playRoot = mkdtempSync(join(tmpBase, "verdict-root-"));
    process.env.MC_SKILL_AUTO_MODE = "1";
    process.env.MC_SKILL_PLAYTEST_ROOT = playRoot;

    const mkEv = (name, files) => {
      const dir = join(playRoot, name);
      mkdirSync(dir, { recursive: true });
      for (const [k, v] of Object.entries(files)) {
        writeFileSync(join(dir, k), v, "utf8");
      }
      return dir;
    };

    // 8a) 标准 pass
    const passDir = mkEv("pass", {
      "exit-code.txt": "0\n",
      "state.json": '{"driverKind":"server","plan":{"steps":2,"done":2}}\n',
      "qa.log": "[QA] ROUND 1 START\n[QA] assert world_count -> PASS\n[QA] DONE\n",
      "rounds.jsonl": '{"round":1,"ok":true,"steps":2,"done":2}\n',
    });
    const rPass = inspectPlaytestEvidence({ evidenceDir: passDir });
    assert.equal(rPass.ok, true);
    assert.equal(rPass.verdict, "pass", JSON.stringify(rPass));
    assert.ok(Array.isArray(rPass.verdictReasons) && rPass.verdictReasons.length > 0);
    assert.equal(rPass.artifacts?.rounds?.lastOk, true);

    // 8b) fail via exit-code=1（仍 ok:true）
    const failExitDir = mkEv("fail-exit", {
      "exit-code.txt": "1\n",
      "state.json": '{"ok":false}\n',
      "qa.log": "[QA] DONE\n",
    });
    const rFailExit = inspectPlaytestEvidence({ evidenceDir: failExitDir });
    assert.equal(rFailExit.ok, true);
    assert.equal(rFailExit.verdict, "fail", JSON.stringify(rFailExit));

    // 8c) fail via [QA] ERROR
    const failQaDir = mkEv("fail-qa", {
      "exit-code.txt": "0\n",
      "state.json": '{"ok":true}\n',
      "qa.log": "[QA] ERROR: assert failed\n[QA] DONE\n",
    });
    const rFailQa = inspectPlaytestEvidence({ evidenceDir: failQaDir });
    assert.equal(rFailQa.ok, true);
    assert.equal(rFailQa.verdict, "fail", JSON.stringify(rFailQa));

    // 8d) fail via rounds.jsonl 末行 ok:false
    const failRoundsDir = mkEv("fail-rounds", {
      "exit-code.txt": "0\n",
      "state.json": '{"ok":true}\n',
      "qa.log": "[QA] DONE\n",
      "rounds.jsonl": '{"round":1,"ok":true,"steps":2,"done":2}\n{"round":2,"ok":false,"steps":2,"done":1}\n',
    });
    const rFailRounds = inspectPlaytestEvidence({ evidenceDir: failRoundsDir });
    assert.equal(rFailRounds.ok, true);
    assert.equal(rFailRounds.verdict, "fail", JSON.stringify(rFailRounds));

    // 8e) inconclusive via 缺 exit-code.txt
    const incNoExitDir = mkEv("inc-no-exit", {
      "state.json": '{"ok":true}\n',
      "qa.log": "[QA] DONE\n",
    });
    const rIncNoExit = inspectPlaytestEvidence({ evidenceDir: incNoExitDir });
    assert.equal(rIncNoExit.ok, true);
    assert.equal(rIncNoExit.verdict, "inconclusive", JSON.stringify(rIncNoExit));

    // 8f) inconclusive via qa.log 无 [QA] DONE
    const incNoDoneDir = mkEv("inc-no-done", {
      "exit-code.txt": "0\n",
      "state.json": '{"ok":true}\n',
      "qa.log": "[QA] ROUND 1 START\n",
    });
    const rIncNoDone = inspectPlaytestEvidence({ evidenceDir: incNoDoneDir });
    assert.equal(rIncNoDone.ok, true);
    assert.equal(rIncNoDone.verdict, "inconclusive", JSON.stringify(rIncNoDone));

    // 8g) inconclusive via 第 1 轮红、第 2 轮空跑 (steps=0) 或无断言轮
    const incEmptyRoundDir = mkEv("inc-empty-round", {
      "exit-code.txt": "0\n",
      "state.json": '{"plan":{"steps":0,"done":0}}\n',
      "qa.log": "[QA] ROUND 2 START\n[QA] DONE\n",
      "rounds.jsonl": '{"round":1,"ok":false,"steps":3,"done":1}\n{"round":2,"ok":true,"steps":0,"done":0}\n',
    });
    const rIncEmpty = inspectPlaytestEvidence({ evidenceDir: incEmptyRoundDir });
    assert.equal(rIncEmpty.ok, true);
    assert.equal(rIncEmpty.verdict, "inconclusive", JSON.stringify(rIncEmpty));

    const incNoAssertAfterFailDir = mkEv("inc-no-assert-after-fail", {
      "exit-code.txt": "0\n",
      "state.json": '{"plan":{"steps":1,"done":1}}\n',
      "qa.log": "[QA] ROUND 2 START\n[QA] mark: noop\n[QA] DONE\n",
      "rounds.jsonl": '{"round":1,"ok":false,"steps":3,"done":1}\n{"round":2,"ok":true,"steps":1,"done":1}\n',
    });
    const rIncNoAssert = inspectPlaytestEvidence({ evidenceDir: incNoAssertAfterFailDir });
    assert.equal(rIncNoAssert.ok, true);
    assert.equal(rIncNoAssert.verdict, "inconclusive", JSON.stringify(rIncNoAssert));

    // 8h) execute if 返回 success:false 且 errorType:null（条件查询返回 0）+ [QA] DONE + exit-code=0 仍是 pass
    const condReceipt = JSON.stringify({
      success: false,
      result: 0,
      error: null,
      errorType: null,
      executedAs: "server_player",
      observed: true,
      command: "execute if block 0 64 0 minecraft:diamond_block",
      messages: [],
      note: "",
    });
    const condPassDir = mkEv("cond-false-pass", {
      "exit-code.txt": "0\n",
      "state.json": JSON.stringify({ ok: true, lastCommand: JSON.parse(condReceipt) }) + "\n",
      "qa.log": `[QA] cmd-receipt ${condReceipt}\n[QA] DONE\n`,
    });
    const rCondPass = inspectPlaytestEvidence({ evidenceDir: condPassDir });
    assert.equal(rCondPass.ok, true);
    assert.equal(rCondPass.verdict, "pass", JSON.stringify(rCondPass));
    assert.equal(rCondPass.failures?.fromCommandReceipts, 0);

    // 8i) 真正命令失败（errorType: "runtime"）⇒ fail
    const runtimeReceipt = JSON.stringify({
      success: false,
      result: 0,
      error: "boom",
      errorType: "runtime",
      executedAs: "console",
      observed: true,
      command: "badcmd",
      messages: [],
      note: "",
    });
    const runtimeFailDir = mkEv("cmd-runtime-fail", {
      "exit-code.txt": "0\n",
      "state.json": JSON.stringify({ ok: true, lastCommand: JSON.parse(runtimeReceipt) }) + "\n",
      "qa.log": `[QA] cmd-receipt ${runtimeReceipt}\n[QA] DONE\n`,
    });
    const rRuntimeFail = inspectPlaytestEvidence({ evidenceDir: runtimeFailDir });
    assert.equal(rRuntimeFail.ok, true);
    assert.equal(rRuntimeFail.verdict, "fail", JSON.stringify(rRuntimeFail));
    assert.equal(rRuntimeFail.failures?.fromCommandReceipts, 1);

    // 8j) 桥模式：有实质有效 calls.jsonl 可在无 qa.log 时 pass；存在 observed:false ⇒ inconclusive
    const bridgePassDir = mkEv("bridge-pass", {
      "exit-code.txt": "0\n",
      "state.json": '{"ok":true}\n',
      "calls.jsonl": '{"action":"query_player_state","status":"success","data":{"health":20}}\n',
    });
    const rBridgePass = inspectPlaytestEvidence({ evidenceDir: bridgePassDir });
    assert.equal(rBridgePass.ok, true);
    assert.equal(rBridgePass.verdict, "pass", JSON.stringify(rBridgePass));

    const bridgeUnobsDir = mkEv("bridge-unobs", {
      "exit-code.txt": "0\n",
      "state.json": '{"ok":true}\n',
      "calls.jsonl": '{"action":"chat_command","observed":false}\n',
    });
    const rBridgeUnobs = inspectPlaytestEvidence({ evidenceDir: bridgeUnobsDir });
    assert.equal(rBridgeUnobs.ok, true);
    assert.equal(rBridgeUnobs.verdict, "inconclusive", JSON.stringify(rBridgeUnobs));

    // Regression cases run the registered MCP tool, not a copy of its logic.
    const invoke = async (name, input) => {
      const handler = toolHandlers.get(name);
      assert.ok(handler, name);
      return JSON.parse((await handler.handler(input)).content[0].text);
    };
    const base = {
      "exit-code.txt": "0\n",
      "state.json": '{"plan":{"steps":2,"done":2}}\n',
      "qa.log": "[QA] ROUND 1 START\n[QA] assert world_count -> PASS\n[QA] DONE :: [round 1] done\n",
      "rounds.jsonl": '{"round":1,"ok":true,"steps":2,"done":2}\n',
    };
    for (const [name, patch, expected] of [
      ["empty-exit", { "exit-code.txt": " \n" }, "fail"],
      ["partial-exit", { "exit-code.txt": "0e" }, "fail"],
      ["non-decimal-exit", { "exit-code.txt": "0x0" }, "fail"],
      ["legacy-round-mismatch", { "state.json": '{"plan":{"steps":3,"done":0}}\n' }, "inconclusive"],
      ["nested-done-text", { "qa.log": "[12:30] [QA] mark: previous line was [QA] DONE\n" }, "inconclusive"],
      ["non-json-state", { "state.json": '{"at":"stamp"' }, "fail"],
      ["sole-bridge-failure", {
        "qa.log": "",
        "calls.jsonl": '{"action":"query_player_state","status":"failure","data":{"health":20}}\n',
      }, "fail"],
      ["bridge-failure-with-done", {
        "calls.jsonl": '{"action":"query_player_state","status":"failure"}\n',
      }, "fail"],
      ["partial-bridge", { "qa.log": "", "calls.jsonl": '{"action":"que' }, "inconclusive"],
      ["ready-only", { "qa.log": "", "calls.jsonl": '{"action":"await","matched":true,"condition":"ready"}\n' }, "inconclusive"],
      ["legacy-positive-receipt", {
        "qa.log": "", "calls.jsonl": '{"action":"query_player_state","observed":true}\n',
      }, "pass"],
      ["matched-query", {
        "qa.log": "",
        "calls.jsonl": '{"action":"await","matched":true,"condition":"health_above","last":{"detail":{"health":20}}}\n',
      }, "pass"],
      ["capped", {
        "qa.log": "",
        "calls.jsonl": '{"action":"query_player_state","status":"success","observed":true}\n{"note":"CALLS_CAPPED"}\n',
      }, "inconclusive"],
      ["unobserved-driver-command", {
        "qa.log": '[QA] cmd-receipt {"observed":false,"errorType":"unobserved","success":false}\n[QA] DONE\n',
      }, "inconclusive"],
      ["unobserved-with-assert", {
        "qa.log": '[QA] cmd-receipt {"observed":false,"errorType":"unobserved","success":false}\n[QA] assert pos -> PASS :: observed\n[QA] DONE\n',
      }, "pass"],
    ]) {
      const evidenceDir = mkEv(name, { ...base, ...patch });
      const result = await invoke("inspect_playtest_evidence", { evidenceDir });
      assert.equal(result.verdict, expected, JSON.stringify({ name, result }));
      assert.equal((await invoke("inspect_playtest_multi", { clients: [{ evidenceDir }] })).ok,
        expected === "pass", name);
    }

    const emptyShotDir = mkEv("empty-screenshot", base);
    mkdirSync(join(emptyShotDir, "screenshots"));
    writeFileSync(join(emptyShotDir, "screenshots", "empty.png"), "");
    assert.equal((await invoke("inspect_playtest_evidence", { evidenceDir: emptyShotDir })).artifacts.screenshots.state, "absent");

    const roundId = "b7a2171e-6062-4b23-9af1-f27a14912de9";
    const completeStatus = JSON.stringify({ phase: "complete", roundId, exitCode: 0 });
    const complete = {
      ...base,
      "round-status.json": completeStatus,
      "state.json": JSON.stringify({ roundId, plan: { steps: 2, done: 2 } }),
      "rounds.jsonl": JSON.stringify({ roundId, round: 1, ok: true, steps: 2, done: 2 }) + "\n",
      "qa.log": base["qa.log"] + "[QA] RESULT " + roundId + "\n",
    };
    for (const [name, patch, expected] of [
      ["complete-round", {}, "pass"],
      ["starting-round", { "round-status.json": JSON.stringify({ phase: "running", roundId: "next" }) }, "inconclusive"],
      ["wrong-state-id", { "state.json": '{"roundId":"old","plan":{"steps":2,"done":2}}' }, "inconclusive"],
      ["old-qa", { "qa.log": base["qa.log"] }, "inconclusive"],
      ["old-rounds", { "rounds.jsonl": base["rounds.jsonl"] }, "inconclusive"],
      ["bad-marker", { "round-status.json": '{"phase":"complete"' }, "inconclusive"],
      ["finished-failure", {
        "round-status.json": JSON.stringify({ phase: "complete", roundId, exitCode: 1 }),
        "exit-code.txt": "1\n",
        "rounds.jsonl": JSON.stringify({ roundId, round: 1, ok: false, steps: 2, done: 1 }) + "\n",
        "qa.log": "[QA] RESULT " + roundId + "\n[QA] ERROR: [round 1] fail\n",
      }, "fail"],
    ]) {
      const evidenceDir = mkEv(name, { ...complete, ...patch });
      const result = await invoke("inspect_playtest_evidence", { evidenceDir });
      assert.equal(result.verdict, expected, JSON.stringify({ name, result }));
      assert.equal((await invoke("inspect_playtest_multi", { clients: [{ evidenceDir }] })).ok, expected === "pass", name);
      if (name === "complete-round" || name === "starting-round" || name === "finished-failure") {
        const cli = spawnSync(process.execPath, [join(SERVER, "dist", "cli.js"), "inspect_playtest_evidence",
          "--evidenceDir=" + evidenceDir], { encoding: "utf8", env: process.env, timeout: 30_000 });
        assert.equal(cli.error, undefined);
        const body = JSON.parse(cli.stdout);
        assert.equal(body.result.verdict, expected, name);
        assert.equal(body.result.ok, true, name);
        assert.equal(body.success, expected === "pass", name);
        assert.equal(cli.status, expected === "pass" ? 0 : 1, cli.stderr);
      }
    }
  });

  await runCase("playtest-multi-requires-current-marker-and-witness", async () => {
    const root = mkdtempSync(join(tmpBase, "joint-root-"));
    process.env.MC_SKILL_AUTO_MODE = "1";
    process.env.MC_SKILL_PLAYTEST_ROOT = root;
    const id = "27b3fb83-9593-4977-835c-aba82c325baa";
    const participant = "b468bf57-8225-44ef-ba60-48ee3bec4527";
    const stale = "7cdbc8d9-5e07-4554-9e9f-9343481b5565";
    const file = join(root, "sync", "ready");
    mkdirSync(join(root, "sync"));
    const clients = [id, participant].map((roundId, i) => {
      const evidenceDir = join(root, "client-" + i);
      mkdirSync(evidenceDir);
      writeFileSync(join(evidenceDir, "state.json"), JSON.stringify({ roundId }));
      writeFileSync(join(evidenceDir, "qa.log"), "[QA] RESULT " + roundId + "\n[QA] DONE\n");
      writeFileSync(join(evidenceDir, "rounds.jsonl"), JSON.stringify({ round: 1, roundId, ok: true, steps: 1, done: 1 }));
      writeFileSync(join(evidenceDir, "exit-code.txt"), "0\n");
      writeFileSync(join(evidenceDir, "round-status.json"), JSON.stringify({ roundId, phase: "complete", exitCode: 0 }));
      return { evidenceDir };
    });
    for (const [name, content, witness, expected] of [
      ["stale-previous-run", "round=1 roundId=" + stale, stale, "inconclusive"],
      ["anonymous-legacy-marker", "round=1 at=2026-01-01", "", "inconclusive"],
      ["anonymous-legacy-witness", "round=1 roundId=" + id, "", "inconclusive"],
      ["overwritten-after-old-wait", "round=1 roundId=" + id, stale, "inconclusive"],
      ["current-marker-and-wait", "round=1 roundId=" + id, id, "pass"],
    ]) {
      writeFileSync(file, content);
      writeFileSync(join(clients[1].evidenceDir, "qa.log"),
        "[QA] WAITFILE_WITNESS " + JSON.stringify({ path: file, roundId: witness }) +
        "\n[QA] RESULT " + participant + "\n[QA] DONE\n");
      const input = { evidenceRoot: root, expectMarkers: ["ready"] };
      const handler = toolHandlers.get("inspect_playtest_multi");
      assert.ok(handler);
      const result = JSON.parse((await handler.handler(input)).content[0].text);
      assert.equal(result.joint.allGreen, true, name);
      assert.equal(result.joint.verdict, expected, name);
      assert.equal(result.markers[0].verified, expected === "pass", name);
      const cli = spawnSync(process.execPath, [join(SERVER, "dist", "cli.js"), "inspect_playtest_multi",
        "--evidenceRoot=" + root, '--expectMarkers=["ready"]'], { encoding: "utf8", env: process.env, timeout: 30_000 });
      assert.equal(cli.error, undefined);
      const body = JSON.parse(cli.stdout);
      assert.equal(body.result.joint?.verdict, expected, JSON.stringify({ name, body, stderr: cli.stderr }));
      assert.equal(cli.status, expected === "pass" ? 0 : 1, name);
    }
  });

  await runCase("playtest-bridge-await-requires-successful-query", async () => {
    const playRoot = mkdtempSync(join(tmpBase, "await-root-"));
    process.env.MC_SKILL_AUTO_MODE = "1";
    process.env.MC_SKILL_PLAYTEST_ROOT = playRoot;
    const previousFetch = globalThis.fetch;
    let status = "failure";
    let data = { health: 20 };
    globalThis.fetch = async (url) => new Response(JSON.stringify(
      String(url).endsWith("/status")
        ? { status: "success", platform: "fabric", httpPort: 39999, actions: ["query_player_state"] }
        : { status, data },
    ));
    try {
      const call = () => callPlaytestBridge({
        action: "await", condition: "health_above", params: { health: 10 }, timeoutMs: 500,
        pollIntervalMs: 50, port: 39999,
      });
      assert.equal((await call()).matched, false, "failure with plausible data must not match");
      status = "success";
      assert.equal((await call()).matched, true);
      data = { health: null };
      const missingHealth = await callPlaytestBridge({
        action: "await", condition: "health_below", params: { health: 10 }, timeoutMs: 500,
        pollIntervalMs: 50, port: 39999,
      });
      assert.equal(missingHealth.matched, false, "null health is not zero health");
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  await runCase("generated-client-and-server-share-round-publication-contract", async () => {
    const client = generatePlaytestDriver({
      modId: "testmod", platform: "forge", version: "1.12.2", driverMode: "temporary_client_tick_driver",
    });
    const server = generatePlaytestServerDriver({ packageName: "org.example", evidenceDir: tmpBase });
    for (const generated of [client, server]) {
      const java = Object.values(generated.files ?? {}).find((source) => source.includes("private static void finish(boolean ok"));
      assert.ok(java, JSON.stringify(generated.errors ?? []));
      assert.match(java, /publishRoundStatus\(dir, "running", null\)/);
      assert.match(java, /Files\.deleteIfExists\(dir\.resolve\(exitFile\)\)/);
      assert.match(java, /StandardCopyOption\.ATOMIC_MOVE/);
      const finish = java.slice(java.indexOf("private static void finish(boolean ok"));
      assert.ok(finish.indexOf('publishRoundStatus(') > finish.indexOf('writeEvidenceAtomically('));
    }
  });

  await runCase("gui-primitive-checks-click-and-close-before-success", async () => {
    const result = generatePlaytestDriver({
      modId: "testmod", platform: "fabric", version: "1.21.1", driverMode: "temporary_client_tick_driver",
    });
    const java = result.files?.["playtest/PlaytestQaDriver.java"];
    assert.ok(java);
    const guiStep = java.slice(java.indexOf('case "gui":'), java.indexOf('case "newworld":', java.indexOf('case "gui":')));
    assert.match(guiStep, /if \(!guiClicked \|\| !guiClosed\) \{[\s\S]*?failIntent[\s\S]*?return;[\s\S]*?\}/);
    assert.match(guiStep, /guiClicked = false;/);
    assert.match(java, /if \(!loadPlan\(true\)\) \{[\s\S]*?finish\(false,[^\n]*\n\s+return;/);
    assert.match(java, /newestShotMillis\(client\) >= shotRequestMillis\) \{\s*phase = 8;/);
    assert.match(java, /finish\(false, "screenshot 超时：没有新非空截图"\)/);
  });

  // 9) T1a / T1b playtest-driver 修复与跨版本兼容性回归
  await runCase("playtest-driver-t1-fixes", async () => {
    const genDriver = (opts) => {
      const res = generatePlaytestDriver({
        modId: "testmod",
        driverMode: "temporary_client_tick_driver",
        ...opts,
      });
      assert.equal(res.errors?.length ?? 0, 0, JSON.stringify(res.errors));
      const java = res.files?.["playtest/PlaytestQaDriver.java"];
      assert.ok(java, `missing PlaytestQaDriver.java for ${opts.platform} ${opts.version}`);
      return java;
    };

    for (const platform of ["forge", "liteloader"]) {
      const java = genDriver({ platform, version: "1.12.2" });
      assert.match(java, /client\.inGameHasFocus = true;/);
      assert.doesNotMatch(java, /grabMouseCursor|setIngameFocus/);
      assert.match(java, /private static boolean breakClearedLcc;/);
      assert.match(java, /if \(!breakClearedLcc\)/);
      assert.match(java, /break clear-lcc/);
      assert.match(java, /breakClearedLcc = false;/);
      assert.equal((java.match(/Object _eid = net\.minecraft\.entity\.EntityList\.getKey\(e\);/g) || []).length, 2);
      assert.match(java, /if \(_eid == null\)/);
      assert.doesNotMatch(java, /EntityList\.getKey\(e\)\.toString\(\)/);
      if (platform === "liteloader") {
        assert.match(java, /public static void onLiteLoaderTick\(Minecraft client\)/);
        assert.match(java, /public static void onLiteLoaderTick\(Minecraft client, boolean clock\)/);
        assert.match(java, /clock\s*==\s*true/);
        assert.doesNotMatch(java, /import com\.mumfrey\./);
      }
    }

    for (const version of ["1.13.2", "1.14.4"]) {
      const java = genDriver({ platform: "forge", version });
      assert.match(java, /breakClearedLcc/);
      assert.match(java, /break clear-lcc/);
      assert.doesNotMatch(java, /client\.inGameHasFocus\s*=\s*true/);
    }

    for (const [platform, version] of [
      ["neoforge", "26.1.2"],
      ["neoforge", "26.2"],
      ["neoforge", "26.3"],
      ["fabric", "26.3"],
    ]) {
      const java = genDriver({ platform, version });
      assert.match(
        java,
        /new MouseButtonInfo\(com\.mojang\.blaze3d\.platform\.InputConstants\.MOUSE_BUTTON_LEFT, 0\)/,
        `${platform} ${version} gui mouseClicked should use InputConstants.MOUSE_BUTTON_LEFT`,
      );
      if (platform === "neoforge") {
        assert.match(
          java,
          /new net\.minecraft\.client\.input\.MouseButtonInfo\(com\.mojang\.blaze3d\.platform\.InputConstants\.MOUSE_BUTTON_LEFT, 0\)/,
        );
        assert.match(java, /int _chatBottom = \(int\) Math\.floor\(\(_h - 40\) \/ _cs\);/);
        assert.match(java, /if \(_y < 8 \|\| _y >= _h - 14\)/);
        assert.match(java, /" clicks=" \+ _clicks \+ " hits="/);
        assert.doesNotMatch(java, /clicks=60/);
        if (version === "26.3") {
          assert.match(java, /client\.mouseHandler\.onMove\(/);
        } else {
          assert.doesNotMatch(java, /client\.mouseHandler\.onMove\(/);
        }
      }
    }

    const villageJava = genDriver({ platform: "neoforge", version: "26.3", scenario: "village" });
    assert.match(
      villageJava,
      /scan radius=48 stride=1 entities=minecraft:villager blocks=minecraft:bell,minecraft:hay_block,minecraft:composter/,
    );
    assert.match(villageJava, /optI\(rest, "stride", 4\)/);
    assert.match(villageJava, /scan 缺省 stride=/);

    // T2/T3: goto 失败状态泄露修复与 locate verdictFor 兼容回归
    for (const [platform, version, keySet] of [
      ["fabric", "1.21.11", ["forwardKey\\.setPressed\\(false\\)", "sprintKey\\.setPressed\\(false\\)", "jumpKey\\.setPressed\\(false\\)"]],
      ["forge", "1.20.1", ["keyUp\\.setDown\\(false\\)", "keySprint\\.setDown\\(false\\)", "keyJump\\.setDown\\(false\\)"]],
      ["neoforge", "1.21.1", ["keyUp\\.setDown\\(false\\)", "keySprint\\.setDown\\(false\\)", "keyJump\\.setDown\\(false\\)"]],
      ["forge", "1.12.2", ["keyBindForward\\.getKeyCode\\(\\),\\s*false", "keyBindSprint\\.getKeyCode\\(\\),\\s*false", "keyBindJump\\.getKeyCode\\(\\),\\s*false"]],
    ]) {
      const java = genDriver({ platform, version });
      assert.match(java, /private static void resetGotoState\(\)\s*\{[\s\S]*?gotoTargetSet = false;[\s\S]*?gotoArrived = false;[\s\S]*?gotoArrivedDist = -1;[\s\S]*?gotoLastX = 0;[\s\S]*?gotoLastZ = 0;[\s\S]*?gotoStuckCheck = 0;[\s\S]*?gotoClimb = 0;/, `${platform} ${version} missing resetGotoState()`);

      const nextMatch = java.match(/private static void next\(\)\s*\{([\s\S]*?)\n    \}/);
      assert.ok(nextMatch, `${platform} ${version} missing next()`);
      const nextCode = nextMatch[1].replace(/\/\/.*$/gm, "");
      assert.match(nextCode, /gotoTargetSet = false;/);
      assert.match(nextCode, /gotoLastX = 0;/);
      assert.match(nextCode, /gotoLastZ = 0;/);
      assert.match(nextCode, /gotoStuckCheck = 0;/);
      assert.match(nextCode, /gotoClimb = 0;/);
      assert.doesNotMatch(nextCode, /gotoArrived|gotoArrivedDist|resetGotoState\(/, `${platform} ${version} next() must preserve gotoArrived for locate verdictFor`);

      assert.match(java, /intentPostMode\.equals\("locate"\)[\s\S]*?v\.ok = gotoArrived &&/, `${platform} ${version} locate verdictFor should read gotoArrived`);

      const failMatch = java.match(/private static void failIntent\([\s\S]*?\n    \}/);
      assert.ok(failMatch, `${platform} ${version} missing failIntent()`);
      assert.match(failMatch[0], /resetGotoState\(\);/);
      assert.match(failMatch[0], /shotSettleAt = 0;/);
      assert.match(failMatch[0], /newworldFoundAt = 0;/);
      assert.match(failMatch[0], /if \(activeIntentFromMailbox\)\s*\{\s*releaseAll\(\);/);

      assert.match(java, /new String\[\]\s*\{\s*"forward",\s*"back",\s*"left",\s*"right",\s*"jump",\s*"sneak",\s*"sprint",\s*"attack",\s*"use"\s*\}/, `${platform} ${version} releaseAll() should release sprint`);

      const timeoutMatch = java.match(/if \(stepTicks > gotoMax\)\s*\{([\s\S]*?)failIntent\(client,\s*player,\s*"goto_timeout"/);
      assert.ok(timeoutMatch, `${platform} ${version} missing goto_timeout block`);
      for (const kp of keySet) {
        assert.match(timeoutMatch[1], new RegExp(kp), `${platform} ${version} goto_timeout should release ${kp}`);
      }
    }
  });

  console.log(`test-auto-mode: ok (${cases} cases passed)`);
} finally {
  restoreEnv(savedEnv);
  rmSync(tmpBase, { recursive: true, force: true });
}
