import assert from "node:assert/strict";

// ── 未执法腿登记（C3，2026-09-27）───────────────────────────────────────────
// 现状问题：链上遇到缺依赖（powershell.exe 不在、抓取产物没生成）时只 console.log 一句散文 `skip:`
// 就继续，收尾又打一句 passed ⇒ 人和 CI 都读不出"这一轮有几道门根本没执法"。skip 保 rc=0 是裁定
// （缺依赖 ≠ 仓库缺陷），但"不执法"必须留名并可数。子门（scripts/assert-*.mjs）另用同形状的
// `SKIP(<reason>) gate=<name>` 行，供聚合方 grep。
const UNENFORCED = [];
function markSkip(gate, reason) {
  UNENFORCED.push(`${gate}:${reason}`);
  console.log(`SKIP(${reason}) gate=${gate} —— 本轮不执法，rc 仍 0`);
}
function renderUnenforced(list) {
  return `本轮未执法腿=${list.length}${list.length ? `（${list.join(" · ")}）` : ""}`;
}
{
  // 反证：tally 若被掏空（打印删掉 / 恒回空串），这两条合成断言立刻红。
  assert.ok(
    renderUnenforced(["a:no-powershell"]).includes("未执法腿=1") && renderUnenforced(["a:no-powershell"]).includes("a:no-powershell"),
    "收尾未执法 tally 失效：合成一条必须数出 1 并点名",
  );
  assert.ok(
    renderUnenforced([]).includes("未执法腿=0"),
    "收尾未执法 tally 必须显式数 0（缺这一句 ⇒ 全绿与全 skip 不可区分）",
  );
}

import { parseCliArgs, compareVersions } from "./scripts/_lib/args.js";
import { parseCSV } from "./scripts/_lib/csv.js";
import { resolveLatestKey } from "./scripts/check-porting-updates.js";
import { extractChapterPaths } from "./scripts/probe-forge-versions.js";

assert.equal(parseCliArgs(["--version=1.20.1"]).flags.version, "1.20.1");
assert.equal(parseCliArgs(["--version", "1.20.1"]).flags.version, "1.20.1");
assert.equal(parseCliArgs(["--version="]).flags.versionError, "empty-value");
assert.equal(parseCliArgs(["--version"]).flags.versionError, "missing-value");
assert.ok(compareVersions("1.10.2", "1.9.4") > 0);
assert.ok(compareVersions("20.4.237", "20.2.88") > 0);
assert.equal(resolveLatestKey("neoforge", "1.20.4"), "1.20.4");
assert.equal(resolveLatestKey("neoforge", "1.20.1"), "1.20.1");

const forgeChapters = extractChapterPaths(
  '<a href="../resources/server/recipes/custom/">Custom</a><a href="/en/1.20.1/images/logo.png">Image</a>',
  "https://docs.readthedocs.net/en/1.20.1/gettingstarted/",
);
assert.ok(forgeChapters.includes("resources/server/recipes/custom"));
assert.ok(!forgeChapters.some((chapter) => chapter.includes("images")));

const parsed = parseCSV('searge,name,side,desc\nfunc_1,foo,2,"(I,Ljava/lang/String;)V"\n');
assert.deepEqual(parsed.errors, []);
assert.equal(parsed.rows[0].desc, "(I,Ljava/lang/String;)V");

const escaped = parseCSV('name,desc\nfoo,"contains ""quoted"", comma"\n');
assert.deepEqual(escaped.errors, []);
assert.equal(escaped.rows[0].desc, 'contains "quoted", comma');

const malformed = parseCSV('name,desc\nfoo,"unterminated');
assert.ok(malformed.errors.some((error) => error.includes("unterminated")));

const { hashRevision, extractScriptApiStable } = await import("./scripts/fetch-bedrock-docs.js");
assert.notEqual(hashRevision(["page-one-raw", "page-two-raw"]), hashRevision(["page-one-raw"]));
assert.equal(hashRevision(["a", "b"]), hashRevision(["a", "b"]));
assert.equal(
  extractScriptApiStable("See @minecraft/server module version 1.14.0 in the table"),
  "1.14.0",
);
assert.equal(extractScriptApiStable("<p>no versions here</p>"), null);

// ── #11 网络超时：挂起连接必须在超时后降级/报错，而不是永久挂起 ──────────
// 用本地 server 模拟 writeHead 后永不 end 的对端。**禁止访问真实外网。**
const { createServer } = await import("node:http");
const hanging = createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/html" });
  // 刻意不调用 res.end()，连接保持挂起
});
await new Promise((r) => hanging.listen(0, "127.0.0.1", r));
const hangingUrl = `http://127.0.0.1:${hanging.address().port}/hang`;

const { defaultFetch } = await import("./scripts/probe-forge-versions.js");
const { fetchPageHtml } = await import("./scripts/_lib/pipeline-helpers.mjs");

const startedAt = Date.now();
let timedOut = false;
try {
  await defaultFetch(hangingUrl, { timeoutMs: 200 });
} catch {
  timedOut = true;
}
const elapsed = Date.now() - startedAt;
assert.ok(timedOut, "defaultFetch 在挂起连接上未超时");
assert.ok(elapsed < 5_000, `defaultFetch 超时耗时异常: ${elapsed}ms`);

let htmlTimedOut = false;
try {
  const res = await fetchPageHtml(hangingUrl, { timeoutMs: 200 });
  // fetchPageHtml 也可能以非 2xx / error 形式降级返回，两者都算没挂死
  htmlTimedOut = res.status !== 200 || Boolean(res.error);
} catch {
  htmlTimedOut = true;
}
assert.ok(htmlTimedOut, "fetchPageHtml 在挂起连接上未超时/降级");

await new Promise((r) => hanging.close(r));

// ── #12 forge 1.20.4 数据版本归属断言（必须挂载，独立脚本不会被测试链执行）──
const { assertLinkForge1204, DEFAULT_DEST_DIR } = await import(
  "./scripts/assert-link-forge-1.20.4.mjs"
);
const { existsSync } = await import("node:fs");
if (existsSync(DEFAULT_DEST_DIR)) {
  assertLinkForge1204(DEFAULT_DEST_DIR);
} else {
  // 数据未生成不算失败（该目录是抓取产物），但需显式记录
  markSkip("#12 assert-link-forge-1.20.4", "no-forge_1.20.4-data");
}

// ── #13 NeoForge 生成源 ↔ 产物 manifest 一致性 ─────────────────────────────
// 背景：fix_p0_p1 计划只手工修正了「产物」data/neoforge-versions-manifest.json
// （1.21.11→21.11.x、1.20.6→20.6.x、26.1→26.1.0.x + mojmap-only），没改「生成源」
// probe-neoforge-versions.js 的 VERSION_CONFIG。任何人再跑一次全量 probe，错值就会
// 复活并覆盖修正——所以「产物对了」不等于「修好了」。
const {
  VERSION_CONFIG: NEO_CFG,
  PRIMER_CONFIG: NEO_PRIMERS,
  readPreviousVersions,
  carryUnprobedVersions,
  classifyNeoLoaderVersion,
  withNeoLoaderFields,
  compareMcVersions,
} = await import("./scripts/probe-neoforge-versions.js");
const { readFileSync, readdirSync } = await import("node:fs");
const NEO_MANIFEST = JSON.parse(
  readFileSync(new URL("../data/neoforge-versions-manifest.json", import.meta.url), "utf-8"),
);

/** NeoForge 加载器版本前两段 = MC 版本去掉前导 "1."（1.21.11 → 21.11，26.1 → 26.1）。 */
function loaderSeries(mcVersion) {
  return mcVersion.startsWith("1.") ? mcVersion.slice(2) : mcVersion;
}

function checkLoaderVersion(mcVersion, neoforgeVersion) {
  const bad = [];
  if (neoforgeVersion.includes("+")) {
    bad.push(`含 '+' 开区间：${neoforgeVersion}（probe 只验文档可用性，验不了加载器版本，禁止猜）`);
  }
  if (!/^\d+\.\d+(\.\d+)?(\.x)?$/.test(neoforgeVersion)) bad.push(`不是具体版本号或 .x 掩码：${neoforgeVersion}`);
  const series = loaderSeries(mcVersion);
  if (neoforgeVersion !== series && !neoforgeVersion.startsWith(`${series}.`)) {
    bad.push(`${neoforgeVersion} 与 MC ${mcVersion} 不同号（应以前缀 ${series}. 开头）`);
  }
  return bad;
}

// 校验规则本身必须仍然判得掉历史上真出现过的错值，不能跟着数据一起被「改对」。
assert.ok(checkLoaderVersion("1.21.11", "21.1.113+").length, "规则失效：21.1.113+ 曾是 1.21.11 的配置值");
assert.ok(checkLoaderVersion("1.20.6", "20.4.100+").length, "规则失效：20.4.100+ 曾是 1.20.6 的配置值");
assert.equal(checkLoaderVersion("1.21.1", "21.1.113").length, 0, "规则误杀：21.1.113 对 MC 1.21.1 合法");
assert.equal(checkLoaderVersion("26.1", "26.1.0.x").length, 0, "规则误杀：26.1.0.x 对 MC 26.1 合法");

/**
 * N-5：`neoforgeVersion` 一个字段历史上既写精确号又写 `.x` 掩码，消费方判不出语义。
 * 产物必须额外带**恰好一个**显式字段（`exactVersion` = 可直接落 gradle.properties 的精确钉值 /
 * `versionRange` = 版本段），且与 `neoforgeVersion` 后向兼容别名逐字相等、语义与版本串一致。
 * 别名暂不删除：`data/porting/knowledge-base/versions.json` 的 9 条 `sources.neoforge`
 * 证据指针逐字指向 `.neoforgeVersion`（test-core G5 按逐字相等判定），改指显式字段是另一波次。
 */
function checkNeoSplit(entry) {
  const bad = [];
  const hasExact = Object.prototype.hasOwnProperty.call(entry, "exactVersion");
  const hasRange = Object.prototype.hasOwnProperty.call(entry, "versionRange");
  if (hasExact === hasRange) {
    bad.push(`显式字段必须恰好一个（exactVersion=${hasExact} versionRange=${hasRange}）`);
    return bad;
  }
  const explicit = hasExact ? entry.exactVersion : entry.versionRange;
  if (String(explicit) !== String(entry.neoforgeVersion)) {
    bad.push(`别名 neoforgeVersion=${entry.neoforgeVersion} ≠ 显式字段 ${explicit}`);
  }
  const wantKind = hasExact ? "exact" : "range";
  const gotKind = classifyNeoLoaderVersion(entry.neoforgeVersion);
  if (gotKind !== wantKind) bad.push(`${entry.neoforgeVersion} 语义是 ${gotKind}，产物却标成 ${wantKind}`);
  return bad;
}

// 同 checkLoaderVersion：拆分规则本身必须先证明自己判得掉历史形态。
assert.ok(checkNeoSplit({ neoforgeVersion: "21.11.x" }).length, "规则失效：裸两义字段（11 条的历史形态）必须判红");
assert.ok(checkNeoSplit({ neoforgeVersion: "21.1.113", versionRange: "21.1.113" }).length, "规则失效：精确号被标成版本段必须判红");
assert.ok(checkNeoSplit({ neoforgeVersion: "21.1.113", exactVersion: "21.1.113", versionRange: "21.1.113" }).length, "规则失效：两个显式字段并存必须判红");
assert.ok(checkNeoSplit({ neoforgeVersion: "21.1.113", exactVersion: "21.1.114" }).length, "规则失效：别名与显式字段不同值必须判红");
assert.equal(checkNeoSplit({ neoforgeVersion: "21.1.113", exactVersion: "21.1.113" }).length, 0, "规则误杀：精确号 + exactVersion 合法");
assert.equal(checkNeoSplit({ neoforgeVersion: "26.1.0.x", versionRange: "26.1.0.x" }).length, 0, "规则误杀：.x 掩码 + versionRange 合法");

const NEO_CURATED = ["mcVersion", "neoforgeVersion", "javaVersion", "mappings", "type", "priority", "fallbackVersion", "forgeVersion"];
const neoDrift = [];
for (const cfg of NEO_CFG) {
  for (const msg of checkLoaderVersion(cfg.mcVersion, cfg.neoforgeVersion)) {
    neoDrift.push(`${cfg.version}.neoforgeVersion: ${msg}`);
  }
  const docPath = new URL(cfg.docBase).pathname;
  const wantPath = cfg.route ? `/docs/${cfg.route}/` : "/docs/";
  if (docPath !== wantPath) neoDrift.push(`${cfg.version}: docBase 路径 ${docPath} ≠ ${wantPath}（版本令牌未锚定）`);
  if (!cfg.testUrl.startsWith(cfg.docBase)) neoDrift.push(`${cfg.version}: testUrl 不在 docBase 之下`);

  const entry = NEO_MANIFEST.versions[cfg.version];
  if (!entry) {
    neoDrift.push(`manifest 缺 ${cfg.version}：生成源新增后未重跑，产物与源不同步`);
    continue;
  }
  for (const msg of checkNeoSplit(entry)) neoDrift.push(`${cfg.version}: ${msg}`);
  if (JSON.stringify(withNeoLoaderFields(entry)) !== JSON.stringify(entry)) {
    neoDrift.push(`${cfg.version}: 产物显式字段与生成源派生结果不一致（缺字段 / 多余字段 / 键序漂移，重跑 probe 会改写）`);
  }
  // 26.1 走「pinned /docs/26.1/ 404 → 未版本化 /docs/」回退：route/docBase/testUrl 由探测期改写，不参与比对。
  const probeRewritten = entry.unversionedCurrent ? ["route", "docBase", "testUrl"] : [];
  for (const key of [...NEO_CURATED, "route", "docBase", "testUrl"]) {
    if (probeRewritten.includes(key)) continue;
    if (String(cfg[key] ?? "") !== String(entry[key] ?? "")) {
      neoDrift.push(`${cfg.version}.${key}: 生成源 ${JSON.stringify(cfg[key])} ≠ 产物 ${JSON.stringify(entry[key])}`);
    }
  }
}
const seenLoader = new Map();
for (const cfg of NEO_CFG) {
  const prev = seenLoader.get(cfg.neoforgeVersion);
  if (prev) neoDrift.push(`${prev} 与 ${cfg.version} 加载器同号 ${cfg.neoforgeVersion}（不同 MC 版本不得共用）`);
  seenLoader.set(cfg.neoforgeVersion, cfg.version);
  if (cfg.fallbackVersion && !NEO_CFG.some((c) => c.version === cfg.fallbackVersion)) {
    neoDrift.push(`${cfg.version}.fallbackVersion=${cfg.fallbackVersion} 不在 VERSION_CONFIG 内`);
  }
}
for (const v of Object.keys(NEO_MANIFEST.versions)) {
  if (!NEO_CFG.some((c) => c.version === v)) {
    neoDrift.push(`manifest 有 ${v} 而生成源没有 → 全量重跑会静默丢掉该条目`);
  }
}
// 2026-09-21（F1 修复配套）：probePrimers 不再只走 PRIMER_CONFIG，而是「上游 primer 索引页枚举 ∪ 表」。
// 所以表外 primer 从「一律算漂移」变成「合法，但必须逐字段证明确实由枚举规则生成」——
// 比旧断言更严：旧断言只挡"表里没有"，新断言还挡"有人手改了 manifest 里的 url/from/to"。
const primerUrlFor = (v) => `https://docs.neoforged.net/primer/docs/${v}/`;
const primerKeysSorted = Object.keys(NEO_MANIFEST.primers ?? {}).sort(compareMcVersions);
for (const [v, p] of Object.entries(NEO_MANIFEST.primers ?? {})) {
  const cfg = NEO_PRIMERS.find((x) => x.version === v);
  if (!cfg) {
    if (String(p.url) !== primerUrlFor(v)) {
      neoDrift.push(`primer ${v} 不在 PRIMER_CONFIG，且 url=${p.url} 不符合上游枚举规则 ${primerUrlFor(v)}`);
    }
    const i = primerKeysSorted.indexOf(v);
    const wantFrom = i > 0 ? primerKeysSorted[i - 1] : null;
    if (String(p.from) !== String(wantFrom)) {
      neoDrift.push(`primer ${v}.from=${p.from} ≠ 枚举数值序前一篇 ${wantFrom}`);
    }
    if (String(p.to) !== String(v)) neoDrift.push(`primer ${v}.to=${p.to} ≠ 版本名 ${v}`);
    continue;
  }
  for (const key of ["url", "from", "to"]) {
    if (String(cfg[key]) !== String(p[key])) neoDrift.push(`primer ${v}.${key}: 生成源 ${cfg[key]} ≠ 产物 ${p[key]}`);
  }
}
// 盘上 primer 文件必须在 manifest 里有登记，否则抓取链一次都刷不到（2026-09-21 实测曾漏 12 篇）。
for (const f of readdirSync(new URL("../data/neoforge_primers/", import.meta.url)).filter((x) => x.endsWith(".md"))) {
  const v = f.replace(/\.md$/, "");
  if (!NEO_MANIFEST.primers?.[v]) neoDrift.push(`盘上 primer ${v} 不在 manifest.primers → 当前链刷新不到，只会静默变陈`);
}
assert.deepEqual(neoDrift, [], `probe-neoforge-versions 生成源与 manifest 漂移：\n  ${neoDrift.join("\n  ")}`);

// 单版本重跑必须保留它没探测过的条目；全量重跑以生成源为准，不继承 stale 条目。
const oneProbe = NEO_CFG.filter((c) => c.version === "26.1");
const merged = carryUnprobedVersions(NEO_MANIFEST.versions, oneProbe, { "26.1": { available: true } });
assert.equal(Object.keys(merged).length, Object.keys(NEO_MANIFEST.versions).length, "--version=<v> 重跑不得减少 manifest 条目");
assert.deepEqual(merged["1.20.4"], NEO_MANIFEST.versions["1.20.4"], "未探测条目必须原样带过去");
assert.equal(merged["26.1"].available, true, "被探测的条目必须换成新结果");
assert.deepEqual(Object.keys(carryUnprobedVersions(null, NEO_CFG, { "26.1": {} })), ["26.1"], "全量重跑不得继承 stale 条目");
assert.equal(readPreviousVersions(new URL("../data/__no_such_manifest__.json", import.meta.url)), null, "缺失 manifest → null（不继承）");

// ── #14 PowerShell gate 自检：证明它真的会失败（不投毒仓库文件）─────────────
// 背景：本轮我自己引入过一次同类缺陷——给 scripts/sync-skills.ps1 加中文注释后，
// Windows PowerShell 5.1 按 GBK 解码无 BOM 文件，多字节尾字节和紧跟的 ASCII 引号配成
// 一对被吞掉 → 14 个 AST 解析错误，而所有按 UTF-8 读文本的检查照常通过。会不会出错取决
// 于「引号之前累计字节数的奇偶」（"同" 炸、"同步" 不炸），文本层检查原理上看不见它。
// 同理，neoforge 根档守卫只有实际执行 sync 才验得出来。所以本块跑真 gate、投真毒。
const { spawnSync } = await import("node:child_process");
const {
  existsSync: rawExistsSync,
  lstatSync: rawLstatSync,
  mkdirSync,
  readdirSync: rawReaddirSync,
  rmdirSync,
  rmSync: rawRmSync,
  unlinkSync: rawUnlinkSync,
  writeFileSync,
} = await import("node:fs");
const { dirname, join: jpath } = await import("node:path");
const { fileURLToPath } = await import("node:url");
/** Node 24 on Windows silently no-ops `fs.rmSync` on paths with non-ASCII CJK segments (`临时`); fall back cleanly. */
function safeRmSync(target, opts) {
  rawRmSync(target, opts);
  if (!rawExistsSync(target)) return;
  const rmLeaf = (p) => {
    try {
      const st = rawLstatSync(p);
      if (st.isDirectory()) {
        for (const name of rawReaddirSync(p)) rmLeaf(jpath(p, name));
        rmdirSync(p);
      } else {
        try {
          rawUnlinkSync(p);
        } catch (err) {
          if (err?.code === "EPERM" || err?.code === "EISDIR") rmdirSync(p);
          else throw err;
        }
      }
    } catch (err) {
      if (!opts?.force || err?.code !== "ENOENT") throw err;
    }
  };
  if (opts?.recursive) rmLeaf(target);
  else {
    try {
      const st = rawLstatSync(target);
      if (st.isDirectory()) rmdirSync(target);
      else rawUnlinkSync(target);
    } catch (err) {
      if (!opts?.force || err?.code !== "ENOENT") throw err;
    }
  }
}
const rmSync = safeRmSync;
// scratch 根按**每一次运行**分叉：本文件 17 处落点（16 个 jpath + 1 个 `${GATE_SCRATCH}/cpsync` 模板串）
// 共用这一个常量 ⇒ 只在定义处改一次。逐点加 PID 会漏形状（普查时就漏过那枚模板串），而且只治串写、
// 不治泄漏 —— 实测 §#23 逐点分叉的产物 `_debug_gate_selftest/rules-api-names-26808` 在盘上躺了三小时。
// 父路径 `_debug_gate_selftest/` 保持不变 ⇒ CONTRIBUTING / CHANGELOG / 各门头注里写这个路径的行文继续为真。
// MC_SKILL_GATE_SCRATCH 是反证臂的覆盖口：两份链指同一目录就必须撞（撞不红 = 分叉没在挡事）。
const SCRATCH_ROOT = jpath(import.meta.dirname, "_debug_gate_selftest");
const GATE_SCRATCH = jpath(SCRATCH_ROOT, process.env.MC_SKILL_GATE_SCRATCH || `run-${process.pid}`);
/** 收掉空的伞目录：rmdir 对非空目录会失败，所以兄弟自检块还在时什么都不删。 */
function dropIfEmpty(dir) {
  try {
    rmdirSync(dir);
  } catch {
    /* 非空或不存在：不碰 */
  }
}
const {
  readdirSync: scReaddir,
  existsSync: scExists,
  statSync: scStat,
  utimesSync: scUtimes,
  mkdirSync: scMkdir,
  mkdtempSync: scMkdtemp,
  writeFileSync: scWrite,
} = await import("node:fs");
const scRm = safeRmSync;
const { tmpdir: scTmpdir } = await import("node:os");

/** 递归列一个目录里的全部文件。目录不存在 = 已被某个块的 dropIfEmpty 收干净 ⇒ 0 件，不是泄漏。 */
function scratchFiles(dir) {
  if (!scExists(dir)) return [];
  const out = [];
  for (const e of scReaddir(dir, { withFileTypes: true })) {
    const p = jpath(dir, e.name);
    if (e.isDirectory()) out.push(...scratchFiles(p));
    else out.push(p);
  }
  return out;
}

/**
 * 清扫陈旧 run-*：只认 `run-<数字>` 形状，且要同时满足三条才删 ——
 * ① 不是本轮自己的目录；② mtime 老于 maxAgeMs；③ **那个 PID 已经不存在了**。
 * ③ 是主判据，②只是防"PID 被系统复用后误删别人正在用的目录"的兜底：长跑一轮的链（>1h）光看年龄会被
 * 后来的链掀掉夹具 —— 那正是本族要防的事故，不能为了扫干净又造一遍。
 * 分叉**之前**的固定名残留（prune-case / yarn-attest-*.txt / rules-api-names-<pid>）一律不碰 ——
 * 那可能正被跑旧代码的另一条链读写。
 */
function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code !== "ESRCH"; // EPERM = 进程在但不属于我 ⇒ 按"活着"处理
  }
}
function sweepStaleRuns(root, keepDir, maxAgeMs) {
  if (!scExists(root)) return { deleted: [], kept: 0 };
  const deleted = [];
  let kept = 0;
  for (const e of scReaddir(root, { withFileTypes: true })) {
    const m = /^run-(\d+)$/.exec(e.name);
    if (!e.isDirectory() || !m) continue;
    const dir = jpath(root, e.name);
    let ageMs = -1;
    try {
      ageMs = Date.now() - scStat(dir).mtimeMs;
    } catch {
      continue;
    }
    if (dir === keepDir || pidAlive(Number(m[1])) || ageMs < maxAgeMs) {
      kept++;
      continue;
    }
    scRm(dir, { recursive: true, force: true });
    deleted.push(e.name);
  }
  return { deleted, kept };
}

scMkdir(GATE_SCRATCH, { recursive: true });
const SCRATCH_BASELINE = scratchFiles(GATE_SCRATCH);
/** 本轮泄漏 = 起跑快照之外的**新增**文件；不是「目录里有东西」（那会把别人在飞的夹具算到我头上）。 */
function scratchLeak() {
  const base = new Set(SCRATCH_BASELINE);
  return scratchFiles(GATE_SCRATCH).filter((p) => !base.has(p));
}
const SCRATCH_SWEEP = (() => {
  // 清扫的三条保留规则（自己的目录 / 那个 PID 还活着 / 未到龄）必须各自能红，否则「加了清扫」与
  // 「清扫掀掉并发链在飞的夹具」在 rc 上长得一模一样 —— 后者正是本族要防的事故本身。
  // ⚠ 五臂跑在**私有镜像根**（OS tmp 下 mkdtemp），不跑在 SCRATCH_ROOT 上：探针故意做成「PID 已死 + 很老」，
  //   放在真根里就会被同时刻起跑的另一条链当陈旧目录扫掉 ⇒ 本链臂①假红。第一版实测踩中：
  //   两个实例同时刻各报「扫掉陈旧 1 枚」——那枚正是对方的探针。
  //   真根上只做两件无竞争的事：照常清扫（结果只用于计数打印），以及事后核「活着 PID 的目录一个没少」。
  const MAX_AGE = 36e5;
  const mirror = scMkdtemp(jpath(scTmpdir(), "mc-scratch-arms-"));
  const livePid = process.ppid;
  const canProbeLive = pidAlive(livePid) && livePid !== process.pid;
  let r;
  try {
    const liveBefore = scReaddir(SCRATCH_ROOT, { withFileTypes: true })
      .map((e) => /^run-(\d+)$/.exec(e.name))
      .filter(Boolean)
      .map((m) => Number(m[1]))
      .filter(pidAlive);
    r = sweepStaleRuns(SCRATCH_ROOT, GATE_SCRATCH, MAX_AGE);
    for (const pid of liveBefore) {
      assert.ok(
        scExists(jpath(SCRATCH_ROOT, `run-${pid}`)),
        `真根清扫后少了枚**还活着**的 run-${pid} ⇒ 另一条链的夹具被掀（保留规则失效）。本轮 deleted=${r.deleted.join(" ") || "空"}`,
      );
    }
    const self = jpath(mirror, `run-${process.pid}`);
    const stale = jpath(mirror, "run-99999991");
    const fresh = jpath(mirror, "run-99999992");
    const keepProbe = jpath(mirror, "run-99999993");
    const foreign = jpath(mirror, "zz-mirror-not-a-run");
    const liveProbe = jpath(mirror, `run-${livePid}`);
    const backdated = new Date(Date.now() - 9e6);
    scMkdir(jpath(stale, "a"), { recursive: true });
    scMkdir(fresh, { recursive: true });
    scMkdir(foreign, { recursive: true });
    scMkdir(self, { recursive: true });
    scWrite(jpath(stale, "a", "junk.txt"), "stale run-* fixture\n", "utf8");
    scUtimes(stale, backdated, backdated);
    scUtimes(foreign, backdated, backdated);
    if (canProbeLive) {
      scMkdir(liveProbe, { recursive: true });
      scUtimes(liveProbe, backdated, backdated);
    }
    const m = sweepStaleRuns(mirror, self, MAX_AGE);
    assert.ok(m.deleted.includes("run-99999991"), "臂①红：陈旧 run-* 没被删 ⇒ 分叉只治串写不治泄漏，泄漏会无限攒（`rules-api-names-26808` 就是这么躺了三小时）");
    assert.equal(scratchFiles(stale).length, 0, "臂①红：deleted 名单里有它，盘上却还在 ⇒ 返回结构与盘上不符");
    assert.ok(scExists(fresh), "臂②红：**未到龄**的 run-* 被删了 ⇒ 会掀掉同时刻另一条链在飞的夹具");
    assert.ok(scExists(foreign), "臂③红：非 `run-<数字>` 形状被删了 ⇒ 那是分叉之前的固定名夹具，可能正被跑旧代码的链读写");
    if (canProbeLive) {
      assert.ok(scExists(liveProbe), "臂⑤红：PID 还活着的老目录被删了 ⇒ 长跑一轮的链会被下一条链掀夹具（年龄不能当「不在飞」的证据）");
      assert.equal(m.deleted.includes(`run-${livePid}`), false, "臂⑤红：盘上还在却进了 deleted 名单 ⇒ 计数与事实不符");
    } else {
      markSkip("§scratch-臂⑤", `父 PID ${livePid} 不可用作探针（不在活名单里或等于自己）⇒ 证不了「活着就不许删」那条`);
    }
    // 臂④：keepDir 规则要能单独咬 —— 自己的目录由「PID 活着」保（臂⑤同一条），所以必须造一枚
    // 「PID 已死且很老」的目录并把 keepDir 指给它，才把两条规则分开。现场就是 MC_SKILL_GATE_SCRATCH
    // 覆盖那条路：目录名不等于本 PID 时，只有 keepDir 认得它。
    scMkdir(keepProbe, { recursive: true });
    scUtimes(keepProbe, backdated, backdated);
    const m4 = sweepStaleRuns(mirror, keepProbe, MAX_AGE);
    assert.ok(scExists(keepProbe), "臂④红：keepDir 指哪儿哪儿被删 ⇒ 用覆盖口起的两条链会互掀目录（keepDir 与「PID 活着」是两条规则）");
    assert.equal(m4.deleted.includes("run-99999993"), false, "臂④红：盘上还在却进了 deleted 名单");
    // 计数器双臂（跑在自己的 run 目录里，无竞争）：造一枚必数得出 1、收掉必数得出 0，
    // 否则链末那条「名单之外的新居民」判据就是装饰。
    const probe = jpath(GATE_SCRATCH, "__scratch_leak_probe.txt");
    scWrite(probe, "x", "utf8");
    const one = scratchLeak();
    assert.equal(one.length, 1, `计数臂①红：盘上多造一枚夹具却数出 ${one.length} ⇒ 计数腿挂了`);
    assert.equal(one[0], probe, `计数臂①红：数到的不是我刚造的那枚：${one[0]}`);
    scRm(probe, { force: true });
    assert.equal(scratchLeak().length, 0, "计数臂②红：删掉了仍算泄漏 ⇒ 会把 dropIfEmpty 的正常收目录读成缺陷");
  } finally {
    scRm(mirror, { recursive: true, force: true });
  }
  return r;
})();
const PS_GATE = fileURLToPath(new URL("./scripts/assert-powershell.mjs", import.meta.url));
const SYNC_PS = fileURLToPath(new URL("../scripts/sync-skills.ps1", import.meta.url));
const GUARD = '$meta.Platform -eq "neoforge" -and -not $meta.Version';

// ── #14a（S16/t9，第 46 轮）：gate 自带 --selftest —— 判据核本身会红吗？──────
// 下面那个外部块证的是「把真 gate 放到投毒仓库上会红」；它证不了两处「能悄悄绿」的判定核
// （skip 即 exit 0 / 采集器吐空数组时 0===0）有没有被做没。自检全内存、不 spawn powershell、
// 不落盘，所以非 Windows 机器同样能跑 —— 放在 psProbe 分支之前。
{
  const st = spawnSync(process.execPath, [PS_GATE, "--selftest"], {
    encoding: "utf8",
    windowsHide: true,
  });
  assert.equal(st.status, 0, `assert-powershell --selftest 未通过：\n${st.stdout}${st.stderr}`);
  const m = /(\d+) 例（(\d+) 投毒必红 \+ (\d+) 反退化断言 \+ (\d+) 正对照）/.exec(st.stdout || "");
  assert.ok(m, `--selftest 没打印三桶计数（例数塌陷 = 自检被掏空）：\n${st.stdout}`);
  const [total, poisonN, assertN, controlN] = m.slice(1).map(Number);
  assert.ok(poisonN >= 12, `--selftest 投毒例只剩 ${poisonN}（下界 12）—— 腿 2 的 collector-zero 覆盖不许缩`);
  assert.ok(assertN >= 5, `--selftest 反退化断言只剩 ${assertN}（下界 5）—— 腿 1 的 skip≠pass 覆盖不许缩`);
  assert.ok(controlN >= 5, `--selftest 正对照只剩 ${controlN}（下界 5）—— 没有对照就无法排除恒红装饰`);
  console.log(
    `  assert-powershell --selftest: ${total} 例（投毒 ${poisonN} / 反退化 ${assertN} / 对照 ${controlN}）rc=0`,
  );
}

const psProbe = spawnSync("powershell.exe", ["-NoProfile", "-Command", "1"], {
  encoding: "utf8",
  windowsHide: true,
});
if (psProbe.status !== 0) {
  markSkip("#14 PowerShell 真跑腿腿", "no-powershell");
} else {
  const syncSrc = readFileSync(SYNC_PS, "utf8");
  assert.ok(syncSrc.includes(GUARD), "sync-skills.ps1 里的 neoforge 根档守卫不见了（R9 回归）");

  // 假仓库根建在 mcp-server/_debug_gate_selftest/powershell/：`.gitignore` 已有的 `**/_debug*`
  // 覆盖它，不需要为自检新增忽略规则。gate 从假根起算相对路径，所以 `_debug_` 那段不在
  // 它遍历到的相对路径里，不会被 gate 自己的 SCRATCH 跳过规则误伤。
  const FAKE_ROOT = jpath(GATE_SCRATCH, "powershell");
  const buildFakeRoot = ({ poison, guarded, resurrect }) => {
    rmSync(FAKE_ROOT, { recursive: true, force: true });
    const wf = (rel, text) => {
      const abs = jpath(FAKE_ROOT, ...rel.split("/"));
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, text, "utf8");
    };
    if (resurrect) {
      wf("neoforge/.cursor/rules/00-test.mdc", "# rule\n");
    }
    wf("evil.ps1", poison ? 'Write-Host "同"\n' : 'Write-Host "sync"\n');
    wf("scripts/sync-skills.ps1", guarded ? syncSrc : syncSrc.replace(GUARD, "$null"));
    return FAKE_ROOT;
  };
  const runPsGate = (root) =>
    spawnSync(process.execPath, [PS_GATE], {
      env: { ...process.env, MC_SKILL_PS_TEST_ROOT: root },
      encoding: "utf8",
      windowsHide: true,
    });

  const cases = [
    { poison: false, guarded: true },
    { poison: true, guarded: true },
    { poison: false, guarded: false },
    { poison: false, guarded: true, resurrect: true },
  ];
  const results = [];
  try {
    for (const c of cases) {
      const root = buildFakeRoot(c);
      try {
        results.push({ ...c, run: runPsGate(root) });
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  } finally {
    // 只收自己的摊位（_debug_gate_selftest/powershell）；兄弟目录与仓库文件一律不碰。
    rmSync(FAKE_ROOT, { recursive: true, force: true });
    dropIfEmpty(GATE_SCRATCH);
  }
  const [clean, poisoned, unguarded, resurrected] = results;
  assert.equal(
    clean.run.status,
    0,
    `gate 在干净根目录上也失败 = 自检无效（投毒永远「通过」）：\n${clean.run.stdout}${clean.run.stderr}`,
  );
  assert.notEqual(poisoned.run.status, 0, "gate 漏掉了无 BOM + 奇数字节 CJK 的 .ps1（PowerShell 5.1 解析错误类）");
  assert.match(poisoned.run.stderr, /evil\.ps1.*解析错误/, `投毒未被点名：\n${poisoned.run.stderr}`);
  assert.notEqual(unguarded.run.status, 0, "gate 漏掉了 sync-skills.ps1 根档守卫失效（一次 sync 复活 325 个已删投影）");
  assert.match(unguarded.run.stderr, /REFUSE/, `未报「没有 REFUSE」：\n${unguarded.run.stderr}`);
  assert.match(unguarded.run.stderr, /投影树/, `未报投影树泄漏：\n${unguarded.run.stderr}`);
  assert.notEqual(resurrected.run.status, 0, "gate 漏掉了 neoforge/.cursor 源稿复活（§3.4-9 的删除没有守卫）");
  assert.match(resurrected.run.stderr, /复活/, `复活未被点名：\n${resurrected.run.stderr}`);
  console.log(
    `  assert-powershell 自检: 干净=0 / 投毒=${poisoned.run.status} / 去守卫=${unguarded.run.status} / 源稿复活=${resurrected.run.status}`,
  );
}

// ── #15 java-spawn-cwd gate 自检：证明它真的会失败（假包根，不碰 src/）───────
// 背景（R10）：runJava 的 opts.cwd 是可选的，缺省继承 MCP 进程 cwd = 用户仓库。
// VineFlower / tiny-remapper 一旦把某个参数当相对输出路径，垃圾就落在人家仓库里——
// 实测仓库根被写出整个 `--only=net/fabricmc/tinyremapper/Main/…`（85 个文件，同一
// 时间戳）。修法是不改签名（调用点已经全部传对），改用静态 gate 钉住这个不变式。
// 和 #14 同理：gate 只有被投毒过一次才算数。
{
  const GATE = fileURLToPath(new URL("./scripts/assert-java-spawn-cwd.mjs", import.meta.url));
  const FAKE_PKG = jpath(GATE_SCRATCH, "java-spawn");
  const DECL = [
    "export interface JavaRunResult { code: number | null; stdout: string; stderr: string; }",
    "export async function runJava(",
    "  args: string[],",
    "  opts: { javaPath?: string | null; timeoutMs?: number; cwd?: string; env?: NodeJS.ProcessEnv } = {},",
    "): Promise<JavaRunResult> {",
    "  return { code: 0, stdout: \"\", stderr: \"\" };",
    "}",
    "",
  ].join("\n");
  const serviceSrc = (callTail, mapArg) => {
    const lines = [
      'import { ensureCachePaths } from "../cache.js";',
      'import { runJava } from "../java/java-process.js";',
      'import { remapperCli } from "./java-pipeline.js";',
      "export async function step(gate: { cacheRoot: string; mappings: string }, cli: (a: string, b: string) => string[]) {",
      "  const cache = ensureCachePaths(gate.cacheRoot);",
      "  const tiny = ensureMojmapTiny(gate.mappings);",
      `  const r = await runJava(cli("x", "y")${callTail});`,
    ];
    if (mapArg === null) {
      lines.push("  return r.code;");
    } else {
      lines.push(`  const extra = remapperCli(["tr.jar"], "in.jar", "out.jar", ${mapArg}, "official", "named");`);
      lines.push("  return r.code === null ? extra.length : r.code;");
    }
    lines.push("}", "");
    return lines.join("\n");
  };
  const build = (callTail, mapArg = "tiny") => {
    rmSync(FAKE_PKG, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
    const wf = (rel, text) => {
      const abs = jpath(FAKE_PKG, ...rel.split("/"));
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, text, "utf8");
    };
    wf("src/decompile/java/java-process.ts", DECL);
    wf("src/decompile/services/pipeline.ts", serviceSrc(callTail, mapArg));
  };
  const runGate = (env) =>
    spawnSync(process.execPath, [GATE], { env: { ...process.env, ...env }, encoding: "utf8", windowsHide: true });

  try {
    build(", { cwd: cache.root }");
    const ok = runGate({ MC_SKILL_JAVA_GATE_TEST_PKG: FAKE_PKG });
    assert.equal(ok.status, 0, `gate 在干净调用点上也失败 = 自检无效：\n${ok.stdout}${ok.stderr}`);
    // 声明本身（export async function runJava）不是调用点：写 gate 时先错过一次。
    assert.match(ok.stdout, /runJava 调用点 1 个/, `调用点计数把函数声明算进去了：\n${ok.stdout}`);
    assert.match(ok.stdout, /remapperCli 调用点 1 个/, `映射检查没扫到调用点（已退化成空检查）：\n${ok.stdout}`);

    // <mappings> 内联调用形态同样是合法来源，不能被「必须是已证明变量名」误伤。
    build(", { cwd: cache.root }", 'ensureYarnTiny("yarn-1.20.1+build.10-mergedv2.jar")');
    const inline = runGate({ MC_SKILL_JAVA_GATE_TEST_PKG: FAKE_PKG });
    assert.equal(inline.status, 0, `内联 ensureYarnTiny(...) 被误判：\n${inline.stdout}${inline.stderr}`);

    const cases = [
      { tail: ", { timeoutMs: 1000 }", why: /没有 cwd/, name: "opts 缺 cwd" },
      { tail: "", why: /未传 opts 对象/, name: "完全没有 opts" },
      { tail: ", { cwd: process.cwd() }", why: /process\.cwd/, name: "cwd=用户仓库" },
      { tail: ", { cwd: someOtherDir }", why: /不源自缓存根/, name: "cwd 非缓存根" },
      // 真实血案：yarn 分支把下载目录里的 jar 路径直接当 <mappings> 喂 tiny-remapper。
      {
        tail: ", { cwd: cache.root }",
        mapArg: "gate.mappings",
        why: /<mappings>=gate\.mappings 不是 ensureYarnTiny/,
        name: "映射参数不是 .tiny 产物",
      },
      // 规则本身也不能退化成空扫描：函数改名/正则失效时必须自己叫。
      {
        tail: ", { cwd: cache.root }",
        mapArg: null,
        why: /一个 remapperCli 调用点都没扫到/,
        name: "remapperCli 扫描失效",
      },
    ];
    for (const c of cases) {
      build(c.tail, c.mapArg);
      const r = runGate({ MC_SKILL_JAVA_GATE_TEST_PKG: FAKE_PKG });
      assert.notEqual(r.status, 0, `gate 漏掉了「${c.name}」——用户仓库会重新变成 Java 工具的落盘目录`);
      assert.match(r.stderr, c.why, `「${c.name}」未被点名：\n${r.stderr}`);
    }

    // 真树上必须通过，且真的扫到调用点：防 gate 路径写错退化成空检查。
    const real = runGate({});
    assert.equal(real.status, 0, `真树 gate 失败：\n${real.stdout}${real.stderr}`);
    const realCount = Number((real.stdout.match(/runJava 调用点 (\d+) 个/) || [])[1] ?? 0);
    assert.ok(realCount >= 5, `gate 只扫到 ${realCount} 个 runJava 调用点，多半是路径失效（它已退化成空检查）：\n${real.stdout}`);
    const realRemap = Number((real.stdout.match(/remapperCli 调用点 (\d+) 个/) || [])[1] ?? 0);
    assert.ok(realRemap >= 4, `gate 只扫到 ${realRemap} 个 remapperCli 调用点，映射检查多半已失效：\n${real.stdout}`);
    console.log(
      `  assert-java-spawn-cwd 自检: 干净=0 / ${cases.length} 种投毒全部失败 / 真树 ${realCount} 个 runJava + ${realRemap} 个 remapperCli 调用点通过`,
    );
  } finally {
    rmSync(FAKE_PKG, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
    dropIfEmpty(GATE_SCRATCH);
  }
}

// ── #16 yarn-json-slurp gate 自检：证明收窄后的读文件规则仍然咬得住 ───────────
// 该 gate 第 2 条原本写作 readFileSync(...yarn...)，会把「读 yarn jar」也算命中；
// 反编译链路里 ensureYarnTiny 必须 readFileSync 一个 1.3MB 的 yarn mergedv2 jar，
// 于是规则被收窄成 readFileSync(...yarn...json)。收窄是有代价的：一旦被证明的那条
// 腿其实不再咬人，gate 就退化成装饰。所以这里跑真 gate + 投真毒。
{
  const GATE = fileURLToPath(new URL("./scripts/assert-no-yarn-json-slurp.mjs", import.meta.url));
  const FAKE_SRC = jpath(GATE_SCRATCH, "yarn-slurp");
  const build = (body) => {
    rmSync(FAKE_SRC, { recursive: true, force: true });
    mkdirSync(FAKE_SRC, { recursive: true });
    writeFileSync(jpath(FAKE_SRC, "convert.ts"), body, "utf8");
  };
  const runGate = () =>
    spawnSync(process.execPath, [GATE], {
      env: { ...process.env, MC_SKILL_YARN_SLURP_GATE_SRC: FAKE_SRC },
      encoding: "utf8",
      windowsHide: true,
    });

  try {
    build('import { readFileSync } from "node:fs";\nconst e = readZip(readFileSync(yarnJarPath));\nexport default e;\n');
    const clean = runGate();
    assert.equal(clean.status, 0, `gate 把「读 yarn jar」误判成 slurp JSON，反编译链路会被自己的规则挡死：\n${clean.stdout}${clean.stderr}`);

    const cases = [
      {
        name: "字面量 yarn-mappings.json",
        body: 'const o = JSON.parse(readFileSync(join(dataDir, "yarn-mappings.json"), "utf8"));\nexport default o;\n',
        why: /yarn-mappings\\.json/,
      },
      {
        name: "变量名暗示 yarn JSON",
        body: 'const o = JSON.parse(readFileSync(yarnMappingsJson, "utf8"));\nexport default o;\n',
        // 关键：必须仍被 readFileSync 那条（已收窄的）规则点名，不能只靠 JSON.parse 兜。
        why: /readFileSync.*yarn.*json/i,
      },
    ];
    for (const c of cases) {
      build(c.body);
      const r = runGate();
      assert.notEqual(r.status, 0, `gate 漏掉了「${c.name}」——25.8MB 映射表会重新被读进运行时`);
      assert.match(r.stderr, c.why, `「${c.name}」的 readFileSync 规则没咬住（说明收窄过头）：\n${r.stderr}`);
    }
    console.log(`  assert-no-yarn-json-slurp 自检: 读 yarn jar=0 / ${cases.length} 种 slurp 全部失败`);
  } finally {
    rmSync(FAKE_SRC, { recursive: true, force: true });
    dropIfEmpty(GATE_SCRATCH);
  }
}

/**
 * §6.2-6：Java 方法签名提取正则。两个脚本各持一份同形字面量，而两者都是顶层执行的脚本
 * （import 即跑 + 会落笔），所以只能按源码文本取回**真正生效的那一份**来测。
 */
{
  const { readFileSync } = await import("node:fs");
  const SOURCES = [
    { rel: "../scripts/fetch-loader-api-sources.mjs", name: "METHOD_SIG_RE" },
    { rel: "../scripts/validate-rules-against-cache.mjs", name: "methodRe" },
  ];
  const shipped = SOURCES.map(({ rel, name }) => {
    const src = readFileSync(new URL(rel, import.meta.url), "utf8");
    const m = new RegExp(`${name} =\\s*/([\\s\\S]*?)/([a-z]*);`).exec(src);
    assert.ok(
      m,
      `未能从 ${rel} 取出 ${name} 字面量 —— 脚本改了写法，本测试与「只认声明行」的契约都要同步`,
    );
    return { rel, re: new RegExp(m[1], m[2]), literal: m[1] };
  });
  assert.equal(
    shipped[0].literal,
    shipped[1].literal,
    "两份方法签名正则已分叉：一处收紧、另一处照旧 = 同一个缺陷只在半个链路上修掉",
  );

  // 正例 = 声明行必须命中；负例两类 = 语句关键字调用点、表达式里的普通调用与局部变量声明。
  const POSITIVE = [
    ["public void tick()", "tick"],
    ["@Override public static void register() {", "register"],
    ["public List<String> names(int i) {", "names"],
    ["protected abstract <T> T cast(T in) {", "cast"],
    ["public String[] splitLines(String s) {", "splitLines"],
    ["public @Deprecated Map<String, Integer> counts() {", "counts"],
    ["default ItemStack copy() {", "copy"],
  ];
  const NEGATIVE = [
    "return foo(bar);",
    "else bar(x);",
    "assert matches(t);",
    "throw illegalState(msg);",
    "new FooBuilder().build(1);",
    "if (cond.equals(other)) {",
    "while (queue.poll() != null) {",
    "var x = compute(y);",
    "this.setValue(v);",
    'LOGGER.info("msg {}", x);',
    "int y = compute(x);",
    "foo(bar);",
  ];
  for (const { rel, re } of shipped) {
    for (const [line, want] of POSITIVE) {
      re.lastIndex = 0;
      const hit = re.exec(line);
      assert.ok(hit, `${rel}: 声明行未命中 → ${line}`);
      assert.equal(hit[1], want, `${rel}: ${line} 提取到 ${hit[1]}，应为 ${want}`);
    }
    for (const line of NEGATIVE) {
      re.lastIndex = 0;
      const hit = re.exec(line);
      assert.ok(!hit, `${rel}: 负例被当成方法声明 → ${line}${hit ? `（抓到 ${hit[1]}）` : ""}`);
    }
  }
  console.log(
    `  Java 方法签名正则: 两份字面量一致 + 正例 ${POSITIVE.length} / 负例 ${NEGATIVE.length}（关键字调用点 + 表达式调用）全部分类正确`,
  );
}

/**
 * §6.3-13：计数信号量的 `active` 必须收敛。旧实现（`batch-decompile.mjs`）在被 waiter
 * 唤醒后再 `active++`，而 `release()` 交接时已经加过一次 → 每交接一格算两格，`active`
 * 单调上漂，最终所有 `acquire()` 永久挂住。语义正确性只有跑并发才测得出来，
 * 所以信号量已抽成 `scripts/_lib/semaphore.mjs`（纯模块，可 import）。
 */
{
  const { makeSemaphore, withSlot } = await import(
    new URL("../scripts/_lib/semaphore.mjs", import.meta.url).href
  );
  const SLOT = 6;
  const TASKS = 40;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** 跑一轮 workload，返回 { peak, done, activeAfter, hung }。 */
  async function drive(makeSem) {
    const sem = makeSem(SLOT);
    let running = 0;
    let peak = 0;
    let done = 0;
    const all = Promise.all(
      Array.from({ length: TASKS }, () =>
        withSlot(sem, async () => {
          running++;
          peak = Math.max(peak, running);
          await sleep(1);
          running--;
          done++;
        }),
      ),
    );
    const hung = await Promise.race([all.then(() => false), sleep(1500).then(() => true)]);
    return { peak, done, activeAfter: sem.activeCount(), hung };
  }

  const good = await drive(makeSemaphore);
  assert.ok(!good.hung, `正确实现不得挂起（active 上漂会让 acquire 永久排队）：完成 ${good.done}/${TASKS}`);
  assert.equal(good.done, TASKS, "40 个任务必须全部执行完");
  assert.ok(good.peak <= SLOT, `并发峰值 ${good.peak} 不得超过槽位数 ${SLOT}`);
  assert.ok(good.peak >= 2, `峰值只有 ${good.peak}，这批任务根本没并发，测不出信号量`);
  assert.equal(good.activeAfter, 0, `全部完成后 active 必须收敛到 0，实际 ${good.activeAfter}`);

  // 反向自证：旧写法（唤醒后再 active++）必须在同一负载下暴露，否则这条断言是摆设。
  const drift = await drive((n) => {
    let active = 0;
    const waiters = [];
    return {
      async acquire() {
        if (active < n) {
          active++;
          return;
        }
        await new Promise((res) => waiters.push(res));
        active++; // ← 旧 bug：交接已加过一次，这里再加一格
      },
      release() {
        active--;
        const w = waiters.shift();
        if (w) {
          active++;
          w();
        }
      },
      activeCount: () => active,
    };
  });
  assert.ok(
    drift.hung || drift.activeAfter !== 0 || drift.done !== TASKS,
    `旧写法必须被同一条负载暴露（挂起 / active 不收敛 / 任务没跑完），实际 ${JSON.stringify(drift)}`,
  );
  console.log(
    `  计数信号量: ${TASKS} 任务 / ${SLOT} 槽 峰值=${good.peak} active 收敛=0 全完成=${good.done}` +
      `；投毒（唤醒后再 active++）→ ${drift.hung ? "挂起" : `active=${drift.activeAfter}`}，断言可失败`,
  );
}

// ── #16 assert-fabric-transcludes 自检：假根 + 三种投毒（不碰 data/）─────────
// 背景（D-2=B）：上游 fabric-docs 的 `.md` 里代码是 `@[code …](@/reference/…)` 占位符，
// 渲染期才展开。我们把 reference 镜像进 data/fabric_<ver>/ 并在读取侧展开，于是有三条
// 可以悄悄坏掉的路：镜像文件被删、镜像字节漂移、processed 相对 raw 少了标记。
// 只跑真树的话，「gate 绿」和「gate 没在干活」看不出区别 —— 所以这里建假根投毒。
{
  const { createHash } = await import("node:crypto");
  const GATE = fileURLToPath(new URL("./scripts/assert-fabric-transcludes.mjs", import.meta.url));
  const FAKE_ROOT = jpath(GATE_SCRATCH, "fabric-transcludes");
  const JAVA_REL = "reference/1.20.4/src/main/java/com/example/docs/item/ModItems.java";
  const JSON_REL = "reference/1.20.4/src/main/generated/data/example-mod/damage_type/tater.json";
  const JAVA_TARGET = `@/${JAVA_REL}`;
  const JSON_TARGET = `@/${JSON_REL}`;
  const JAVA_TEXT = [
    "package com.example.docs.item;",
    "",
    "// :::1",
    "public class ModItems {",
    "    static final Item RUBY = register(\"ruby\");",
    "// :::1",
    "// :::2",
    "    private static Item register(String name) {",
    "        return null;",
    "    }",
    "// :::2",
    "",
  ].join("\n");
  // 故意不带尾换行：真实上游 generated JSON 就有这种，展开块必须逐字节等于文件本身。
  const JSON_TEXT = '{\n  "id": "example-mod:tater"\n}';
  const DOC = [
    "# Transclude fixture",
    "",
    `Whole file:`,
    "",
    `@[code](${JSON_TARGET})`,
    "",
    "Region:",
    "",
    `@[code lang=java transcludeWith=:::1](${JAVA_TARGET})`,
    "",
    "Range:",
    "",
    `@[code lang=java transclude={2-3}](${JAVA_TARGET})`,
    "",
  ].join("\n");

  const buildFakeRoot = (c) => {
    const { dropReference, tamperJson, dropProcessedMarker } = c;
    rmSync(FAKE_ROOT, { recursive: true, force: true });
    const packRoot = jpath(FAKE_ROOT, "fabric_1.20.4");
    const wf = (abs, text) => {
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, text, "utf8");
    };
    const docDir = jpath(packRoot, "fabric-docs", "1.20.4");
    // D 腿的两枚投毒：注入的标记两棵树都要有（A5 判 raw/processed 计数相同），
    // 所以拼在 DOC 末尾再一起喂给两侧。
    const extra = [
      ...(c.injectAngleMissing ? ["", "Injected angle marker:", "", "<<< @/reference/1.20.4/src/main/java/com/example/docs/item/NopeInjected.java"] : []),
      ...(c.injectEmptyExpansion ? ["", "Injected empty expansion:", "", `@[code lang=java transcludeWith=:::9](${JAVA_TARGET})`] : []),
    ].join("\n");
    const docFull = extra ? `${DOC}\n${extra}\n` : DOC;
    const processedDoc = dropProcessedMarker
      ? docFull
          .split("\n")
          .filter((l) => !l.startsWith("@[code lang=java transclude={"))
          .join("\n")
      : docFull;
    wf(jpath(docDir, "raw", "develop_fixture.md"), docFull);
    wf(jpath(docDir, "processed", "develop_fixture.md"), processedDoc);
    if (!dropReference) wf(jpath(packRoot, JAVA_REL), JAVA_TEXT);
    wf(
      jpath(packRoot, JSON_REL),
      tamperJson ? JSON_TEXT.replace("tater", "tater ") : JSON_TEXT,
    );
    const sha = (s) => createHash("sha256").update(Buffer.from(s, "utf-8")).digest("hex");
    wf(
      jpath(packRoot, "reference.provenance.json"),
      JSON.stringify(
        {
          sourceRepo: "FabricMC/fabric-docs",
          commitSha: "0".repeat(40),
          version: "1.20.4",
          files: {
            [JAVA_REL]: { blobSha: "0".repeat(40), sha256: sha(JAVA_TEXT), bytes: Buffer.byteLength(JAVA_TEXT) },
            [JSON_REL]: { blobSha: "0".repeat(40), sha256: sha(JSON_TEXT), bytes: Buffer.byteLength(JSON_TEXT) },
          },
          aliases: {},
        },
        null,
        2,
      ),
    );
    return FAKE_ROOT;
  };
  const runGate = (root) => {
    const env = { ...process.env, MC_SKILL_TRANSCLUDE_TEST_ROOT: root };
    delete env.MC_SKILL_DATA;
    return spawnSync(process.execPath, [GATE], { env, encoding: "utf8", windowsHide: true });
  };

  const cases = [
    { name: "clean" },
    { name: "dropReference", dropReference: true },
    { name: "tamperJson", tamperJson: true },
    { name: "dropProcessedMarker", dropProcessedMarker: true },
    { name: "angleTargetMissing", injectAngleMissing: true },
    { name: "emptyExpansionNew", injectEmptyExpansion: true },
  ];
  const runs = [];
  try {
    for (const c of cases) {
      const root = buildFakeRoot(c);
      try {
        runs.push({ ...c, run: runGate(root) });
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  } finally {
    rmSync(FAKE_ROOT, { recursive: true, force: true });
    dropIfEmpty(GATE_SCRATCH);
  }

  const byName = Object.fromEntries(runs.map((r) => [r.name, r.run]));
  assert.equal(
    byName.clean.status,
    0,
    `gate 在干净假根上也失败 = 自检无效（投毒永远「通过」）：\n${byName.clean.stdout}${byName.clean.stderr}`,
  );
  assert.match(byName.clean.stdout, /占位符 3 处/, `干净假根没跑到 3 处标记：\n${byName.clean.stdout}`);
  assert.notEqual(byName.dropReference.status, 0, "gate 漏掉了 reference 镜像文件被删（get_fabric_doc_full 会退回 Not Found）");
  assert.match(byName.dropReference.stderr, /ModItems\.java/, `删镜像件未被点名：\n${byName.dropReference.stderr}`);
  assert.notEqual(byName.tamperJson.status, 0, "gate 漏掉了镜像文件字节漂移（provenance 形同虚设）");
  assert.match(byName.tamperJson.stderr, /tater\.json/, `字节漂移未被点名：\n${byName.tamperJson.stderr}`);
  assert.notEqual(byName.dropProcessedMarker.status, 0, "gate 漏掉了 processed 相对 raw 少一个占位符（加工吞了标记）");
  assert.match(byName.dropProcessedMarker.stderr, /占位符数不等/, `吞标记未被点名：\n${byName.dropProcessedMarker.stderr}`);
  // D 腿两枚：必须**逐字**点名被投的那个目标 —— 只断言「非 0」是形状断言，换个桶也能红，
  // 抓不到「报错了，但报的不是它」（2026-09-26 用户裁定「投毒要逐字」，见 CONTRIBUTING L73(b)）。
  assert.notEqual(
    byName.angleTargetMissing.status,
    0,
    `D1 漏掉了「<<< 目标没落盘」——模型会读到 Not Found + 本机绝对路径：\n${byName.angleTargetMissing.stdout}${byName.angleTargetMissing.stderr}`,
  );
  assert.match(
    byName.angleTargetMissing.stderr,
    /NopeInjected\.java/,
    `D1 红了但没逐字点名缺失目标：\n${byName.angleTargetMissing.stderr}`,
  );
  assert.notEqual(
    byName.emptyExpansionNew.status,
    0,
    `D3 漏掉了「基线外的新空展开」——region 被上游改名 / 镜像换件的信号：\n${byName.emptyExpansionNew.stdout}${byName.emptyExpansionNew.stderr}`,
  );
  assert.match(
    byName.emptyExpansionNew.stderr,
    /transcludeWith=:::9/,
    `D3 红了但没逐字点名新空展开：\n${byName.emptyExpansionNew.stderr}`,
  );
  console.log(
    `  assert-fabric-transcludes 自检: 干净=0 / 删镜像=${byName.dropReference.status} / 字节漂移=${byName.tamperJson.status}` +
      ` / 吞标记=${byName.dropProcessedMarker.status} / 角度目标缺失=${byName.angleTargetMissing.status}` +
      ` / 新空展开=${byName.emptyExpansionNew.status}`,
  );
}

/**
 * §S3 数据链上游：verifiedApi 包名归属 / catalog 白名单正则 / 缓存版本键 / 侧栏常量。
 *
 * 背景（审查 F94·F91·F58·F59·F97）：`library-catalog.ts` 的 verifiedApi 是「哪个库有哪些包」的
 * 唯一权威，但它由 `batch-decompile → merge-verified-api → build-api-summaries` 三跳生成，每一跳
 * 坏掉都不报错：
 *  - merge 把 JiJ 内嵌库的包根写进宿主条目（实测 14 条目 50 处 `net.darkhax.bookshelf`），下游
 *    `search_mod_code` / 库 Skill 会照着别人的包名生成 import；
 *  - 解不出 modId 的行坍缩进 `unknown-mod`，冒领别的库目录树；
 *  - build-api-summaries 取白名单的正则写成裸 `packages:` 而 catalog 实际是带引号的 `"packages":`
 *    → 命中 0 处，白名单恒空 = 完全不过滤，摘要 `packages` 恒空；
 *  - 缓存叶子目录名自 S2 起带 `-<sha512 前 12 hex>`，直接当版本键会把哈希泄漏成「版本号」。
 * 四类都是「静默变空 / 变脏」，所以这里跑真脚本、建假根、并逐条投毒证明断言能失败。
 *
 * 归属规则的口径偏离（已在销账册登记）：故事原文写「包名必须以本条目 modId 开头」，字面实现会否掉
 * 1829 处里的 1695 处（MC 包根是作者命名空间，`net.darkhax.bookshelf` 也不以 `bookshelf` 开头）。
 * 生效规则改为：段级自有（modId 作为路径的一段）+ 只拒「命中他方已证实包根」的包。
 */
{
  const SCRIPTS = fileURLToPath(new URL("../scripts", import.meta.url));
  const MERGE_SRC = jpath(SCRIPTS, "merge-verified-api.mjs");
  const BAS_SRC = jpath(SCRIPTS, "build-api-summaries.mjs");
  const S3 = jpath(GATE_SCRATCH, "s3-data-chain");
  const s3w = (p, s) => {
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, s, "utf8");
  };

  // verifiedApi 内层键必须带引号：产物由 JSON.stringify 生成，而「带引号」正是 F91 死正则的成因
  const MERGE_CATALOG = `export const LIBRARY_CATALOG = [
  {
    id: "authored/lib-bookshelf",
    modIds: ["bookshelf"],
    modrinthSlug: "bookshelf",
    verifiedApi: {
      "1.20.1/forge": {
        "verifiedAt": "2026-08",
        "packages": ["net.darkhax.bookshelf"],
        "entrypoints": ["net.darkhax.bookshelf.Bookshelf"],
        "notes": "自动反编译提取",
      },
    },
  },
  {
    id: "authored/lib-caelus",
    modIds: ["caelus"],
    modrinthSlug: "caelus",
    verifiedApi: {
      "1.20.1/forge": {
        "verifiedAt": "2026-08",
        "packages": ["top.theillusivec4.caelus"],
        "entrypoints": ["top.theillusivec4.caelus.PluginCaelus"],
        "notes": "自动反编译提取",
      },
      "1.19.2/forge": {
        "verifiedAt": "2026-08",
        "packages": ["net.darkhax.bookshelf"],
        "entrypoints": [],
        "notes": "自动反编译提取",
      },
    },
  },
  {
    id: "authored/lib-trinkets",
    modIds: ["trinkets"],
    modrinthSlug: "trinkets",
    verifiedApi: {
      "1.20.1/fabric": {
        "verifiedAt": "2026-08",
        "packages": ["dev.emi.trinkets"],
        "entrypoints": [],
        "notes": "自动反编译提取",
      },
    },
  },
];
`;
  const MERGE_ROWS = [
    // 自有包 + 键已存在且现值干净 → 不给 --force 就必须跳过（不得改写别人的历史核实值）
    { status: "success", modId: "caelus", slug: "caelus", gameVersion: "1.20.1", loader: "forge", packages: ["top.theillusivec4.caelus"] },
    // 自有包 + 键已存在但现值是外来包 → 无需 --force 也应自愈
    { status: "success", modId: "caelus", slug: "caelus", gameVersion: "1.19.2", loader: "forge", packages: ["com.illusivesoulworks.caelus"] },
    // 外来包（net.darkhax.bookshelf 已由 bookshelf 条目证实）→ 整行拒绝
    { status: "success", modId: "caelus", slug: "caelus", gameVersion: "1.20.4", loader: "neoforge", packages: ["net.darkhax.bookshelf"] },
    // 段级自有：dev.emi.trinkets 里含他方 modId `emi`，但本条目 modId `trinkets` 也是段 → 必须放行
    { status: "success", modId: "trinkets", slug: "trinkets", gameVersion: "1.20.4", loader: "fabric", packages: ["dev.emi.trinkets"] },
    // 凭证来源条目自身（冷启动时 catalog 已空，靠这行登记包根归属）
    { status: "success", modId: "bookshelf", slug: "bookshelf", gameVersion: "1.20.4", loader: "forge", packages: ["net.darkhax.bookshelf"] },
    // 身份不可解的两种形态：不得坍缩进 unknown-mod 去冒领 caelus 的树
    { status: "success", modId: null, slug: "caelus", gameVersion: "1.21.1", loader: "neoforge", packages: ["top.theillusivec4.caelus"] },
    { status: "success", modId: "unknown-mod", slug: "caelus", gameVersion: "1.21.1", loader: "fabric", packages: ["top.theillusivec4.caelus"] },
  ];
  const rowsJsonl = (rows) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
  /** 写盘后按条目切片（verifiedApi 内不得有注释：merge 的 parseVa 不认注释，整块会判成无法解析） */
  const entryBlock = (text, id) => {
    const at = text.indexOf(`id: "${id}"`);
    if (at < 0) return "";
    const next = text.indexOf('id: "', at + 1);
    return text.slice(at, next < 0 ? text.length : next);
  };
  const runMerge = (script, input, catalog, extra = []) => {
    const r = spawnSync(process.execPath, [script, "--input", input, "--catalog", catalog, ...extra], {
      encoding: "utf8",
      cwd: SCRIPTS,
      windowsHide: true,
    });
    assert.equal(r.status, 0, `merge-verified-api 退出码 ${r.status}\n${r.stdout}\n${r.stderr}`);
    return r.stdout;
  };

  try {
    /* ── 1. 归属拒绝 + 身份拒绝 + 双跑幂等 ───────────────────────────── */
    const dir = jpath(S3, "merge");
    const catalog = jpath(dir, "catalog.ts");
    const input = jpath(dir, "rows.jsonl");
    s3w(catalog, MERGE_CATALOG);
    s3w(input, rowsJsonl(MERGE_ROWS));

    const dry = runMerge(MERGE_SRC, input, catalog);
    assert.equal(readFileSync(catalog, "utf8"), MERGE_CATALOG, "默认 dry-run 却改了 catalog（写面失控）");
    assert.match(dry, /包名归属拒绝：1 个条目/, `dry-run 未报出归属拒绝：\n${dry}`);
    assert.match(dry, /authored\/lib-caelus：外来包 net\.darkhax\.bookshelf/, `拒绝未点名外来包：\n${dry}`);
    assert.match(dry, /身份不可解 2/, `两条无身份行未计入：\n${dry}`);
    assert.doesNotMatch(dry, /已写入/, `dry-run 声称写盘：\n${dry}`);

    const first = runMerge(MERGE_SRC, input, catalog, ["--write"]);
    assert.match(first, /已写入/, `--write 未落盘：\n${first}`);
    const after = readFileSync(catalog, "utf8");
    const caelus = entryBlock(after, "authored/lib-caelus");
    assert.ok(caelus, "caelus 条目在写盘后消失");
    assert.doesNotMatch(caelus, /net\.darkhax\.bookshelf/, `caelus 仍持有 bookshelf 的包根：\n${caelus}`);
    assert.match(caelus, /"1\.19\.2\/forge"[\s\S]{0,200}com\.illusivesoulworks\.caelus/, "被污染的现值键未自愈");
    assert.match(caelus, /"1\.20\.1\/forge"[\s\S]{0,200}top\.theillusivec4\.caelus/, "干净现值键被改写");
    assert.doesNotMatch(caelus, /"1\.20\.4\/neoforge"/, "被拒绝的外来包行仍写成了新键");
    assert.match(entryBlock(after, "authored/lib-trinkets"), /dev\.emi\.trinkets/, "段级自有包被误拒（dev.emi.trinkets）");
    // 正向对照：bookshelf 自己的包根必须还在，否则「caelus 干净」可以靠清空全表蒙过去
    assert.match(entryBlock(after, "authored/lib-bookshelf"), /net\.darkhax\.bookshelf/, "bookshelf 自有包根被误删");

    const second = runMerge(MERGE_SRC, input, catalog, ["--write"]);
    assert.match(second, /无变更，未写盘/, `同一份 JSONL 重跑不幂等：\n${second}`);
    assert.equal(readFileSync(catalog, "utf8"), after, "重跑改动了 catalog 字节");

    /* ── 2. 冷启动：catalog 现值清空后，凭证只能来自本轮输入 ─────────── */
    const cold = jpath(S3, "merge-cold");
    const stripped = MERGE_CATALOG.replace(/"packages": \[[^\]]*\]/g, '"packages": []');
    assert.notEqual(stripped, MERGE_CATALOG, "冷启动假 catalog 没构造出来（packages 键写法已变）");
    const coldCatalog = jpath(cold, "catalog.ts");
    s3w(coldCatalog, stripped);
    s3w(jpath(cold, "rows.jsonl"), rowsJsonl(MERGE_ROWS));
    const coldOut = runMerge(MERGE_SRC, jpath(cold, "rows.jsonl"), coldCatalog, ["--write"]);
    assert.match(coldOut, /包名归属拒绝：1 个条目/, `catalog 清空后不再拒外来包（凭证表未随输入冷启动）：\n${coldOut}`);
    assert.doesNotMatch(
      entryBlock(readFileSync(coldCatalog, "utf8"), "authored/lib-caelus"),
      /net\.darkhax\.bookshelf/,
      "冷启动下 bookshelf 包根仍冒领进 caelus",
    );

    /* ── 3. 投毒：关掉归属检查，上面那组断言必须失败 ────────────────── */
    const poisonedDir = jpath(S3, "merge-poison");
    const shippedMerge = readFileSync(MERGE_SRC, "utf8");
    const poisoned = shippedMerge.replace(
      "  const foreign = foreignPackages(entry, pkgs, rootOwners);",
      "  const foreign = []; // 投毒：关掉包名归属检查",
    );
    assert.ok(poisoned !== shippedMerge, "merge 投毒锚点未命中，脚本写法已变 → 本自检需同步");
    const poisonScript = jpath(poisonedDir, "merge.poisoned.mjs");
    const poisonCatalog = jpath(poisonedDir, "catalog.ts");
    s3w(poisonScript, poisoned);
    s3w(poisonCatalog, MERGE_CATALOG);
    s3w(jpath(poisonedDir, "rows.jsonl"), rowsJsonl(MERGE_ROWS));
    const pr = runMerge(poisonScript, jpath(poisonedDir, "rows.jsonl"), poisonCatalog, ["--write"]);
    assert.doesNotMatch(pr, /包名归属拒绝/, "投毒后仍报拒绝 = 拒绝断言不是靠这段输出成立的");
    assert.match(
      entryBlock(readFileSync(poisonCatalog, "utf8"), "authored/lib-caelus"),
      /net\.darkhax\.bookshelf/,
      "投毒后外来包没写进 caelus → 「caelus 不含 bookshelf」那条断言是摆设",
    );

    /* ── 4. build-api-summaries：假仓库根 + 版本键 + catalog 白名单正则 ─ */
    const BAS_CATALOG = `export const LIBRARY_CATALOG = [
  {
    id: "authored/lib-caelus",
    modIds: ["caelus"],
    modrinthSlug: "caelus",
    role: "api",
    verifiedApi: {
      "1.20.1/forge": {
        "verifiedAt": "2026-08",
        "packages": ["top.theillusivec4.caelus"],
        "entrypoints": [],
        "notes": "自动反编译提取",
      },
    },
  },
];
`;
    const JAVA_OWN = `package top.theillusivec4.caelus;

public class PluginCaelus {
  public static final String MODID = "caelus";

  public void commonSetup(String s) {}
}
`;
    const JAVA_FOREIGN = `package com.other.lib;

public class ForeignHelper {
  public int compute(int a) {
    return a;
  }
}
`;
    /** 脚本副本放 <root>/scripts/ ⇒ 它的 ROOT 推导正好落在这棵假仓库根上 */
    const buildBasRoot = (name, mutate) => {
      const root = jpath(S3, name);
      rmSync(root, { recursive: true, force: true });
      const shipped = readFileSync(BAS_SRC, "utf8");
      const src = mutate ? mutate(shipped) : shipped;
      if (mutate) assert.notEqual(src, shipped, `${name}: 投毒锚点未命中，脚本写法已变 → 本自检需同步`);
      s3w(jpath(root, "scripts", "build-api-summaries.mjs"), src);
      s3w(jpath(root, "mcp-server", "src", "diagnostics", "library-catalog.ts"), BAS_CATALOG);
      const lib = jpath(root, "cache-s1", "decompiled-mods", "caelus");
      // 叶子 A：目录名带 sha 后缀段 + meta 里有权威版本号；内含一个白名单外的外来包
      s3w(
        jpath(lib, "1.20.1-aaaaaaaaaaaa", ".mc-skill-decompiled.json"),
        JSON.stringify({ version: "3.2.0", jarName: "caelus-1.20.1-3.2.0.jar" }),
      );
      s3w(jpath(lib, "1.20.1-aaaaaaaaaaaa", "top/theillusivec4/caelus/PluginCaelus.java"), JAVA_OWN);
      s3w(jpath(lib, "1.20.1-aaaaaaaaaaaa", "com/other/lib/ForeignHelper.java"), JAVA_FOREIGN);
      // 叶子 B：无 meta → 只能退回「剥掉尾部 12 hex」
      s3w(jpath(lib, "1.20.1-bbbbbbbbbbbb", "top/theillusivec4/caelus/PluginCaelus.java"), JAVA_OWN);
      return { root, script: jpath(root, "scripts", "build-api-summaries.mjs"), out: jpath(root, "out") };
    };
    const runBas = ({ root, script, out }) => {
      // MC_SKILL_CACHE 也指进假根：否则脚本会读真缓存里的 verified-api-all.jsonl，测的就不是这块摊位
      const env = { ...process.env, MC_SKILL_CACHE: jpath(root, "unused-cache") };
      const r = spawnSync(process.execPath, [script, "--only", "caelus", "--cache", jpath(root, "cache-s1"), "--out", out, "--write"], {
        encoding: "utf8",
        cwd: SCRIPTS,
        env,
        windowsHide: true,
      });
      assert.equal(r.status, 0, `build-api-summaries 退出码 ${r.status}\n${r.stdout}\n${r.stderr}`);
      const p = jpath(out, "caelus.json");
      assert.ok(existsSync(p), `摘要产物未生成：\n${r.stdout}`);
      return JSON.parse(readFileSync(p, "utf8"));
    };

    const clean = runBas(buildBasRoot("bas-clean", null));
    const keys = Object.keys(clean.versions);
    assert.deepEqual(keys, ["3.2.0", "1.20.1"], `版本键不对：${JSON.stringify(keys)}`);
    assert.ok(!keys.some((k) => /-[0-9a-f]{12}$/.test(k)), `版本键混进缓存叶子名（sha 后缀泄漏成版本号）：${JSON.stringify(keys)}`);
    assert.deepEqual(clean.versions["3.2.0"].packages, ["top.theillusivec4.caelus"], "自有包没记进 packages（摘要登记的是实测包）");
    assert.ok(
      clean.versions["3.2.0"].classes.includes("top.theillusivec4.caelus.PluginCaelus"),
      `自有包类未收进摘要：${JSON.stringify(clean.versions["3.2.0"].classes)}`,
    );
    assert.ok(
      !clean.versions["3.2.0"].classes.some((c) => c.startsWith("com.other.lib.")),
      "白名单没过滤外来包（prefixes 为空 = 全收）",
    );

    const poisonRegex = runBas(
      buildBasRoot("bas-poison-regex", (s) => s.replace('/["\']?packages["\']?\\s*:\\s*\\[([^\\]]*)\\]/g', "/packages:\\s*\\[([^\\]]*)\\]/g")),
    );
    // packages 自 S5 起记「树里实测到的包」，不再回写声明白名单 ⇒ 白名单变哑的表现由「外来包漏进来」证明
    assert.ok(
      poisonRegex.versions["3.2.0"].packages.some((p) => p === "com.other.lib" || p.startsWith("com.other.lib.")),
      `投毒（退回旧死正则）后白名单失效却没体现在 packages 上：${JSON.stringify(poisonRegex.versions["3.2.0"].packages)}`,
    );
    assert.ok(
      poisonRegex.versions["3.2.0"].classes.some((c) => c.startsWith("com.other.lib.")),
      "投毒后白名单仍在过滤 → classes 那条断言不靠它成立",
    );
    const poisonKey = runBas(
      buildBasRoot("bas-poison-key", (s) => {
        // 锚点随归属层改写同步（2026-09-15）：`versionKeyOf` → `versionKeysOf`（返回数组 + 多版本署名），
        // meta 权威版本号由「直接 return」改为「赋给 metaVersion」，兜底剥 12 hex 挪进三元表达式。
        // 锚点各带自己的存在性断言 ⇒ 脚本再改写法会在这里点名，不会再静默失效。
        const A_META = "if (typeof meta?.version === 'string' && meta.version) metaVersion = meta.version;";
        const A_FALLBACK = ": [dirName.replace(/-[0-9a-f]{12}$/, '')];";
        assert.ok(s.includes(A_META), "versionKeysOf 投毒锚点①（meta 里的权威版本号）未命中，脚本写法已变");
        assert.ok(s.includes(A_FALLBACK), "versionKeysOf 投毒锚点②（兜底剥 12 hex）未命中，脚本写法已变");
        const t = s
          .replace(A_META, "  // 投毒：忽略 meta 里的权威版本号")
          .replace(A_FALLBACK, ": [dirName];");
        assert.notEqual(t, s, "versionKeysOf 投毒未生效");
        return t;
      }),
    );
    assert.ok(
      Object.keys(poisonKey.versions).some((k) => /-[0-9a-f]{12}$/.test(k)),
      `投毒（版本键直接用叶子名）后仍无哈希后缀键 → 该断言是摆设：${JSON.stringify(Object.keys(poisonKey.versions))}`,
    );

    /* ── 5. 侧栏常量：反编译侧包名启发式 + manifest sha 字段 ─────────── */
    const bdSrc = readFileSync(jpath(SCRIPTS, "batch-decompile.mjs"), "utf8");
    const grabSet = (name) => {
      const m = new RegExp(`const ${name} = new Set\\((\\[[^)]*\\])\\)`).exec(bdSrc);
      assert.ok(m, `未能从 batch-decompile.mjs 取出 ${name}，写法已变`);
      return new Set(JSON.parse(m[1]));
    };
    const RESOURCE_DIRS = grabSet("RESOURCE_DIRS");
    const GENERIC_TLDS = grabSet("GENERIC_TLDS");
    for (const d of ["META-INF", "assets", "data", "licenses", "coremods", "asm", "profiles"]) {
      assert.ok(RESOURCE_DIRS.has(d), `RESOURCE_DIRS 缺 ${d}（catalog 实测 30 行把目录名当包名）`);
    }
    for (const tld of ["fi", "eu", "team", "me", "software"]) {
      assert.ok(GENERIC_TLDS.has(tld), `GENERIC_TLDS 缺 ${tld}（非通用 TLD 只取 2 段 = 包名被截断）`);
    }
    assert.ok(GENERIC_TLDS.has("top"), "top 域（top.theillusivec4.*）必须按 3 段取，否则只剩 `top.xxx`");

    const lmSrc = readFileSync(jpath(SCRIPTS, "build-lib-manifest.mjs"), "utf8");
    const shaLit = /const SHA512_RE = \/([\s\S]*?)\/([a-z]*);/.exec(lmSrc);
    assert.ok(shaLit, "未能从 build-lib-manifest.mjs 取出 SHA512_RE，写法已变");
    const shaRe = new RegExp(shaLit[1], shaLit[2]);
    assert.ok(shaRe.test("a".repeat(128)), "128 位十六进制必须算 sha512");
    assert.ok(!shaRe.test("a".repeat(64)), "sha256 长度不得混进 sha512 字段（F97 字段错位：下游按 sha512 校验必失败）");
    assert.ok(!shaRe.test("a".repeat(129)), "超长不得算 sha512");
    assert.ok(!shaRe.test("z".repeat(128)), "非十六进制不得算 sha512");

    /* ── 6. validate-rules-against-cache 判定子句（取源码真函数体）───── */
    const vracSrc = readFileSync(jpath(SCRIPTS, "validate-rules-against-cache.mjs"), "utf8");
    const fnStart = vracSrc.indexOf("function looksLikeGradlePluginId(fqcn) {");
    assert.ok(fnStart >= 0, "未能定位 looksLikeGradlePluginId，写法已变");
    let braceDepth = 0;
    let fnEnd = -1;
    for (let i = fnStart + "function looksLikeGradlePluginId(fqcn)".length; i < vracSrc.length; i++) {
      if (vracSrc[i] === "{") braceDepth++;
      else if (vracSrc[i] === "}") {
        braceDepth--;
        if (braceDepth === 0) {
          fnEnd = i + 1;
          break;
        }
      }
    }
    assert.ok(fnEnd > 0, "looksLikeGradlePluginId 大括号未配平，取不出函数体");
    const pluginLastLit = /const PLUGIN_ID_LAST = \/([\s\S]*?)\/([a-z]*);/.exec(vracSrc);
    assert.ok(pluginLastLit, "未能取出 PLUGIN_ID_LAST，写法已变");
    const looksLike = new Function(
      "PLUGIN_ID_LAST",
      `${vracSrc.slice(fnStart, fnEnd)}
       return looksLikeGradlePluginId;`,
    )(new RegExp(pluginLastLit[1], pluginLastLit[2]));
    // 必须跳过：Gradle 插件命名空间与小写尾段（包路径 / 方法引用）。前两条是旧子句实测漏判的假 issue 源
    for (const n of [
      "net.minecraftforge", // 末段 14 字符 >12 → 旧子句去核对它，forge/1.20.1 一条假 fqcn_not_in_cache
      "net.minecraftforge.gradle.liteloader",
      "net.fabricmc.fabric",
      "org.quiltmc.qsl",
      "net.fabricmc.fabric.api.client.keymapping.v1.KeyMappingHelper.registerKeyMapping",
      "net.neoforged.moddev",
    ]) {
      assert.ok(looksLike(n), `应跳过（不是类）却去核对：${n}`);
    }
    // 必须保留牙齿：真类名不得被顺手跳过
    for (const n of [
      "net.neoforged.neoforge.network.PayloadRegistrar",
      "net.minecraftforge.common.MinecraftForge",
      "net.fabricmc.fabric.api.itemgroup.v1.ItemGroupEvents",
    ]) {
      assert.ok(!looksLike(n), `真类名被当成插件 id 跳过 → 子句已失去牙齿：${n}`);
    }

    /* ── 7. extractPackages：不可读目录必须 throw（F97 第三处吞异常）────── */
    // processJar 只把 throw 折叠成 status:"failed"；返回 [] 会写成 status:"success" + packages:[] 的行，
    // 而 --resume 对 success/failed 一律跳过（batch-decompile.mjs:208）⇒ 一次 I/O 抖动永久固化成脏数据。
    const grabFn = (src, header) => {
      const start = src.indexOf(header);
      assert.ok(start >= 0, `未能定位 ${header}，脚本写法已变`);
      let depth = 0;
      for (let i = start + header.length; i < src.length; i++) {
        if (src[i] === "{") depth++;
        else if (src[i] === "}") {
          depth--;
          if (depth === 0) return src.slice(start, i + 1);
        }
      }
      assert.fail(`${header} 大括号未配平，取不出函数体`);
    };
    const pkgSegLit = /const PKG_SEG = \/([\s\S]*?)\/([a-z]*);/.exec(bdSrc);
    assert.ok(pkgSegLit, "未能取出 PKG_SEG，写法已变");
    const extractBody = [
      grabFn(bdSrc, "function collectPackage(outputDir, tld, depth)"),
      grabFn(bdSrc, "function extractPackages(outputDir)"),
    ].join("\n");
    assert.ok(
      extractBody.includes("throw new Error(`读取反编译产物目录失败"),
      "extractPackages 已不 throw，不可读目录会被写成 packages:[] 的 success 行（F97 回归）",
    );
    const mkExtract = (body) => {
      let tree = new Map();
      let broken = new Set();
      const fn = new Function(
        "existsSync", "readdirSync", "join", "RESOURCE_DIRS", "GENERIC_TLDS", "PKG_SEG",
        `${body}
         return extractPackages;`,
      )(
        (p) => tree.has(p),
        (p) => {
          if (broken.has(p)) throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
          assert.ok(tree.has(p), `桩 FS 未登记该目录：${p}`);
          return tree.get(p).map((e) => ({ name: e.name, isDirectory: () => e.dir }));
        },
        (...segs) => segs.join("/").replace(/\/{2,}/g, "/"),
        RESOURCE_DIRS,
        GENERIC_TLDS,
        new RegExp(pkgSegLit[1], pkgSegLit[2]),
      );
      return { fn, set: (t, b) => { tree = t; broken = b; } };
    };
    const okTree = new Map([
      ["/out", [{ name: "net", dir: true }, { name: "top", dir: true }, { name: "gg", dir: true }, { name: "licenses", dir: true }, { name: "fabric.mod.json", dir: false }]],
      ["/out/net", [{ name: "darkhax", dir: true }]],
      ["/out/net/darkhax", [{ name: "bookshelf", dir: true }]],
      ["/out/top", [{ name: "theillusivec4", dir: true }]],
      ["/out/top/theillusivec4", [{ name: "caelus", dir: true }]],
      ["/out/gg", [{ name: "masters", dir: true }]],
      ["/out/gg/masters", [{ name: "gamemodes", dir: true }]],
      ["/out/licenses", []],
    ]);
    const harness = mkExtract(extractBody);
    harness.set(okTree, new Set());
    // 正常路径没被改坏：侧栏目录/文件照样跳过；GENERIC_TLDS 内的 tld 取 3 段，不在表内的只取 2 段
    // ——`gg.masters`（真包是 gg.masters.gamemodes）就是 README 那句「packages 是启发式截断」的实证。
    assert.deepEqual(
      harness.fn("/out"),
      ["gg.masters", "net.darkhax.bookshelf", "top.theillusivec4.caelus"],
      "extractPackages 正常路径结果变了（侧栏过滤或段数口径）",
    );
    harness.set(new Map(), new Set(["/out"]));
    assert.deepEqual(harness.fn("/out"), [], "目录不存在时应返回 []，不是 throw");
    harness.set(okTree, new Set(["/out"]));
    assert.throws(
      () => harness.fn("/out"),
      (err) => /读取反编译产物目录失败/.test(err.message) && err.message.includes("/out"),
      "不可读目录必须 throw 且消息点名目录（否则落进 failed 行的 error 无从定位）",
    );
    const poisonedExtract = extractBody.replace(
      /try \{ dirs = readdirSync\(outputDir, \{ withFileTypes: true \}\); \} catch \(err\) \{[\s\S]*?\n  \}/,
      "try { dirs = readdirSync(outputDir, { withFileTypes: true }); } catch { return []; }",
    );
    assert.ok(
      poisonedExtract !== extractBody && /catch \{ return \[\]; \}/.test(poisonedExtract),
      "投毒锚点未命中，脚本写法已变（该断言是摆设）",
    );
    const poisonedHarness = mkExtract(poisonedExtract);
    poisonedHarness.set(okTree, new Set(["/out"]));
    assert.deepEqual(
      poisonedHarness.fn("/out"),
      [],
      "投毒（改回吞成 []）后仍 throw → 上面那条不可读断言是摆设",
    );

    console.log(
      "  §S3 数据链: merge 拒绝 1 条目+身份 2 行+双跑幂等 / 冷启动仍拒 / 投毒(关归属检查)可失败；" +
        "bas 版本键 3.2.0+1.20.1 无哈希后缀 / 白名单正则两记投毒可失败；侧栏常量与判定子句实证；" +
        "extractPackages 不可读 throw（投毒回吞 [] 可失败）",
    );
  } finally {
    rmSync(S3, { recursive: true, force: true });
    assert.ok(!existsSync(S3), `§S3 摊位未收干净，残留：${S3}`);
    dropIfEmpty(GATE_SCRATCH);
  }
}

/**
 * §S4 · G1 库摘要身份与归属门：假根 + 八记投毒 + 真根台账复算。
 *
 * 这一门守的是「unknown-mod 坍缩 → 摘要冒领他方类 → catalog 冒领包名 → 模型照着别人的包名写 import」
 * 这条整链静默通道（F113 终裁：catalog 50 行外来包无一例外来自坍缩目录 —— 本门 A6 独立复算出同一批 50 行）。
 * S5 联网重建后端涨已归零：摘要侧冒领 385→0、unknown-mod 6→0，台账因此**留空但保留检查**，
 * 再冒领一个类即以「不在存量台账」红；catalog 侧剩 8 行（S5b 补取件后只剩 KfF 的无自身路径证据 jar，原 36 行（S5 未重建的库 + KfF 的 8 个 MOD_ID_UNKNOWN 键）
 * 逐行登记在 DEBT_CATALOG_FOREIGN，多一行少一行都红；36→8 由 S5b 完成，余 8 行待 prune 落地后清空。
 */
{
  const ANCHOR_S4 = "if (ownsPackage(e, p)) attestPackage(roots, e.id, p);";
  const GATE = fileURLToPath(new URL("./scripts/assert-lib-ownership.mjs", import.meta.url));
  const S4 = jpath(GATE_SCRATCH, "s4-lib-ownership");
  const w = (p, s) => {
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, s, "utf8");
  };
  const sum = (o) => JSON.stringify(o, null, 1);
  /** 自有类：root `net.darkhax.bookshelf` 含段 `bookshelf` ⇒ modIds:["bookshelf"] 段级自有 */
  const cleanSum = sum({
    slug: "bookshelf-lib",
    id: "authored/lib-bookshelf",
    modId: "bookshelf",
    source: { dirs: ["bookshelf/1.20.1"] },
    versions: { "1.20.1/forge": { classes: ["net.darkhax.bookshelf.Bookshelf", "net.darkhax.bookshelf.block.BlockBasicChest"] } },
  });
  /** 挂到 geckolib 条目（modIds:["geckolib"]）名下 ⇒ `net.darkhax.bookshelf` 非自有且被他条目凭证占有 = 冒领 */
  const foreignSum = (n) =>
    sum({
      slug: "geckolib",
      id: "authored/lib-geckolib",
      modId: "geckolib",
      source: { dirs: ["geckolib/1.19.1"] },
      versions: {
        "1.19.1/fabric": {
          classes: Array.from({ length: n }, (_, i) => `net.darkhax.bookshelf.cls.C${i}`),
        },
      },
    });
  const runGate = (env) =>
    spawnSync(process.execPath, [GATE], { env: { ...process.env, ...env }, encoding: "utf8", windowsHide: true });

  const cases = {
    clean: { "bookshelf-lib.json": cleanSum },
    foreignNewFile: { "poison-foreign.json": foreignSum(1) },
    foreignCountDrift: { "geckolib.json": foreignSum(1) },
    unjoined: { "no-such-lib.json": sum({ slug: "no-such", id: "authored/lib-nope", modId: "nope", source: { dirs: ["nope/1.20.1"] }, versions: { "1.20.1/forge": { classes: [] } } }) },
    unknownModDir: { "balm.json": sum({ slug: "balm", id: "authored/lib-balm", modId: "balm", source: { dirs: ["unknown-mod"] }, versions: { unknown: { classes: [] } } }) },
    sharedDir: {
      "balm.json": sum({ slug: "balm", id: "authored/lib-balm", modId: "balm", source: { dirs: ["caelus/1.20.1"] }, versions: { "1.20.1/forge": { classes: [] } } }),
      "bookshelf-lib.json": cleanSum.replace("bookshelf/1.20.1", "caelus/1.20.1"),
    },
  };
  const runs = {};
  try {
    for (const [name, fixtures] of Object.entries(cases)) {
      const root = jpath(S4, name);
      for (const [f, text] of Object.entries(fixtures)) w(jpath(root, "data", "lib-api-summaries", f), text);
      runs[name] = runGate({ MC_SKILL_LIB_OWN_TEST_ROOT: root });
      rmSync(root, { recursive: true, force: true });
    }
    // A5 锚点自证：把 writer 副本改名 / 抽掉凭证登记行，门必须报「writer 规则已变」而不是静默换规则
    const mergeSrc = readFileSync(jpath(import.meta.dirname, "..", "scripts", "merge-verified-api.mjs"), "utf8");
    const writerCases = {
      writerRenamed: mergeSrc.replace("function ownsPackage(entry, pkg)", "function ownsPackageX(entry, pkg)"),
      writerIndexLine: mergeSrc.replace(ANCHOR_S4, "attestPackage(roots, e.id, p);"),
    };
    assert.equal(writerCases.writerRenamed.includes("ownsPackageX"), true, "投毒锚点未命中：writer 写法已变");
    assert.equal(writerCases.writerIndexLine.includes(ANCHOR_S4), false, "投毒锚点未命中：凭证索引行写法已变");
    for (const [name, text] of Object.entries(writerCases)) {
      const p = jpath(S4, `${name}.mjs`);
      w(p, text);
      const root = jpath(S4, name);
      w(jpath(root, "data", "lib-api-summaries", "bookshelf-lib.json"), cleanSum);
      runs[name] = runGate({ MC_SKILL_LIB_OWN_TEST_ROOT: root, MC_SKILL_LIB_OWN_WRITER_SRC: p });
      rmSync(root, { recursive: true, force: true });
      rmSync(p, { force: true });
    }
    // A6 投毒：合成 catalog —— geckolib 条目冒领 bookshelf 已自有的包根（F113 的最后一跳）
    const catSrc = jpath(S4, "catalog-foreign.mjs");
    const fakeCatalog = [
      {
        id: "authored/lib-bookshelf",
        modIds: ["bookshelf"],
        modrinthSlug: "bookshelf-lib",
        verifiedApi: { "1.20.1/forge": { verifiedAt: "2026-09", packages: ["net.darkhax.bookshelf"], entrypoints: [] } },
      },
      {
        id: "authored/lib-geckolib",
        modIds: ["geckolib"],
        modrinthSlug: "geckolib",
        verifiedApi: { "1.20.1/forge": { verifiedAt: "2026-09", packages: ["net.darkhax.bookshelf"], entrypoints: [] } },
      },
    ];
    w(catSrc, `export const LIBRARY_CATALOG = ${JSON.stringify(fakeCatalog)};\n`);
    const cfRoot = jpath(S4, "catalogForeign");
    w(jpath(cfRoot, "data", "lib-api-summaries", "bookshelf-lib.json"), cleanSum);
    runs.catalogForeign = runGate({
      MC_SKILL_LIB_OWN_TEST_ROOT: cfRoot,
      MC_SKILL_LIB_OWN_CATALOG_SRC: catSrc,
    });
    rmSync(cfRoot, { recursive: true, force: true });
    rmSync(catSrc, { force: true });
    // 真数据根：台账层必须真的跑过（S5 清零后端涨即红）
    runs.realRoot = runGate({});
  } finally {
    rmSync(S4, { recursive: true, force: true });
    assert.ok(!existsSync(S4), `§S4-G1 摊位未收干净，残留：${S4}`);
    dropIfEmpty(GATE_SCRATCH);
  }

  assert.equal(runs.clean.status, 0, `G1 在干净假根上就红 = 投毒永远「通过」：\n${runs.clean.stdout}${runs.clean.stderr}`);
  assert.match(runs.clean.stdout, /冒领 0/, `干净假根没跑到零冒领：\n${runs.clean.stdout}`);
  const expect = (name, re, why) => {
    const r = runs[name];
    assert.notEqual(r.status, 0, `G1 漏掉「${name}」：${why}`);
    assert.match(r.stderr, re, `G1「${name}」红了但没点名（锚点 ${re}）：\n${r.stderr}`);
  };
  expect("foreignNewFile", /不在存量台账/, "新文件冒领他方类");
  expect("foreignCountDrift", /不在存量台账/, "S5 已把冒领台账排空 ⇒ 既有摘要文件再冒领一个类也必须红（零容忍）");
  expect("unjoined", /连不上 catalog 条目/, "摘要连不上条目 ⇒ 归属检查整体失效");
  expect("unknownModDir", /unknown-mod/, "非台账文件把产物落进 unknown-mod");
  expect("sharedDir", /被 2 个 slug 共用/, "同一棵反编译产物被两个 slug 冒领");
  expect("writerRenamed", /找不到 function ownsPackage/, "writer 归属规则改名后本门必须拒绝继续");
  expect("writerIndexLine", /凭证索引行/, "writer 凭证登记方式变了，索引构建失去同源保证");
  expect("catalogForeign", /catalog 冒领他方包根 1 行/, "catalog 条目冒领他方已证实包根 ⇒ 模型照它写 import（A6）");
  assert.equal(runs.realRoot.status, 0, `G1 真数据根必须绿（存量台账已钉死）：\n${runs.realRoot.stdout}${runs.realRoot.stderr}`);
  // 42 → 47 → 62 → 98 → 99（2026-09-16 第五/七次签字同步，非放松）：第二处机制独立钉仍保留硬值，
  // 与 `assert-lib-ownership.mjs` LEDGER.attestedRoots 同源。62→98 = 30 无树库重建批次的净 +362
  // verifiedApi 键；98→99 = 3 缺口库（libgui / server-translations / spruceui-obsidianui）补齐
  // 带出的 1 个新自有包根，全部 `ownsPackage` 自证（见该门 LEDGER 注释）。
  // 冒领 120 = pal.json 的**已登记存量**（DEBT_FOREIGN 点名 120 / DEBT_FOREIGN_ROOTS 点名真主
  // io.github.ladysnake → authored/lib-impersonate；纯 3 段根粒度问题，摘要本体归属无误）——
  // 本锚点钉两个事实：未登记冒领为 0（「台账已清空」）+ 登记存量恰为 120。
  assert.match(
    runs.realRoot.stdout,
    /冒领 120（台账已清空）[\s\S]*已证实包根 99[\s\S]*台账 checked/,
    `真根台账层没跑（G1 台账层必须真跑真根，且与 LEDGER 同源）：\n${runs.realRoot.stdout}`,
  );
  console.log(
    "  §S4 G1 归属门: 干净假根=0 / 真根=0（冒领 120 全部在册（pal 登记存量）· unknown-mod 0 · catalog 台账已清空 —— KfF 末 8 行由 merge-verified-api writer 侧剔除，非取件救回）；" +
      "投毒 新文件冒领·既有文件再冒领·连不上条目·unknown-mod·共用目录·writer 锚点×2 全红并点名",
  );
}

/**
 * §S4 · G2 解析器可用性门：假钉点根 + 八记投毒 + 真根复跑。
 *
 * 守的是「解析器解不出身份就兜个 unknown 写成 success 行」「不认识的语法整行丢掉不留痕迹」——
 * 两者都不报错，只有下游数据变脏（F113 的坍缩目录、依赖块蒸发后的假「无 MC 约束」）。
 * 本门的投毒面只能落在**源文笔钉**上（A 层行为取证打的是真 dist，改不动），
 * 所以每记投毒都拷一份源文件到 scratch 再改形；锚点未命中即当场断言失败，
 * 避免「源文件写法变了 → 投毒变成空操作 → 门假绿」。
 */
{
  const GATE = fileURLToPath(new URL("./scripts/assert-parser-availability.mjs", import.meta.url));
  const S4G2 = jpath(GATE_SCRATCH, "s4-parser-availability");
  const REPO = jpath(import.meta.dirname, "..");
  const PIN_RELS = [
    "scripts/batch-decompile.mjs",
    "mcp-server/src/decompile/services/toml-parse.ts",
    "mcp-server/src/decompile/services/mod-analyzer.ts",
    "mcp-server/src/decompile/services/mod-decompile.ts",
  ];
  const live = Object.fromEntries(
    PIN_RELS.map((relPath) => [relPath, readFileSync(jpath(REPO, ...relPath.split("/")), "utf8")]),
  );
  const MOD_ID_FALLBACK = 'modId: result.modId ?? meta.modId ?? "unknown",';
  const poison = (relPath, from, to, all = false) => {
    const src = live[relPath];
    const out = all ? src.split(from).join(to) : src.replace(from, to);
    assert.notEqual(out, src, `投毒锚点未命中（${relPath}）：${from} —— 写法已变，本记投毒是空操作`);
    return out;
  };
  const runGate = (env) =>
    spawnSync(process.execPath, [GATE], { env: { ...process.env, ...env }, encoding: "utf8", windowsHide: true });

  const cases = {
    clean: Object.fromEntries(PIN_RELS.map((p) => [p, live[p]])),
    unknownFallback: {
      ...Object.fromEntries(PIN_RELS.filter((p) => p !== PIN_RELS[0]).map((p) => [p, live[p]])),
      [PIN_RELS[0]]: (() => {
        const first = poison(PIN_RELS[0], "modId: idN.modId,", MOD_ID_FALLBACK);
        if (!first.includes("modId: idJ.modId,"))
          throw new Error("投毒锚点未命中（JiJ 行的 modId 赋值写法已变）");
        return first.replace("modId: idJ.modId,", MOD_ID_FALLBACK);
      })(),
    },
    requireModIdNeutered: {
      ...Object.fromEntries(PIN_RELS.filter((p) => p !== PIN_RELS[0]).map((p) => [p, live[p]])),
      [PIN_RELS[0]]: poison(PIN_RELS[0], "if (!identity.ok) {", "if (false) {"),
    },
    requireModIdLineDropped: {
      ...Object.fromEntries(PIN_RELS.filter((p) => p !== PIN_RELS[0]).map((p) => [p, live[p]])),
      [PIN_RELS[0]]: poison(
        PIN_RELS[0],
        ": requireModId(state, result.modId ?? meta.modId, jarPath,",
        ": result.modId, jarPath,",
      ),
    },
    evidenceRowDropped: {
      ...Object.fromEntries(PIN_RELS.filter((p) => p !== PIN_RELS[0]).map((p) => [p, live[p]])),
      [PIN_RELS[0]]: poison(PIN_RELS[0], "modIdEvidence: outcome.modIdEvidence,", "/* 证据链断开 */"),
    },
    externalEvidenceUnconfirmed: {
      ...Object.fromEntries(PIN_RELS.filter((p) => p !== PIN_RELS[3]).map((p) => [p, live[p]])),
      [PIN_RELS[3]]: poison(
        PIN_RELS[3],
        "if (ext.ok && packagesOwnModId(namesOf(), ext.modId)) externalId =",
        "if (ext.ok) externalId =",
      ),
    },
    inlineSilentDrop: {
      ...Object.fromEntries(PIN_RELS.filter((p) => p !== PIN_RELS[1]).map((p) => [p, live[p]])),
      [PIN_RELS[1]]: poison(PIN_RELS[1], "inlineSkipped.push(", "void ("),
    },
    inlineNotReturned: {
      ...Object.fromEntries(PIN_RELS.filter((p) => p !== PIN_RELS[1]).map((p) => [p, live[p]])),
      [PIN_RELS[1]]: poison(PIN_RELS[1], "return { sections, inlineSkipped };", "return { sections };"),
    },
    analyzerMutesWarning: {
      ...Object.fromEntries(PIN_RELS.filter((p) => p !== PIN_RELS[2]).map((p) => [p, live[p]])),
      [PIN_RELS[2]]: poison(PIN_RELS[2], "行内联表（本解析器不支持，已跳过）", "内联表"),
    },
    analyzerGuardGone: {
      ...Object.fromEntries(PIN_RELS.filter((p) => p !== PIN_RELS[2]).map((p) => [p, live[p]])),
      [PIN_RELS[2]]: poison(PIN_RELS[2], "if (toml.inlineSkipped.length) {", "if (0) {"),
    },
    argsGuardRegressed: {
      ...Object.fromEntries(PIN_RELS.filter((p) => p !== PIN_RELS[3]).map((p) => [p, live[p]])),
      [PIN_RELS[3]]: poison(PIN_RELS[3], "if (!args?.jarPath) {", "if (!args.jarPath) {"),
    },
    missingPin: Object.fromEntries(PIN_RELS.slice(1).map((p) => [p, live[p]])),
  };

  const runs = {};
  try {
    for (const [name, files] of Object.entries(cases)) {
      const root = jpath(S4G2, name);
      for (const [relPath, text] of Object.entries(files)) {
        const p = jpath(root, ...relPath.split("/"));
        mkdirSync(dirname(p), { recursive: true });
        writeFileSync(p, text, "utf8");
      }
      runs[name] = runGate({ MC_SKILL_PARSER_TEST_ROOT: root });
      rmSync(root, { recursive: true, force: true });
    }
    runs.realRoot = runGate({});
  } finally {
    rmSync(S4G2, { recursive: true, force: true });
    assert.ok(!existsSync(S4G2), `§S4-G2 摊位未收干净，残留：${S4G2}`);
    dropIfEmpty(GATE_SCRATCH);
  }

  assert.equal(
    runs.clean.status,
    0,
    `G2 在干净假钉点根上就红 = 投毒永远「通过」：\n${runs.clean.stdout}${runs.clean.stderr}`,
  );
  assert.match(runs.clean.stdout, /13 个 jar 夹具/, `假根上 A 层行为取证没跑（夹具层被跳过 ⇒ 绿是空的）：\n${runs.clean.stdout}`);
  const expect = (name, re, why) => {
    const r = runs[name];
    assert.notEqual(r.status, 0, `G2 漏掉「${name}」：${why}`);
    assert.match(r.stderr, re, `G2「${name}」红了但没点名（锚点 ${re}）：\n${r.stderr}`);
  };
  expect("unknownFallback", /仍用 `\?\? "unknown"` 兜底/, "解不出身份的 modId 又写成 success 行（merge 照收 → 坍缩目录）");
  expect("requireModIdNeutered", /解析不出必须抛错/, "requireModId 被掏空成 `if (false)`，兜底值照旧落盘");
  expect("requireModIdLineDropped", /两种写法都计入/, "一条成功行不再走 requireModId（三元分支写法）→ 兜底 modId 复活");
  expect("evidenceRowDropped", /每条产出行必须记身份来源/, "产出行少记一处身份来源 → 外部证据用过无从追查");
  expect("externalEvidenceUnconfirmed", /必须由 jar 自身条目证实/, "外部证据不再由 jar 条目自证 → 调用方可给任意 jar 命名");
  expect("inlineSilentDrop", /内联表跳过必须记账/, "不认识的语法退回整行静默丢弃");
  expect("inlineNotReturned", /必须把账目返回给上层/, "账记了但没交出去，上层永远看到空账");
  expect("analyzerMutesWarning", /必须转成 warning/, "记了账却不报警 = 等于没记");
  expect("analyzerGuardGone", /必须在有跳过时消费 inlineSkipped/, "消费点被摘成 `if (0)`，警告永不落地");
  expect("argsGuardRegressed", /缺参守卫必须是可选链/, "漏传整个 args 会裸抛 TypeError，宿主只看到无诊断的内部错误");
  expect("missingPin", /钉点文件不存在/, "钉点文件改名/搬迁后门必须拒绝继续，而不是扫不到就当通过");
  assert.equal(runs.realRoot.status, 0, `G2 真根必须绿：\n${runs.realRoot.stdout}${runs.realRoot.stderr}`);
  assert.match(runs.realRoot.stdout, /身份 13\/13 唯一[\s\S]*死码扫描 mcp-server\/src/, `真根少跑了层：\n${runs.realRoot.stdout}`);
  console.log(
    "  §S4 G2 解析器门: 干净假根=0 / 真根=0（13 夹具 · 身份唯一 · 死码扫描已跑）；投毒 11 记全红并点名：" +
      "unknown 兜底·掏空 requireModId·成功行少一处 requireModId·证据行少记·外部证据摘掉 jar 自证·静默丢行·账目未返回·哑警告·摘守卫·裸 args 访问·钉点缺失",
  );
}

/**
 * §S4 · G3 语料保真门：假根 + 七记投毒 + 台账层可红 + 真根复算。
 *
 * 这一门守的是「检索侧照样 ok:true，但正文本身已经坏了」这条静默通道：
 * `<<<` 占位符没展开（读者侧半截）、上游混淆名漏进正文、加工吃掉 `Foo<...>` 泛型签名、
 * processed 重名让按名取页取错类、加工吞页。假根只跑 A 层规则，数字台账只跑真根。
 */
{
  const GATE = fileURLToPath(new URL("./scripts/assert-corpus-faithfulness.mjs", import.meta.url));
  const S4G3 = jpath(GATE_SCRATCH, "s4-corpus-faithfulness");
  const w = (p, s) => {
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, s, "utf8");
  };
  const PAGE = "# Title\n\nProse.\n\n```java\nList<ItemStack> items = new ArrayList<>();\n```\n";
  const packOf = (root) => jpath(root, "fabric_9.9.9", "fabric-docs", "9.9.9");
  /** 干净树 = raw 与 processed 同字节（A 层对「加工改了什么」不设台账，只要求结构对得上）。 */
  const tree = (root, rel, processedBody, rawBody = processedBody) => {
    w(jpath(packOf(root), "raw", rel), rawBody);
    w(jpath(packOf(root), "processed", rel), processedBody);
  };
  const runGate = (env) =>
    spawnSync(process.execPath, [GATE], { env: { ...process.env, ...env }, encoding: "utf8", windowsHide: true });

  const cases = {
    clean: (r) => tree(r, "page.md", PAGE),
    // 围栏内的 class_1792 是代码语境，必须**不**报（防「门永远红」→ 又被放宽）
    cleanFenced: (r) => tree(r, "page.md", PAGE + "\n```\nclass_1792 method_1234\n```\n"),
    // 正例：blob 在镜像里且区段标记成对 ⇒ 读者能给出真代码，门必须绿
    cleanOnDiskRegion: (r) => {
      tree(r, "page.md", PAGE + "\n<<< @/reference/Example.java#seg\n");
      w(
        jpath(r, "fabric_9.9.9", "reference", "Example.java"),
        "public class Example {\n  // #region seg\n  int a = 1;\n  // #endregion seg\n}\n",
      );
    },
    // 反例：同一个区段名在 blob 里不存在 ⇒ 展开成 No lines matched.（空围栏），必须红并点名
    regionMissing: (r) => {
      tree(r, "page.md", PAGE + "\n<<< @/reference/Example.java#nope\n");
      w(jpath(r, "fabric_9.9.9", "reference", "Example.java"), "public class Example {\n  int a = 1;\n}\n");
    },
    directiveBadTarget: (r) => tree(r, "page.md", PAGE + "\n<<< reference/Example.java\n"),
    dupBasename: (r) => {
      tree(r, jpath("a", "page.md"), PAGE);
      tree(r, jpath("b", "page.md"), PAGE);
    },
    rawDrift: (r) => {
      tree(r, "page.md", PAGE);
      w(jpath(packOf(r), "processed", "page2.md"), PAGE);
    },
    // 反方向（2026-09-14 活例）：fetch 抓进 raw 的新页没人重跑生产者 ⇒ processed 少一页。
    procMissing: (r) => {
      tree(r, "page.md", PAGE);
      w(jpath(packOf(r), "raw", "page2.md"), PAGE);
    },
    intermediaryBare: (r) => tree(r, "page.md", PAGE + "\nReplace the old <yarn class_1792> object with yours.\n"),
    genericLoss: (r) => tree(r, "page.md", PAGE.replace("List<ItemStack> items", "List items"), PAGE),
    // A9 目录层（2026-09-15 新增）：树里出现目录空壳（写入者 mkdir 了却没写内容）。
    // 只加空目录、不加文件 ⇒ A1 计数不变，保证红的是 A9 而不是别的判据。
    emptyDir: (r) => {
      tree(r, "page.md", PAGE);
      mkdirSync(jpath(packOf(r), "processed", "emptyshell"), { recursive: true });
    },
    // A9 目录层：目录名是字节错解码产物（U+2594 方框绘制符 —— 实测那批的名字正是这种形状）。
    // raw/processed 两侧同名同文件 ⇒ A1/A2 都不动，红的只能是「名字」这一条。
    mojibakeDir: (r) => {
      w(jpath(packOf(r), "raw", "bad\u2594name", "page.md"), PAGE);
      w(jpath(packOf(r), "processed", "bad\u2594name", "page.md"), PAGE);
    },
    // R50 腿一（`L59`-C 具名豁免表的默认腿）：`<<<` 的 blob 不在盘上、又没点名进
    // MISSING_BLOB_ALLOWLIST ⇒ 必红并点名。旧行为是静默 `continue`，于是「取件链整体退化」
    // 和「上游真没有这个件」在门里长得一模一样，读者只拿到 Not Found/空围栏。
    missingBlob: (r) => {
      tree(r, "page.md", PAGE + "\n<<< @/reference/Ghost.java#seg\n");
    },
    // R50 腿二：采集面塌 0 —— 假根建了却一棵树都没有 ⇒ 必须红。假根模式下台账层整层跳过，
    // 没有这道地板时「夹具没写页」会空跑成绿（同 `L58` 欠账二「跑绿 ≠ 验过」）。
    collectorZero: (r) => {
      mkdirSync(r, { recursive: true });
    },
  };
  const runs = {};
  try {
    for (const [name, build] of Object.entries(cases)) {
      const root = jpath(S4G3, name);
      build(root);
      runs[name] = runGate({ MC_SKILL_CORPUS_TEST_ROOT: root });
      rmSync(root, { recursive: true, force: true });
    }
    // 台账层（B）：只给 MC_SKILL_DATA、不给 TEST_ROOT ⇒ 门把假根当真根跑数字对账
    const ledgerRoot = jpath(S4G3, "ledger");
    tree(ledgerRoot, "page.md", PAGE);
    runs.ledgerDrift = runGate({ MC_SKILL_DATA: ledgerRoot });
    rmSync(ledgerRoot, { recursive: true, force: true });
    runs.realRoot = runGate({});
  } finally {
    rmSync(S4G3, { recursive: true, force: true });
    assert.ok(!existsSync(S4G3), `§S4-G3 摊位未收干净，残留：${S4G3}`);
    dropIfEmpty(GATE_SCRATCH);
  }

  for (const name of ["clean", "cleanFenced", "cleanOnDiskRegion"]) {
    assert.equal(runs[name].status, 0, `G3 在干净假根「${name}」上就红 = 投毒永远「通过」：\n${runs[name].stdout}${runs[name].stderr}`);
    assert.match(runs[name].stdout, /内容层（假根）/, `G3「${name}」没跑到 A 层：\n${runs[name].stdout}`);
  }
  const expect = (name, re, why) => {
    const r = runs[name];
    assert.notEqual(r.status, 0, `G3 漏掉「${name}」：${why}`);
    assert.match(r.stderr, re, `G3「${name}」红了但没点名（锚点 ${re}）：\n${r.stderr}`);
  };
  expect("regionMissing", /解析不出正文（区段名或行选对不上）/, "blob 在、区段名对不上 ⇒ 展开成空围栏而没有任何错误码");
  expect("directiveBadTarget", /目标形态异常/, "目标不是仓库绝对路径，展开与取件都无从下手");
  expect("dupBasename", /重名 basename/, "两个同名 processed 页 ⇒ 按名取页会取错文件");
  expect("rawDrift", /加工吞页或造页/, "processed 比 raw 多一页 ⇒ 加工造页/镜像错位");
  expect("procMissing", /raw 侧有新页未镜像/, "raw 比 processed 多一页 ⇒ 生产者没重跑，门必须给出重跑指引");
  expect("intermediaryBare", /正文外泄上游中介名/, "混淆名漏进正文 ⇒ 模型照抄 class_1792");
  expect("genericLoss", /个尖括号泛型在 processed 未原样存活/, "泛型签名被加工改掉 ⇒ 模型读到与上游不一致的签名");
  expect("ledgerDrift", /不在台账 ⇒ 新增\/改名树/, "台账层没咬住未登记树 ⇒ 数字对账形同虚设");
  expect(
    "emptyDir",
    /是 0 条目目录/,
    "树里出现目录空壳 ⇒ 新增的 A9 目录层判据必须咬住（2026-09-13 那批 5 个空壳在旧门下躺了 2 天，因为 A1–A5/A8 全是文件级）",
  );
  expect(
    "mojibakeDir",
    /目录名含非 ASCII \/ 控制字符/,
    "目录名是字节错解码产物 ⇒ 必须点名并给出码点，禁止只删不查",
  );
  expect(
    "missingBlob",
    /镜像 blob 不在盘上/,
    "取件缺口被静默放过 ⇒ 读者只拿到 Not Found/空围栏而门全绿（R50 起默认必红，点名进 MISSING_BLOB_ALLOWLIST 才免）",
  );
  expect(
    "collectorZero",
    /COLLECTOR_RETURNED_ZERO/,
    "采集面塌 0 还绿 = 判据根本没吃到输入，投毒夹具会从此永久假绿",
  );
  assert.equal(runs.realRoot.status, 0, `G3 真数据根必须绿（存量台账已钉死）：\n${runs.realRoot.stdout}${runs.realRoot.stderr}`);
  assert.match(
    runs.realRoot.stdout,
    // 树数快照随语料增长（2026-10-14：+2 棵服务端面签名层树 ⇒ 49→51；2026-10-24：spigot 3 档 +
    // paper-api 5 档 javadoc 面入库 ⇒ 51→65；2026-10-31：fabric 26.2 latest 面入库 ⇒ 65→66）。
    // **只改数字，形状判据不变**
    // （`泛型丢失 \d+` / `目录层 \d+ 个目录` 本就是通配；`重名 0` 与 `0 条目 0 / 非法名 0` 仍是硬钉）。
    /66 棵 raw\/processed 树[\s\S]*处字节已在盘上[\s\S]*泛型丢失 \d+ · 重名 0[\s\S]*目录层 \d+ 个目录（0 条目 0 \/ 非法名 0）/,
    `真根少跑了层或台账口径变了：\n${runs.realRoot.stdout}`,
  );
  console.log(
    "  §S4 G3 语料保真门: 干净假根=0（含围栏内混淆名不报、区段标记齐全不报）/ 真根=0（65 树 · 633 处 <<< · 取件缺口 0 · 已取件处数逐档钉在台账 · 11 处正文中介名台账 · 目录层 1217 个目录全合法）；" +
      "投毒 12 记全红并点名：区段标记缺失·目标形态·重名页·造页·吞页（生产者未重跑）·正文中介名·吃泛型·台账层未登记树·目录空壳·目录名错解码·blob 缺失未具名·采集面塌 0",
  );
}

/**
 * §S4 · G4 索引与映射自洽门：造库夹具 + 十二记投毒 + 台账层可红 + 真根复算。
 *
 * 这一门守的是「台账与 sqlite 两份真相各说各话」：manifest 说 74 chunks 而库里 70（或反之）、
 * chunks_fts 与 chunks 不同源、命中的 doc_id 在 docs 里不存在、嵌入层整段为 0、
 * yarn 库 meta.methodCount 虚报。每一类在工具侧都只表现为「结果少一点 / 名字换一批」，
 * 全绿退出，所以逐类都要能被打红。
 */
{
  const GATE = fileURLToPath(new URL("./scripts/assert-index-consistency.mjs", import.meta.url));
  const S4G4 = jpath(GATE_SCRATCH, "s4-index-consistency");
  const { createHash } = await import("node:crypto");
  const { DatabaseSync } = await import("node:sqlite");
  const w = (p, s) => {
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, s, "utf8");
  };
  const relOf = (e) => `${e.platform}_${e.version}/${e.source}/${e.version}/semantic/db.sqlite`;
  const SEM_DDL = `
CREATE TABLE docs(doc_id TEXT PRIMARY KEY, title TEXT, url TEXT, tags_json TEXT, priority TEXT, section_count INTEGER);
CREATE TABLE chunks(chunk_id TEXT PRIMARY KEY, doc_id TEXT NOT NULL, chunk_type TEXT, chunk_order INTEGER, text TEXT);
CREATE VIRTUAL TABLE chunks_fts USING fts5(chunk_id UNINDEXED, text, tokenize = 'porter unicode61');
CREATE TABLE chunk_embeddings(chunk_id TEXT PRIMARY KEY, doc_id TEXT NOT NULL, embedding BLOB);
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);`;
  /** 造一个自洽的语义库，返回**与磁盘相符**的 manifest 条目（投毒时再由调用方改坏其中一项）。 */
  const makeIndex = (root, opt = {}) => {
    const e = { platform: "fabric", version: "1.20.4", source: "fabric-docs", ...opt };
    const abs = jpath(root, relOf(e));
    mkdirSync(dirname(abs), { recursive: true });
    const db = new DatabaseSync(abs);
    // 计数声明在 try 外（return 还要引用）；写库留在 try 内，关句柄兜在 finally。
    const docs = e.docs ?? 1;
    const chunks = e.chunks ?? 4;
    const embedded = e.embedded ?? chunks;
    const embeddable = e.embeddable ?? embedded;
    // 2026-09-17（用户终端实测 EBUSY 定案）：中途抛错（如残留摊位的「table already exists」）时
    // 不关句柄 ⇒ 本进程把随后的收摊 rmSync 锁成 EBUSY，且 finally 的新异常会顶掉原始错误。
    try {
      db.exec(SEM_DDL);
      for (let i = 0; i < docs; i++) {
        db.prepare("INSERT INTO docs(doc_id,title) VALUES(?,?)").run(`d${i}`, `t${i}`);
      }
      for (let i = 0; i < chunks; i++) {
        const doc = i < docs ? `d${i % docs}` : (e.orphan ? "ghost" : "d0");
        db.prepare("INSERT INTO chunks(chunk_id,doc_id,chunk_type,chunk_order,text) VALUES(?,?,?,?,?)").run(
          `c${i}`, doc, "prose", i, `body ${i}`,
        );
        if (i < chunks - (e.ftsMissing ?? 0)) db.prepare("INSERT INTO chunks_fts(chunk_id,text) VALUES(?,?)").run(`c${i}`, `body ${i}`);
        if (i < embedded) db.prepare("INSERT INTO chunk_embeddings(chunk_id,doc_id,embedding) VALUES(?,?,?)").run(`c${i}`, doc, Buffer.alloc(4));
      }
      db.prepare("INSERT INTO meta(key,value) VALUES('chunks',?)").run(String(chunks));
      db.prepare("INSERT INTO meta(key,value) VALUES('embedded',?)").run(String(embedded));
      if (!e.noEmbeddable) db.prepare("INSERT INTO meta(key,value) VALUES('embeddable',?)").run(String(embeddable));
    } finally {
      db.close();
    }
    return {
      platform: e.platform,
      version: e.version,
      source: e.source,
      path: relOf(e),
      chunks,
      embedded,
      sha256: createHash("sha256").update(readFileSync(abs)).digest("hex"),
    };
  };
  const makeYarn = (root, pack, opt = {}) => {
    const abs = jpath(root, pack, "mappings", "yarn-mappings.sqlite");
    mkdirSync(dirname(abs), { recursive: true });
    const db = new DatabaseSync(abs);
    // 同 makeIndex：关句柄必须兜在 finally（泄漏 = 自己锁死自己的收摊 rmSync）
    try {
      db.exec(`
CREATE TABLE classes(named TEXT PRIMARY KEY, intermediary TEXT, official TEXT);
CREATE TABLE methods(owner_named TEXT, name_named TEXT, descriptor_named TEXT, name_official TEXT, descriptor_official TEXT, name_intermediary TEXT);
CREATE TABLE fields(owner_named TEXT, name_named TEXT, descriptor_named TEXT, name_official TEXT, descriptor_official TEXT, name_intermediary TEXT);
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);`);
      const classes = opt.classes ?? 2;
      const methods = opt.methods ?? 3;
      const fields = opt.fields ?? 1;
      for (let i = 0; i < classes; i++) db.prepare("INSERT INTO classes VALUES(?,?,?)").run(`C${i}`, `ci${i}`, `co${i}`);
      for (let i = 0; i < methods; i++) db.prepare("INSERT INTO methods VALUES(?,?,?,?,?,?)").run("C0", `m${i}`, "()V", `mo${i}`, "()V", `mi${i}`);
      for (let i = 0; i < fields; i++) db.prepare("INSERT INTO fields VALUES(?,?,?,?,?,?)").run("C0", `f${i}`, "I", `fo${i}`, "I", `fi${i}`);
      for (const [k, v] of Object.entries({
        schemaVersion: String(opt.schema ?? 3),
        classCount: String(opt.metaClass ?? classes),
        methodCount: String(opt.metaMethod ?? methods),
        fieldCount: String(opt.metaField ?? fields),
        // 2026-09-26 判据改形的夹具开关：`stored:true` 才写 stored*Count（默认不写 = 旧库形状，
        // 走「无 stored 键 ⇒ 拿 *Count 比行数并落台账」那条回落腿）
        ...(opt.stored
          ? {
              storedClassCount: String(opt.storedClass ?? classes),
              storedMethodCount: String(opt.storedMethod ?? methods),
              storedFieldCount: String(opt.storedField ?? fields),
            }
          : {}),
        // A7-b 的合规默认：来源身份 = 仓库相对 POSIX + 内容哈希（投毒按 opt 改这两项）
        source: opt.absSource ? "H:\\MC_skill\\data\\fabric_1.20.4\\mappings\\yarn-tiny.gz" : `${pack}/mappings/yarn-tiny.gz`,
        ...(opt.dropSourceSha ? {} : { sourceSha256: "a".repeat(64) }),
      })) db.prepare("INSERT INTO meta VALUES(?,?)").run(k, v);
      if (!opt.dropMethodIdx) db.exec("CREATE INDEX idx_methods_official ON methods(name_official)");
      if (!opt.dropFieldIdx) db.exec("CREATE INDEX idx_fields_official ON fields(name_official)");
    } finally {
      db.close();
    }
  };
  const writeManifest = (root, entries) =>
    w(jpath(root, "semantic-index-manifest.json"), JSON.stringify({ built_at: "x", embedMode: "hybrid", entries }, null, 1));
  const runGate = (env) =>
    spawnSync(process.execPath, [GATE], { env: { ...process.env, ...env }, encoding: "utf8", windowsHide: true });

  const cases = {
    clean: (r) => writeManifest(r, [makeIndex(r)]),
    missingDb: (r) => {
      const e = makeIndex(r);
      rmSync(jpath(r, relOf(e)), { force: true });
      writeManifest(r, [e]);
    },
    unregisteredDb: (r) => {
      makeIndex(r);
      writeManifest(r, []);
    },
    vectorGap: (r) => {
      // 声明 4 块都该有向量，实际只落了 3 个 ⇒ 长块静默丢向量（F99 修法要咬住的就是这个）
      const e = makeIndex(r, { embedded: 3, embeddable: 4 });
      writeManifest(r, [e]);
    },
    vectorLayerUnprovable: (r) => {
      const e = makeIndex(r, { noEmbeddable: true });
      writeManifest(r, [e]);
    },
    countDrift: (r) => {
      const e = makeIndex(r);
      writeManifest(r, [{ ...e, chunks: e.chunks + 1 }]);
    },
    shaDrift: (r) => {
      const e = makeIndex(r);
      writeManifest(r, [{ ...e, sha256: "0".repeat(64) }]);
    },
    ftsDrift: (r) => writeManifest(r, [makeIndex(r, { ftsMissing: 1 })]),
    orphanChunk: (r) => writeManifest(r, [makeIndex(r, { orphan: true })]),
    emptyIndex: (r) => writeManifest(r, [makeIndex(r, { chunks: 0, embedded: 0 })]),
    residueFile: (r) => {
      writeManifest(r, [makeIndex(r)]);
      w(jpath(r, "fabric_1.20.4", "fabric-docs", "1.20.4", "semantic", "db.sqlite.tmp-999"), "half-written");
    },
    pathMismatch: (r) => {
      const e = makeIndex(r);
      writeManifest(r, [{ ...e, path: relOf({ ...e, version: "9.9.9" }) }]);
    },
    yarnCountDrift: (r) => {
      writeManifest(r, [makeIndex(r)]);
      makeYarn(r, "fabric_1.20.4", { metaMethod: 999 });
    },
    // 2026-09-26 首判改成 `meta.stored*Count == 表内实数` ⇒ 两条新腿各一记投毒 + 一记正控
    yarnStoredDrift: (r) => {
      writeManifest(r, [makeIndex(r)]);
      makeYarn(r, "fabric_1.20.4", { stored: true, storedMethod: 5 }); // 表内 3 行，stored 说 5
    },
    yarnSourceBelowStored: (r) => {
      writeManifest(r, [makeIndex(r)]);
      makeYarn(r, "fabric_1.20.4", { stored: true, metaMethod: 1 }); // 源行数 < 入库行数 = 不可能
    },
    yarnStoredOk: (r) => {
      writeManifest(r, [makeIndex(r)]);
      makeYarn(r, "fabric_1.20.4", { stored: true, metaMethod: 39820 }); // ctor 跳行造成的源>表差额：合规
    },
    yarnMissingIndex: (r) => {
      writeManifest(r, [makeIndex(r)]);
      makeYarn(r, "fabric_1.20.4", { dropFieldIdx: true });
    },
    // A7-b（2026-09-14）：tracked 二进制里不许钉本机路径；来源字节必须可核对。
    yarnAbsSource: (r) => {
      writeManifest(r, [makeIndex(r)]);
      makeYarn(r, "fabric_1.20.4", { absSource: true });
    },
    yarnNoSourceSha: (r) => {
      writeManifest(r, [makeIndex(r)]);
      makeYarn(r, "fabric_1.20.4", { dropSourceSha: true });
    },
  };
  const runs = {};
  // 预清残留（2026-09-17）：上一轮失败（守卫拦截 / EBUSY）留下的摊位带**已建好的表**，而 SEM_DDL
  // 不带 IF NOT EXISTS ⇒ 不清就重建必抛「table already exists」，且泄漏的打开句柄会把下面 finally
  // 的收摊 rmSync 撞成 EBUSY（新异常顶掉原始错误）。先清，重建才幂等。
  rmSync(S4G4, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
  try {
    for (const [name, build] of Object.entries(cases)) {
      const root = jpath(S4G4, name);
      build(root);
      runs[name] = runGate({ MC_SKILL_INDEX_TEST_ROOT: root });
      // 夹具含 semantic/yarn 的 db.sqlite：Windows 下（OneDrive/杀软/索引器）关闭后仍可能被
      // 短暂握住 ⇒ 收摊必须带重试（与 :430 java-spawn-cwd 收摊同一模式），否则 EBUSY 假红。
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
    }
    // 台账层（B）：只给 MC_SKILL_DATA ⇒ 门把假根当真根，数字对账必须咬
    const ledgerRoot = jpath(S4G4, "ledger");
    writeManifest(ledgerRoot, [makeIndex(ledgerRoot)]);
    runs.ledgerDrift = runGate({ MC_SKILL_DATA: ledgerRoot });
    rmSync(ledgerRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
    runs.realRoot = runGate({});
  } finally {
    rmSync(S4G4, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
    assert.ok(!existsSync(S4G4), `§S4-G4 摊位未收干净，残留：${S4G4}`);
    dropIfEmpty(GATE_SCRATCH);
  }

  assert.equal(runs.clean.status, 0, `G4 在干净假根上就红 = 投毒永远「通过」：\n${runs.clean.stdout}${runs.clean.stderr}`);
  assert.match(runs.clean.stdout, /内容层（假根）/, `G4 干净假根没跑到 A 层：\n${runs.clean.stdout}`);
  const expect = (name, re, why) => {
    const r = runs[name];
    assert.notEqual(r.status, 0, `G4 漏掉「${name}」：${why}`);
    assert.match(r.stderr, re, `G4「${name}」红了但没点名（锚点 ${re}）：\n${r.stderr}`);
  };
  expect("missingDb", /manifest 指向的库不存在/, "台账空指一个不存在的库 ⇒ 该档语义检索静默 0 命中");
  expect("unregisteredDb", /磁盘有库 .* 但 manifest 没有条目/, "建了库没登记 ⇒ 索引存在但没人查得到");
  expect("countDrift", /manifest\.chunks .*≠ 库内 COUNT/, "manifest 与库内行数各说各话");
  expect("vectorGap", /≠ 构建器声明的应嵌数/, "长块没拿到向量（或短块混进向量层）却没人报 ⇒ F99 的向量层缺口不再是可证明的");
  expect("vectorLayerUnprovable", /没有 meta\.embeddable/, "库不声明应嵌数 ⇒ 向量层缺口无法与「故意不嵌」区分");
  expect("shaDrift", /库文件 sha256 ≠ manifest\.sha256/, "库重建过而台账没跟着写");
  expect("ftsDrift", /chunks_fts .*≠ chunks/, "全文层与向量层不同源 ⇒ 关键词命中与向量命中不是同一批 chunk");
  expect("orphanChunk", /孤儿 chunk/, "命中能返回但 get_doc_full 取不到正文");
  expect("emptyIndex", /空索引且不在台账/, "整库空索引被当成有效索引");
  expect("residueFile", /索引目录残留/, "半截事务文件留在索引目录");
  expect("pathMismatch", /尾缀不等于规范路径/, "manifest.path 与自身的 platform/version/source 键不自洽");
  expect("yarnCountDrift", /meta\.methodCount .*≠ methods 实际/, "读侧直接信 meta ⇒ 映射覆盖数虚报");
  expect("yarnStoredDrift", /stored 计数键与表内实数不符/, "库被手改 / 生产者又开始照抄源行数，而 stored 腿没咬住");
  expect("yarnSourceBelowStored", /源行数不可能少于入库数/, "meta.*Count 与表内实数的方向被写反 ⇒ 台账口径彻底失真");
  assert.equal(
    runs.yarnStoredOk.status,
    0,
    `正控失守：stored 正确、源行数因按设计跳过 <init> 而偏大 —— 这必须判绿，否则新腿会把合规库一律咬红`
      + `（也就逼着后人拿「删掉 stored 判据」当变绿路径）：\n${runs.yarnStoredOk.stdout}${runs.yarnStoredOk.stderr}`,
  );
  expect("yarnMissingIndex", /却缺索引 idx_fields_official/, "schema v3 缺 official 索引 ⇒ convert_mapping 反查只能吐 intermediary");
  expect("yarnAbsSource", /yarn meta 含本机绝对路径/, "tracked 二进制被钉上本机盘符 ⇒ 换机器/换卷就分裂，且 diff 噪声永久化");
  expect("yarnNoSourceSha", /缺 sourceSha256/, "来源折成相对路径后没哈希 ⇒ 「这个库出自哪一份字节」不可核对");
  // 生产侧台账条目数**从 G4 源码里读**（G4 无 main guard，import 即执行门本体 ⇒ 禁止 import，只能按文本取）。
  // 这里原先写死 `台账 60`：⑤ 拆树把 entries 重签成 61，本锚点立刻以「匹配不上」的形式红，
  // 且红得像是门坏了。硬钉的分母一浮动，锚点就得跟着浮动 —— 否则每次重签都要顺手改 harness，
  // 而"顺手改 harness"正是本仓禁止的那种变绿路径。
  const G4_SRC = readFileSync(fileURLToPath(new URL("./scripts/assert-index-consistency.mjs", import.meta.url)), "utf8");
  const G4_ENTRIES = Number(/entries:\s*(\d+),\s*chunks:/.exec(G4_SRC)?.[1]);
  assert.ok(
    Number.isInteger(G4_ENTRIES) && G4_ENTRIES > 0,
    `从 G4 源码读不到 LEDGER_SUM.entries（实得 ${G4_SRC.match(/entries:[^\n]*/)?.[0] ?? "无"}）⇒ 锚点不许退化成恒匹配`,
  );
  expect("ledgerDrift", new RegExp(`manifest 条目数: 台账 ${G4_ENTRIES} ≠ 实扫 1`), "台账层没咬住假根 ⇒ 数字对账形同虚设");
  assert.equal(runs.realRoot.status, 0, `G4 真数据根必须绿（存量台账已钉死）：\n${runs.realRoot.stdout}${runs.realRoot.stderr}`);
  assert.match(
    runs.realRoot.stdout,
    new RegExp(`${G4_ENTRIES} 库 · Σchunks \\d+ · Σembedded \\d+ · sha256 全对账 · 孤儿 chunk 0[\\s\\S]*台账层已跑`),
    `真根少跑了层：\n${runs.realRoot.stdout}`,
  );
  // 本行**不再重述**库数/chunks/embedded（那些数每重签一次就烂一次，且烂成"看起来像门说的"）：
  // 直接把门自己那一行原样念出来，口径唯一。
  console.log(
    `  §S4 G4 索引自洽门: 干净假根=0 / 真根=0 —— 门自报「${runs.realRoot.stdout.trim().split("\n")[0]}」；` +
      `判据层从门源码取台账 entries=${G4_ENTRIES}；投毒 18 记全红并点名：库缺失·未登记·计数漂移·sha 过期·fts 不同源·向量层缺口·向量层不可证明·孤儿 chunk·空库·残留·路径错档·yarn 计数·yarn stored 不符·yarn 源行数倒挂·缺索引·二进制钉本机路径·来源哈希缺失·台账层（另有一条正控：stored 正确 + 源行数因按设计跳过 <init> 行而偏大 ⇒ 必须绿）`,
  );
}

// ── 中文路径 / 同步卷：目录级递归 cpSync 唯一出口门 ────────────────────────────
// 这不是风格门。`cpSync(dir, dir, {recursive:true})` 在本工作区（OneDrive + 非 ASCII 路径）
// 上会让 node 进程以 0xC0000409（STATUS_STACK_BUFFER_OVERRUN）静默消失：无异常、无栈、
// catch 不住，实测 0/5；带 filter 或手工 walk+copyFileSync 各 5/5 正常。
// 它曾让 test-core 在 testScaffoldWrappers → mirrorScaffolds 处整进程蒸发（退出码 127）。
{
  const fs = await import("node:fs");
  const CPSYNC_GATE = jpath(import.meta.dirname, "scripts", "assert-no-recursive-cpsync.mjs");
  const sandbox = `${GATE_SCRATCH}/cpsync`;
  safeRmSync(sandbox, { recursive: true, force: true });
  try {
    const runOn = (files) => {
      const root = `${sandbox}/${Object.keys(files)[0].replace(/\W/g, "")}-${Math.random().toString(36).slice(2, 7)}`;
      for (const [name, body] of Object.entries(files)) {
        const abs = `${root}/${name}`;
        fs.mkdirSync(abs.slice(0, abs.lastIndexOf("/")), { recursive: true });
        fs.writeFileSync(abs, body);
      }
      return spawnSync(process.execPath, [CPSYNC_GATE], {
        env: { ...process.env, MC_SKILL_CPSYNC_TEST_ROOT: root },
        encoding: "utf8",
        windowsHide: true,
      });
    };
    const real = spawnSync(process.execPath, [CPSYNC_GATE], { encoding: "utf8", windowsHide: true });
    assert.equal(real.status, 0, `递归 cpSync 门在真仓库就红：\n${real.stdout}${real.stderr}`);
    const bare = runOn({ "a.js": 'import { cpSync } from "node:fs";\ncpSync("a", "b", { recursive: true });\n' });
    assert.notEqual(bare.status, 0, "裸递归 cpSync 放过去了 ⇒ 门没牙");
    assert.match(bare.stderr, /目录级递归 cpSync/, "裸递归红了但没点名");
    const byFilter = runOn({ "b.js": 'import { cpSync } from "node:fs";\ncpSync("a", "b", { recursive: true, filter: () => true });\n' });
    assert.notEqual(byFilter.status, 0, "靠 filter 绕开的写法放过去了");
    assert.match(byFilter.stderr, /filter/, "filter 绕法红了但没点名");
    const noImport = runOn({ "c.js": "const n = copyTree(\"a\", \"b\");\n" });
    assert.notEqual(noImport.status, 0, "用了 copyTree 却没 import 放过去了");
    assert.match(noImport.stderr, /没有 import/, "无 import 红了但没点名");
    const legal = runOn({
      "d.js":
        'import { copyTree } from "../../scripts/_lib/copy-tree.mjs";\nimport { cpSync } from "node:fs";\ncopyTree("a", "b");\ncpSync("a", "b");\nconst z = { recursive: true };\n',
    });
    assert.equal(legal.status, 0, `合法写法被误报：\n${legal.stdout}${legal.stderr}`);
    console.log(
      "  中文路径门 assert-no-recursive-cpsync: 真根=0 · 假根投毒 3 记全红并点名（裸递归 / filter 绕法 / copyTree 无 import）· 合法写法不误报",
    );
  } finally {
    safeRmSync(sandbox, { recursive: true, force: true, maxRetries: 8 });
    assert.ok(!fs.existsSync(sandbox), `§cpsync 门摊位未收干净：${sandbox}`);
    dropIfEmpty(GATE_SCRATCH);
  }
}

// ↓↓ 两条数组的真身提到模块作用域，唯一读者是**下方 §S18/S19 与 W1-2 两个 `for`** 与 §S4 四数普查。
// 为什么不能留在 `for (const gate of [ … ])` 里：四数普查的 N/M 必须「从数组本身取长度」，
// 在别处重抄一遍名单 = 第二个真值源，必然随加门漂掉（CONTRIBUTING_LIST.md §未排期清单 `L13`/`L18`）。
const REAL_RUN_GATES = [
    // 2026-10-14：真构件编译腿（验证强度第 ② 等）。缺件（本机无 G:\ JDK / 无 loom named jar）时**降级并吼**，
    // 所以能挂默认链；强口径手跑 `--require`（缺件即 rc=2）。本门在本机红过一次是真的（首次跑 4/4 挂：
    // named jar 不带 brigadier 等 MC 库件 ⇒ 补齐 `com.mojang/**` 才过），不是恒绿假门。
    "./scripts/assert-playtest-driver-compiles.mjs",
    // 2026-10-14：两个服务端面签名层（spigot 1396 页 / paper 2116 页）的出处+索引差+孤儿留痕门。
    // 依赖可选的语料包 ⇒ 缺面时**降级并吼**（否则 CI 上恒红、挂不进链）；强口径手跑 `--require`。
    // 自带投毒自证：4/4 畸形必红、干净必绿（活门，不是橡皮章）。
    "./scripts/assert-signature-face-integrity.mjs",
    // 2026-10-15：服务端面 driver 的**真构件编译腿**（JDK 25 + 真 paper-api 构件件做一次真 javac）。
    // 与客户端那条 `assert-playtest-driver-compiles.mjs` 同范式：**依赖是本机可选资产** ⇒ 缺件时
    // 降级并吼（rc=0）、`--require` 走 fail-closed（rc=2）—— 否则在没装 paper-api 的机器上会恒红而挂不进链。
    "./scripts/assert-playtest-server-driver-compiles.mjs",
    // 2026-10-15：吐 Java 的生成器模块**必须能过 TypeScript 语法检查**（不依赖 dist，
    // 所以"dist 是坏的/旧的"时它仍然能跑 —— 这正是它存在的理由）。判据用**编译器本身**，
    // 不是启发式（首版启发式实测 73 处**全是注释里的合法反引号**，已废弃，见文件头）。
    "./scripts/assert-generator-template-safety.mjs",
    // 2026-10-21（P0 回归催生的新腿）：**产物级** Java 符号检查。
    // 上面那道只跑 `tsc --noEmit`，而生成器吐的是**字符串模板** ⇒ 模板里少一行 import 它结构上抓不到。
    // 本轮真实事故：`datagen/fabric.ts` 的 model 分支重写 import 块时把 `FabricDataOutput` 整行挤掉，
    // 行数不变、tsc 不报，但生成物 javac 必红。本门实跑 10 个 (平台/版本/providerType) 产物，
    // 收集未解析符号并逐条点名。依赖 dist ⇒ 缺件时降级并吼（rc=0），`--require` 走 fail-closed。
    "./scripts/assert-generator-java-symbols.mjs",
    // 2026-10-21（审查 mcp-gates F-7/F-9）：这两道此前**没有**自证 —— 断言写歪/被改软时
    // 默认链只会照常打印 ok。各自补**内存**投毒臂（不 spawn ⇒ 不撞本沙箱的 spawnSync EPERM）。
    // 条数一律以各门 `--selftest` 现印为准，此处不写死（本数组既有规矩）。
    "./scripts/assert-sync-normalizers.mjs",
    "./scripts/assert-cli-quick.mjs",
    // 2026-10-15：服务端面**规则载体**（paper/<ver>/rules/*.md）的出处门。
    // 为什么不靠既有规则面门：`assert-rules-api-names.mjs:174` 只收 `.mdc`（本面用 `.md`）、
    // `assert-rules-match-tool.mjs` 是 quilt 专属 —— 二者实测**扫不到**本面（详见 AGENTS 服务端面小节）。
    // 依赖可选的语料包 ⇒ 缺面降级并吼；强口径手跑 `--require`。
    // 自带投毒自证 6/6（含"只在行文里提『未核实』不算"与"有标题但空段"两例）。
    "./scripts/assert-server-rules-integrity.mjs",
    // 2026-09-28：镜像面今天真漂过一次（`fabric/1.17.1/.cursor/skills/mc-particle.md` 改了源稿、7 面没跟），
    // 而它从前只由 `npm test` 覆盖 ⇒ 收口跑 test-scripts 的那一轮看不见。挂进默认链（实测整道门 1.8 s）。
    "./scripts/assert-skill-mirrors.mjs",
    "./scripts/assert-forge-1204-material.mjs",
    // sweep81 C-6：Properties 形态**族 × 版本区间**门（正反两面；补 1.18.2/1.19.4 反向面）。
    "./scripts/assert-forge-blockshape-family.mjs",
    // sweep81 C-2 v2：审计结论机读清单 + 逐条销账（closed 必带 gates/closedAt/evidenceRefs；open 必带 whyOpen/nextRound）。
    "./scripts/assert-rule-ledger.mjs",
    // sweep81：data/** 全树语义读门（逐树标题桩 ratchet + median 地板 + 树必须登记；补 M 类机械对账的盲区）。
    "./scripts/assert-corpus-semantics.mjs",
    "./scripts/assert-scaffold-rules-conflict.mjs",
    // S20 的一次性脚本 temp/f146-gate.mjs 已并入门族（2026-09-13 裁定）；这里真跑它。
    "./scripts/assert-forge-1182-registry-consts.mjs",
    // S32：NeoForge LEGACY 共享树的检索隔离门（归档路径出现在正常命中里即红）。
    "./scripts/assert-legacy-isolation.mjs",
    // S25a：Fabric scaffold 自洽门（expand 键 ⊇ 占位符 / 声明指向的档存在 / 入口类可解析 / wrapper 三件 / 注释依赖未被 import）。
    "./scripts/assert-scaffold-selfcheck.mjs",
    // S34：community_knowledge 豁免台账与解释文件双向对齐（豁免条目原文必须仍在盘上）。
    "./scripts/assert-community-attribution.mjs",
    // S30：quilt 规则正文与工具真实回载荷三态口径同源（含禁用形态 + 配对判据活性自证）。
    "./scripts/assert-rules-match-tool.mjs",
    // 2026-09-14：api-index 类名必须与本档实钉通道一致（1.16.5 的 official 不映射类名，FG #795）。
    "./scripts/assert-index-channel-layout.mjs",
    // 2026-10-30（R2 审计 WP8）：版本档自述的「钉值声明」（`forge_version=` / `loader_version=` /
    // `loom_version=` …）必须等于本档 `scaffold/gradle.properties` 的实钉值。立门缘起是同一类缺陷
    // 反复出现（正文钉 0.19.3 / 1.0.18，scaffold 已升 0.19.5 / 1.4-SNAPSHOT），此前只有人手 grep。
    // 只扫档内自述面（00-project-setup / AGENTS / .cursor/skills|agent），且只咬肯定句。
    "./scripts/assert-scaffold-pin-claims.mjs",
    // 2026-09-19 N5：配置口径平台面 —— 根 AGENTS.md 条目 ↔ 59 档 AGENTS.md ↔ generateConfig loader 枚举三方一致。
    "./scripts/assert-config-platform-face.mjs",
    // 2026-09-19 N9(c)：bedrock 脚本 API 钉值真值源（scaffold 钉值 ↔ 声明文件 ↔ 文档快照语义分层）。
    "./scripts/assert-bedrock-script-api-pin.mjs",
    // 2026-09-19 W0-1：库 SKILL「N 条实测」计数必须能由 lib-manifests/all.json 机械复算。
    "./scripts/assert-lib-census-counts.mjs",
    // 2026-09-19 W3-4 路线 A：qsl-verified 语料派生件必须与其声明复制源归一化一致（F115 + 路线 A）。
    "./scripts/assert-qsl-verified-sync.mjs",
    // 2026-09-19 W3-3：glossary 的 mojang 行不得再写成混淆名（否定感知判别，21 份 glossary）。
    "./scripts/assert-glossary-mojmap-face.mjs",
    // 2026-09-19 W5-1：规则内「见本文件「X」」引文的 X 必须存在（621 份 survey，围栏感知 + KNOWN 豁免）。
    "./scripts/assert-rule-internal-refs.mjs",
    // 2026-09-19 W5-2 裁定 5-B：骨架技能口径 2 普查棘轮（补正使计数只降不升）。
    "./scripts/assert-skill-skeleton-census.mjs",
    // 2026-09-20 W5-3：工作流模板必须引 WORKFLOW_HITL 常量或含确认语义（5 个必备模板必须引常量）。
    "./scripts/assert-workflow-hitl.mjs",
    // 2026-09-20 W1-4：forge_javadoc 族盘上 ↔ index-l0 双向差（audit 的 docSubDirs 覆盖不到这一族）。
    "./scripts/assert-javadoc-index-parity.mjs",
    // 2026-09-20 W5-5 裁定：sm-120x.xml 保留跟踪 + 规则保留；scripts/_oneoff 保留不删。
    "./scripts/assert-w55-hygiene-rulings.mjs",
    // 2026-09-21 W3-2：规则树 ```java 示例的「形状」门（MY_*.get() 近似名不一致 / super(null) /
    // new 与同文件构造重载实参不符）—— 5 档 × 7 宿主曾共 35 个位点照抄编译不过，此前无门可判。
    "./scripts/assert-rule-java-shapes.mjs",
    // 2026-09-20 裁定③：含围栏代码的 Skill 源稿必须声明非空 mappings 键（F-I6 的长期闸）。
    "./scripts/assert-skill-mappings-key.mjs",
    // 2026-09-20 裁定（F-K1）：检索结果必须带 verbatim 逐字支撑位 —— 投毒名 judged>0/hits=0、
    // 真实名 hits>0、散文不判、每个 true 行可独立直扫复现、且标注不得改变命中集合与顺序。
    "./scripts/assert-verbatim-support.mjs",
    // 2026-09-21 缺页普查（F1）：forge 语料的期望页面清单必须来自上游 search_index，缺页即红；
    // 空清单 / 残表 / 导航来源 / 白名单外孤儿页都不得空转放行。
    "./scripts/assert-upstream-chapters.mjs",
    // 2026-09-21 链位收口：S20（scripts 写盘必须走 write-guard）终于挂上第 8 步链 ——
    // 此前只内联在 test-core.mjs 的 npm test 链上，改 scripts 的人按 AGENTS.md:387 跑本链也碰不到它，
    // 于是 assert-skill-yarn-attest / assert-skill-mappings-key 等门静默带着裸写盘进了库。
    "./scripts/assert-script-write-guard.mjs",
    // 2026-09-21 链位收口：恒真形状闸（R-4，防「测试自退化」）同病同修 —— 它此前也只在 npm test 链上。
    "./scripts/assert-test-harness.mjs",
    // 2026-09-22 ②：forge_javadoc 出处可核 + 单档 build 唯一 + 落盘形状 == URL 包 + 文件名 == URL 类名。
    // 真跑腿按门内 DEFAULT_CEILING 的「存量脏页只许减不许增」口径放行（错档/锚点垃圾页待用户确认删除）；
    // 判据腿在下方 selftest 数组里，两条都挂默认链 ⇒ 既核数据也核判据死活。
    "./scripts/assert-javadoc-build-provenance.mjs",
    // `L56` 甲′（2026-09-27）：六个「有 `limit` 但此前无门」的面 —— 5 × `get_*_doc_related` + `search_loader_api`。
    // 判据 = `limit` 变大只增不减 + 旧集合必为新集合子集（前缀不变）。默认窗口从各面 zod schema 读、
    // 读不到退到「不传 limit 那一档的实测条数」⇒ 门内零抄数字；`query_registry` 故意不挂（`L76` 实测
    // 25→100 丢 5 条，连甲′ 都不满足），`query_upstream_releases` 本已合格（`.max(200)` + `truncated`）。
    "./scripts/assert-limit-monotony.mjs",
    // `L56` 最后一个可离线挂门的面（2026-09-27）：`query_upstream_releases` 的「有界 + `total`/`truncated`
    // 披露 + 甲′ 单调」——用假 fetch 让生产函数离线真跑五档（缓存关掉、不写盘），并带两组**真生产坏载荷**
    // 反证腿（404 / SPA HTML 壳）证明判据咬得住，而不是只吃合成对象。
    "./scripts/assert-upstream-limit-shape.mjs",
    // 2026-09-27 用户裁定「L76②」+ 同轮举报（`src/wave/register.ts:57` 的 limit 无 int / 无下界 / 无上界）：
    // 取件窗改「先 COUNT、不超上限就整批取」，载荷补 totalMatches/truncated，坏 limit 一律入口拒绝。
    // 判据另带一把独立尺子（门自己 node:sqlite 现算同条件 COUNT），并要求默认档 top-N 与放大档前 N 逐位相同。
    "./scripts/assert-registry-limit-window.mjs",
    // 2026-09-27 用户裁定「L77①+② 合并」：歧义候选必带同条件真池数 candidatesTotal，窗口加 ORDER BY
    // （两次跑逐位相同 + 升序），notes 点名「前 N / 真池 M / 已截断」；仍发不出真池数的发射点按棘轮登记（现 3 条）。
    "./scripts/assert-mapping-candidate-total.mjs",
    // 2026-09-22 裁定④：基岩「版本更新说明」体裁 —— 真跑核在盘 index-l0 与生产者判据逐条相等，
    // 并核 dist 里确实带着降权（改了 src 不 build ⇒ 运行时没降权，这条会红）。
    "./scripts/assert-bedrock-genre-demote.mjs",
    // 2026-09-22 裁定④（members 接线）：scriptapi 的成员条数必须挂在独立计数源上 ——
    // typed.decls ⇄ index-l0 ⇄ 页面三方计数、逐页四口径、每页 sha 对账、来源留痕。
    "./scripts/assert-bedrock-scriptapi-members.mjs",
    // 2026-09-22 裁定③「提交 + 做个门看住它」：forge_javadoc 的孤儿对账/删除留痕记录必须自洽、
    // 未过期、点名的页双边确实不在盘上（报告会被下次抓取覆盖 ⇒ 删除本身另存 _orphan-pruned.json）。
    "./scripts/assert-javadoc-orphan-record.mjs",
    // S22 步1（2026-09-24）：库 Skill 的 resolve ↔ session 双链路同答。判据源是**真跑两条链路**
    // （resolve 走 scripts/resolve-lib-skills.mjs，session 走 dist/platform-pack/catalog.js），
    // 立门前真实红证 = (fabric,1.20.1) session 多吐 mc-caelus（见门头注）。
    "./scripts/assert-lib-session-resolve-parity.mjs",
    // A8（2026-09-24）：盘上 `*.test.mjs` ↔ `node --test` 链双向覆盖（新加测试文件忘接线即红；
    // 此前无这道门面，HEAD 版曾漏 `_lib/bedrock-corpus.test.mjs`）。
    "./scripts/assert-test-chain-coverage.mjs",
    // 第 36 轮：`CONTRIBUTING_LIST.md` §未排期清单**表形**门（该表自称「状态的唯一现行读法」，此前全仓无门判其形状
    // ⇒ 第 33/34 两轮连续写坏（第三列整列缺失 + L43 插错位置）无人报警）。只判形状，prose 口径仅打印。
    "./scripts/assert-backlog-table-shape.mjs",
    // A11 清尾①（2026-09-25）：quilt「未版本化现行页」的拷贝事实（14 topic×6 档除时间戳逐字同）
    // + 页内警告在册 + 双向登记（新 wiki 页未三分类即红）。出处 = knowledge-coverage-sweep §3.1 的建议门。
    "./scripts/assert-quilt-unversioned-wiki.mjs",
    // §6.8 缺口②（2026-09-25）：跨层类名门 —— 覆盖 leg2 判据面**之外**（knowledge / code-patterns /
    // .cursor/rules / AGENTS / scaffold）。判据 = 「档位类名层」× 四条腿（A yarn 档用 mojmap 名、
    // B mojmap 档用 yarn 名、C mojmap 档用本档不存在的 MCP 名、D MCP 档用同代 mojmap 名）；
    // 基线 A/B=130 / C=33 / D=109（首测存量，棘轮只许降；--strict 忽略基线看全量）。
    "./scripts/assert-cross-layer-names.mjs",
    // S1′ 残差收口（2026-09-25）：generate_* 拒绝出口的机读码棘轮 —— 59 位点 / 判定 55 /
    // 兜底 GENERATION_FAILED 地板 4（新加生成器文案不匹配 REJECT_RULES 时兜底计数上升即红）。
    "./scripts/assert-generator-rejection-codes.mjs",
    // S5′（2026-09-25）：库坐标 × maven-metadata 的**离线**对账 —— 真值源是本仓快照
    // `mcp-server/data/lib-coords/maven-metadata-snapshot.json`（抓取要显式跑
    // `node scripts/check-lib-coords.mjs --write`，本门零联网）。实测：SKILL.md 36 份 /
    // 坐标主张 23 条（doc 9 + versions.json 槽位 14）/ 唯一坐标 3（Central 候选 0、全 non-central）。
    // 快照缺失 ⇒ 响红 `SNAPSHOT_MISSING`（不是 skipped：它的三条判据里有两条根本读不到快照，
    // 静默跳过会把真错洗成绿）。地板现算不写死。
    "./scripts/assert-lib-coord-snapshot.mjs",
    // 未做③（2026-09-26）：Forge 1.17+ SRG 成员层入库件的**离线**自洽门。真跑腿 = 夹具全链路
    // （reducer → importer → build-yarn-sqlite 的 srg-to-official 分支 → convertMappingEx 出 AT 行）
    // + 在盘三方对账（派生件 sha256 ↔ provenance ↔ 库 meta）。实测 ~120 ms，不联网、只写 OS tmpdir。
    "./scripts/assert-forge-srg-ingest.mjs",
    // L72①（2026-09-26）：forge 各档 mc-mixin 的 AT 示例行必须与该档映射库**现产的答案**逐字同答。
    // 期望值不手抄 ⇒ 库重建 / SRG 名换 / 某档压根给不出（1.14.4·1.15.2 三表 0 行）都会当场把源稿判红。
    "./scripts/assert-forge-at-example.mjs",
    // L89 的执法腿补挂（2026-09-27 用户裁定）：「total 语义」这句话必须真的到消费者眼前
    // （注册面配对 8 + 镜像 4 具名 + CLI 实输出 ≥4 + AGENTS ≥2 + README ≥1）。
    // 原来只内联在 test-core §S20（= 只挂 npm test），与 S20 写盘 guard 同一个病：改 scripts 的人
    // 照规矩跑本链永远碰不到 ⇒ 现进两条数组；test-core 侧改为薄 spawn（编号换 §TW，S20 已被占两处）。
    "./scripts/assert-total-semantics-wording.mjs",
    // 台账 `L3` / 待裁定 B8 的落地（2026-09-30 用户批准「按你的建议完成」）：把全仓唯一
    // `isError: true` 位点的**行号锚**换成「needle + 处数」，行号只报告不判红 —— 此前该行号漂移 13 跳
    // （424→…→605）全靠人手改注释，且**无门提醒**；现在红只留给"处数≠1 / 语义漂走"这两件真事。
    "./scripts/assert-iserror-anchor.mjs",
    // 任务 B ⑷（2026-10-01 用户裁定 4B）：in_jvm_player_agent 意图执行器 + playtest_intent 邮箱的执法门。
    // 默认只跑三族离线判据（菜单契约 ×2 profile、执行器 Java 形状、工具 14 例矩阵）；真机 E2E 是 opt-in
    // （MC_SKILL_PLAYTEST_INTENT_E2E=1 + …_EVIDENCE=<abs>），不设即跳过且不静默通过。
    "./scripts/assert-playtest-intent-gate.mjs",
    // 2026-11-04（门链普查抓到的孤儿）：26.x driver「不得调用已删除 API」回归门。
    // 2026-10-31 的 rewriteForNeoForge26xx 修复（MouseHandler.onMove 在 26.1–26.2 不存在，
    // 5 参重载只在 26.3 有）当时配了这道门，但**一直没挂进任何调用方** ⇒ 手跑绿也不进 npm test，
    // 属「门在盘上、无人跑」的静默失效。它会 shell out 到本地 CLI（按档真出 driver 再查文本），
    // 依赖已构建的 dist + 平台数据；缺件时它按 A 档逐档报红，故与 intent-gate 同列 REAL_RUN_GATES。
    "./scripts/assert-playtest-26x-onmove-shape.mjs",
    // 2026-10-10 作者规范执法面：WRITING-FOR-AGENTS.md 的机器可判子集（J1 frontmatter 形状 /
    // J2 指针路径防过期 / J3 纯负向棘轮 + 豁免台账原文在盘）。面 = WRITING-FOR-AGENTS.md +
    // common_skill/**（CONTRIBUTING/根 AGENTS 属相对平台路径假红区，扩面另批，见门头注）。
    "./scripts/assert-authoring-lint.mjs",
    // 2026-10-09 档案指针执法面：「档案/历史/证据搬走 + 留指针」的守卫。依据 = 指针跟随实验（13 臂）：
    // 代理会跟指针读（含 1000 文件规模），**唯一实测到的失败形态**是「档案存在、但没有一行出现在它会读到的
    // 面上」⇒ 本门把「在册档案在盘 + 被 AGENTS / WRITING-FOR-AGENTS / CONTRIBUTING 之一按仓库相对路径
    // 提到」变成红，并普查「名字像账本的新文件必须登记或带原因豁免」。真跑面故意窄（盲区写在门头）。
    "./scripts/assert-archive-pointers.mjs",
    // 2026-10-12 审计 §6.5 三条反向检测腿之①：技能源稿**围栏外**的「名字清单」必须落在本档
    // FAPI 真构件名册（或本档 vanilla 映射）里 —— 补 assert-skill-yarn-attest 只看围栏内的盲区
    // （F18：`mc-item/SKILL.md:15` 的散文名字清单里的不存在类名）。
    "./scripts/assert-prose-name-roster.mjs",
    // 之②：规则/技能里 `Registries.<MEMBER>` / `RegistryKeys.<MEMBER>` 的**字段级存在性** ——
    // 补 assert-rules-api-names 只判类名的盲区（`Registries` 类在各档都在，而 `Registries.ENCHANTMENT`
    // 自 1.21.1 起已改挂 `RegistryKeys`）。
    "./scripts/assert-registry-field-existence.mjs",
    // P0-A5（2026-11-04）：**工具名引用**门 —— 注册时传出去的 description / title（含 CLI list-tools 读的
    // 那份 schema 清单 description 与 prompts/templates.ts 的模板正文）里点名的「工具名形状」标识符，
    // 若不是已注册的工具名、且在 mcp-server/src/** 里也找不到别的出处 ⇒ 红。
    // 立门缘起 = 对标项目的反面教材：mcp-rogal 的 FakePlayersTool.java:48 写了不存在的
    // click_dialog_button、OpenScreenTool.java:74 把真名 options 写成 set_option ——
    // 模型会照着 description 去调不存在的工具，而这类缺陷此前**没有任何门**看得见。
    // 真值源两条交叉校验（registerTool 首参 ⇄ indexToolSchemas / waveToolSchemas 的 name，必须相等；
    // **不写死 89**，加工具是合法动作）；误报靠「src/** 里另有出处」这一层 + 棘轮基线（12 条，只许降）过滤；
    // 零写盘、不依赖 dist（直接读 src 源码）。自带 --selftest 三桶（投毒 / 对照 / 活性腿；
    // 臂数一律以该门 --selftest 末行现印为准，此处不写死；全内存夹具，不 spawn）。
    "./scripts/assert-tool-name-refs.mjs",
    // T41 选项 B（2026-11-20）：bandd_playtest 可读 `.java` 单一真值源（mcp-server/playtest-mod/）↔
    // 派生文件 src/generators/playtest-mod-{core,adapters}.ts 逐字节防漂移门（只读零写盘，自带纯内存 --selftest）。
    "./scripts/assert-playtest-mod-sync.mjs",
  ];

const SELFTEST_GATES = [
    // 2026-10-30（R2 审计 WP8）：这两道此前只有 REAL_RUN_GATES 里的**真跑**腿 —— 假根投毒臂
    // （`MC_SKILL_*_TEST_ROOT` 钩子早就在，但没人为它写夹具）一次都没进过默认链 ⇒ 判据被改软时
    // 主流程照常打印 ok。本轮各补 `--selftest`：rules-match 1 正控 + 4 投毒（禁用形态 / pdm 当工具行为 /
    // 必备口径缺失 / 同行配对缺失），scaffold-selfcheck 1 正控 + 5 投毒（A1–A5 各一记）。
    // 条数一律以各门 `--selftest` 现印为准（本数组既有规矩）。
    "./scripts/assert-rules-match-tool.mjs",
    "./scripts/assert-scaffold-selfcheck.mjs",
    // 2026-10-30（R2 审计 WP8）：钉值声明门的判据活性（干净必绿 / 错值必红且红在该键 / 反例行跳过）。
    "./scripts/assert-scaffold-pin-claims.mjs",
    // S16/T8（第 27 轮）：这两道此前只有「从外面投毒」（yarn-slurp 靠 test-scripts §#16 写盘夹具；
    // skill-mirrors 连外面投毒都没有）。现在各自带内存 `--selftest`，接进默认链，条数照例不写死。
    "./scripts/assert-no-yarn-json-slurp.mjs",
    "./scripts/assert-skill-mirrors.mjs",
    "./scripts/assert-corpus-semantics.mjs",
    "./scripts/assert-forge-blockshape-family.mjs",
    "./scripts/assert-forge-1182-registry-consts.mjs",
    "./scripts/assert-rule-ledger.mjs",
    // 2026-09-20 W5-3：人在环判据的自证（畸形模板文本必须当场红）。
    "./scripts/assert-workflow-hitl.mjs",
    // 2026-09-20 W1-4：javadoc 双向差判据的自证（畸形快照必须当场红）。
    "./scripts/assert-javadoc-index-parity.mjs",
    // 2026-09-20 W5-5：裁定钉的自证（规则被删必须当场红）。
    "./scripts/assert-w55-hygiene-rulings.mjs",
    // 2026-09-21 W3-2：Java 形状判据的自证（未声明标识符 / super(null) / 构造实参不符必须当场红）。
    "./scripts/assert-rule-java-shapes.mjs",
    // 2026-10-20（审查 §四 #15/#16/#17 的根因）：吐 Java 的生成器模块必须能过编译器，**且受守护模块
    // 必须仍在 tsconfig include 的面内**。它原先只在 REAL_RUN_GATES（只跑主流程），没有 selftest ——
    // 于是「include 被改成子集 ⇒ 静默变窄」这条没人钉。5 臂：模板反引号 / 未闭合模板 两记语法投毒 +
    // 合法插值对照 + ①include 内语法错必红 + ②include 外语法错必绿（后者证明前者非恒红装饰）。
    // 臂数与三桶计数一律由该门自印，此处不写死（沿用本数组既有规矩）。
    "./scripts/assert-generator-template-safety.mjs",
    // 2026-10-21：**产物级** Java 符号门（P0 回归催生）。判据纯函数 `findUnresolvedSymbols`；
    // 自证覆盖「少一行 import / extends 未 import / 形参类型未 import」三种投毒，
    // 以及两条「不该报」的对照（通配 import 弃权、java.lang 白名单）。
    // ⚠ 例数一律以该门 `--selftest` 现印为准，此处不写死（本仓 test-harness R-2 会抓）。
    "./scripts/assert-generator-java-symbols.mjs",
    // 2026-09-20 裁定③：mappings 键判据的自证（含围栏不声明 / alt 无披露块必须红）。
    "./scripts/assert-skill-mappings-key.mjs",
    // 2026-09-20 F-K1：verbatim 判据的自证（极性反转 / 子串放过 / 散文也判必须红）。
    "./scripts/assert-verbatim-support.mjs",
    // 2026-09-21 F1：上游清单判据的自证（缺页 / 缺首页 / 空清单 / 残表 / 导航来源必须红）。
    "./scripts/assert-upstream-chapters.mjs",
    // 2026-09-21 链位收口：S20 判据的自证（裸写盘 / 未 import guard / 异步写盘 / 豁免依据失效必须当场红）。
    "./scripts/assert-script-write-guard.mjs",
    // 2026-09-22 ②：出处/形状判据的自证（缺 source / 锚点垃圾 / 错档 / 混 build / raw 下非 .md 残留 /
    // 整版无正文率超阈 / 天花板参数失效 / 碰撞后缀被误判 ⇒ 各例都必须当场红，且红在该当的原因上）。
    "./scripts/assert-javadoc-build-provenance.mjs",
    // `L56` 甲′门的自证：尺寸缩 / 前缀丢失 / **全档测不到**（`every()` 在空集上为真 = 装饰性判据，
    // 我本轮的探针就栽过这个形状）各必须红，另须一条干净放大的正控绿。
    "./scripts/assert-limit-monotony.mjs",
    // 上面那道的自证（含「假离线 via=curl 必须红」「全档测不到必须红」），
    // 与本门自带的两组真生产坏载荷反证腿（404 / HTML 壳）互补：前者判「判据会不会说谎」，后者判「判据咬不咬得住真载荷」。
    "./scripts/assert-upstream-limit-shape.mjs",
    // 上面两道新门的自证（2026-09-27 裁定 L76② / L77①+②）——**只列臂名，组数一律不在这里写死**：
    // registry 门管「坏 limit 被放行必须红」「totalMatches 报成窗口条数必须红」「两档全空 = 判据没跑必须红」，
    // 另带 argv 白名单两臂（认 `--selftest` 的正控 + `--census` 必须进 unknown 的投毒）；
    // 候选窗门管「摘掉 candidatesTotal」「真池数小于样本」「豁免清单增长」各必须红，另带判据 6（全局反查腿未跑即红）／
    // 判据 7（`classes.official` 冒出 >1 组即红并要求删豁免 #2）／判据 8（派生表整张缺席即红）三族臂。
    // ⚠ 为什么改成不写数：本注释原来抄过两道门当时的组数与正控/投毒拆分，而两门后来各加过臂 ⇒ 抄的那份立刻过期，
    // 属 `L76–L81` 那条「披露位 ≠ 实测量」家族（`assert-test-harness` 的 R-5 现在会抓这一形状，别再用另一种写法绕过去）。
    // 分母唯一真值源 = 各门 `--selftest` 末行「自检 N/N 通过（x 正控 + y 投毒，分母现数）」；本链不钉等式（`:2476` 的地板是数组长度下界）。
    "./scripts/assert-registry-limit-window.mjs",
    "./scripts/assert-mapping-candidate-total.mjs",
    // 2026-09-22 裁定④：基岩「版本更新说明」= 打标签 + 检索降权（不删页、不拉黑）。真跑腿核
    // 三方 tag 拼写一致（生产者 / src / dist）+ 在盘索引与生产者判据逐条相等 + 降权只重排不过滤。
    "./scripts/assert-bedrock-genre-demote.mjs",
    // 2026-09-22 裁定④（members 接线）：判据⑦的稳定计数源对账 —— 计数掉一条 / label 连不上 /
    // 成员小节被截断或降级 / 源文件留痕缺失，各必须当场红（夹具 + 干净正对照；例数由该门自印）。
    "./scripts/assert-bedrock-scriptapi-members.mjs",
    // 2026-09-22 裁定③：孤儿记录判据的自证（版本错档 / 记录过期 / 点名的页还在盘上 /
    // 单边删只剩镜像 / 留痕缺时间戳 / 既没对账也没失败记账，各必须当场红）。
    "./scripts/assert-javadoc-orphan-record.mjs",
    // S22 步1：双链路同答判据的自证（session 多吐 / resolve 多吐 / 同数不同名 / 采集 0 份 /
    // mcVersionsByPlatform 零声明 / COMBOS 被砍 / COMBOS 无 quilt，各必须当场红 + 一条正对照须绿）。
    "./scripts/assert-lib-session-resolve-parity.mjs",
    "./scripts/assert-community-attribution.mjs",
    // A8（2026-09-24）：覆盖门的判据自证（①红 / ②红 / 缺 test 脚本红线，共 5 态）。
    "./scripts/assert-test-chain-coverage.mjs",
    // 第 36 轮：表形门的判据自证（第三列缺失 / 第三列为空 / 号序乱（现盘真发生过）/ 重号 / 跳号 / 首号≠1 /
    // 正则采 0 行 ⇒ COLLECTOR_RETURNED_ZERO / 锚改名 ⇒ ANCHOR_MISSING / 截断到地板下，各必须红；
    // 另三记**不判对照**须绿：合法改词（去掉时效串）不红、合法加一行不红（地板只 `<`）、现盘逐字副本绿）。
    "./scripts/assert-backlog-table-shape.mjs",
    // 清尾①（2026-09-25）：未版本化现行页判据的自证（跨档改写 / 时间戳缺或重 / 警告删 / 未登记页 / 整页缺失 ⇒ 必红）。
    "./scripts/assert-quilt-unversioned-wiki.mjs",
    // 清尾③（2026-09-25）：qsl-verified 索引侧 sha256 对账判据的自证（缺失 / 过期 / l1 缺条目 / 解析失败 ⇒ 必红）。
    "./scripts/assert-qsl-verified-sync.mjs",
    // §6.8 缺口②（2026-09-25）：跨层名门的自证（四腿判据 / 层推导 / 代码位抽取 / 端到端先红后绿；例数由该门自印）。
    "./scripts/assert-cross-layer-names.mjs",
    // S16/t9（第 46 轮）：assert-powershell 的 in-gate 自检（三桶：投毒必红 + 反退化断言 + 正对照，各桶例数由该门自印，
    // 全内存、不 spawn powershell）。本数组是 selftest 面的唯一真值源 ⇒ 必须登记在此；
    // 上面 #14a 块另跑一次并**加了三桶计数地板**（本数组的循环只判 rc，掏空例数它看不见），两处不重复。
    "./scripts/assert-powershell.mjs",
    // S1′ 残差收口（2026-09-25）：rejection-codes 门的自证（夹具：各档锚点各归其码 +
    // 兜底通道活着 + 空 errors 落兜底 + 扫描器位数/未判定；计数现算不写死）。
    "./scripts/assert-generator-rejection-codes.mjs",
    // 未做③（2026-09-26）：Forge 1.17+ SRG 成员层的解析器自洽门（夹具 4 类/3 方法行/4 字段行，
    // 上游件↔入库件逐行同答 + era/形状/消费面/在盘三方对账；11 记投毒含 1 记真输入投毒）。
    "./scripts/assert-forge-srg-ingest.mjs",
    // L72①（2026-09-26）：AT 示例行同答门的自证（9 记投毒 + 1 正对照，夹具 8 档/16 行全内存，
    // 投毒不碰仓库；正对照那条在两臂都必须绿，用来区分「门有牙」和「脚本自己崩了」）。
    "./scripts/assert-forge-at-example.mjs",
    // 2026-10-12 审计 §6.5 反向检测腿之①/②：围栏外名字清单 vs FAPI 真构件名册（F18 类）、
    // 注册表字段级存在性（F19 类）。两门各自 --selftest 带纯函数夹具 + 真库/真名册活性腿。
    "./scripts/assert-prose-name-roster.mjs",
    "./scripts/assert-registry-field-existence.mjs",
    // S5′（2026-09-25）：库坐标门的自证（投毒必红 + 不判红对照 + 真实输入正对照三桶，例数由该门自印；
    // 全内存 + 一次性临时根，不联网、不改仓内快照）。实测 rc=0 / 114–195 ms。
    "./scripts/assert-lib-coord-snapshot.mjs",
    // S16/t9 最后一条腿（第 47 轮，2026-09-25）：F145 方块 Material 门的 in-gate 自检
    // （三桶：投毒必红 + 反退化断言 + 正对照，例数由该门自印；全内存、不读档面、不落盘）。
    // 补它之前该门全文 `--selftest` 命中 0，其五个 MC_SKILL_MAT_* 钩子全仓只有文件自己读
    // ⇒ 装饰性投毒口。三桶计数地板长在门内（本数组的循环只看 rc，掏空例数它看不见）。
    "./scripts/assert-forge-1204-material.mjs",
    // L89 执法腿的自证（2026-09-27）：该门带正控 / 投毒 / 反证三桶臂（checkWiring 各一记，例数由该门自印），
    // 并把「三桶例数地板」长在门内 —— 本数组的循环只看 rc，掏空 cases 它看不见，所以门必须自己判红
    // （两臂活证：原样 rc=0、砍到只剩 1 条正控 ⇒ rc=1 且点名三桶塌陷）。
    "./scripts/assert-total-semantics-wording.mjs",
    // 2026-09-28 切片 22（用户点名「pins 的『每条必须有 basis+asOf』挂入形状类门」）：这道门的**真跑**腿
    // 本来就在上面 §S18/S19 数组里，但它的内存投毒臂（pins 缺 basis / 缺 asOf / 日期形坏 / 借邻版 /
    // 档不存在 / 非 JSON / 文件缺席 / 零条目 / 消费者锚点消失 / 调用方未接线）以前只有人手跑 `--selftest`
    // 才响 ⇒ 在默认链上等于装饰。臂数一律不在这里抄（分母唯一真值源 = 该门 `--selftest` 末行，属 `L76–L81`
    // 那条「披露位 ≠ 实测量」家族，`assert-test-harness` R-5 现在会抓这一形状）。
    "./scripts/assert-bedrock-script-api-pin.mjs",
    // 任务 B ⑷（2026-10-01）：playtest_intent 门的判据活性自证（21 记投毒 + 4 正对照，例数由该门自印）：
    // 菜单禁列被掏空 / strict 混入 tp / 预算负数 / 真源漂移 / 执行器摘 FORBIDDEN、摘 fail-closed、摘预算判红、
    // 摘 waitintent 步、mine 长出成功分支 / 假实现全 ok 必被矩阵咬住 / 证据 11 项 invariant 逐条投毒 ——
    // 各必须当场红，另四条正对照须绿（分母唯一真值源 = 该门 `--selftest` 末行）。
    "./scripts/assert-playtest-intent-gate.mjs",
    // 2026-10-10：作者规范门的判据活性自证（J1 三形投毒 / J2 过期路径与围栏与占位符出局 /
    // J3 棘轮升-基线缺-孤儿条目 / 豁免漂走与 basis 坏形，臂数不在这里抄 —— 分母唯一真值源 = 该门
    // `--selftest` 末行「N 通过（x 正控 + y 投毒 + z 反退化）」）。
    "./scripts/assert-authoring-lint.mjs",
    // 2026-10-09：档案指针门的两向自证（P1 缺失 / P2 无提及 / P2 README 替代 / P3 缺面 / 围栏两向 /
    // P4 未在册两向 —— 臂数不在这里抄，唯一真值源 = 该门 `--selftest` 末行）。
    "./scripts/assert-archive-pointers.mjs",
    // `L3` 落地门（2026-09-30 B8，台账 closed）的判据活性自证：处数=0 / 处数=2 / 两条 needle 各缺 /
    // 落错文件各必红，另两记正对照（唯一处 + 双 needle 绿、注释里的写法不计绿）；例数由该门 `--selftest` 末行自印。
    "./scripts/assert-iserror-anchor.mjs",
    // 2026-10-21（审查 mcp-gates F-1/F-7/F-9）：这三道此前**没有**自证 —— 断言写歪/被改软时
    // 默认链只会照常打印 ok。各自补**内存**投毒臂（不 spawn ⇒ 不撞本沙箱的 spawnSync EPERM 边界）。
    // 条数一律以各门 `--selftest` 现印为准，此处不写死（本数组既有规矩）。
    "./scripts/assert-signature-face-integrity.mjs",
    "./scripts/assert-sync-normalizers.mjs",
    "./scripts/assert-cli-quick.mjs",
    // 2026-10-30（R2 审计 WP4）：服务端面规则载体的出处门此前只有主流程（REAL_RUN_GATES），
    // 判据 ⑧⑨⑩（`paper/<ver>/applicability.json` 是单一来源、md 必须由它渲染、counts 与 rows 现算一致）
    // 的自证臂没有跑过 —— 补进本数组；条数一律以该门 `--selftest` 现印为准。
    "./scripts/assert-server-rules-integrity.mjs",
    // P0-A5（2026-11-04）：工具名引用门的判据活性自证。投毒桶按臂名逐条留：发明名 click_dialog_button /
    // 近名真名 set_option / 少一个字母 search_forge_doc / 两条真值源漂移 / 基线陈旧条目 / 棘轮上界被抬 /
    // 钉住条数超上界 / 台账缺 reason-sites / 相邻字面量粘连造出假名 / title 面确实进抽取；
    // 另有对照桶与一条真盘真值源活性腿。**臂数一律以该门 --selftest 末行现印为准，此处不写死**（R-5）。
    "./scripts/assert-tool-name-refs.mjs",
    // T41 选项 B（2026-11-20）：bandd_playtest 可读 `.java` 单一真值源（mcp-server/playtest-mod/）↔
    // 派生文件 src/generators/playtest-mod-{core,adapters}.ts 逐字节防漂移门（只读零写盘，自带纯内存 --selftest）。
    "./scripts/assert-playtest-mod-sync.mjs",
  ];

/**
 * §S4 · 门链**四数普查**：把「盘上 K / 可达 P / 真跑 N / selftest M」四把分母算在一起、打印在一起、断言在一起。
 *
 * 一道没人跑的门比没有门更糟：它本地手跑绿、CI 也「绿」，但坏数据照样入库。
 * 四门（G1–G4）都是这个形状，所以把「可达性」本身钉成断言。
 *
 * ⚠️ 口径（第 23、25 轮两次把本块旧打印「N 道 assert-* 全部可达」读成「这些门都跑过了」，
 * 本轮把「靠人读措辞」换成机制）：
 *  - `K` 盘上 = `readdirSync(scripts)` 全量（沿用原有口径，不另起一摊）。
 *  - `P` 可达 = 该名字出现在任一 `test-*.mjs` 或 `package.json` 里 ⇒ **被引用**，不是被执行。
 *  - `N` / `M` = §S18/S19 与 W1-2 两个块**逐道 spawn** 的那两条数组的**去重长度**（数组本身是唯一真值源，
 *    本块只读它的 `length`，绝不重抄名单——重抄 = 造第二个真值源，必然漂，见 CONTRIBUTING_LIST.md `L13`/`L18`）。
 *  - `Z` = 名字出现在**本文件源码**里、却**不在**那两条数组中的门 ⇒ 它们由本文件的**其它编号块/散块**
 *    现 spawn（`#16` 的 yarn-slurp、`#20/#21/#22` 的 mixin-shape / ban-vs-example / doc-absence-claims 等），
 *    所以 **`K − N` 不是「只由 npm test 覆盖」的道数**。第 26 轮的打印就是拿 `K − N` 算这道差，
 *    把 `Z` 那批说成「本块不跑 ⇒ 只有 npm test 跑」——一个制造过度解读的口径错（本轮改成扫描现算）。
 *  - `Y` = 盘上 `assert-*.mjs` 里**本文件源码任何位置都没出现其文件名**的道数（子串 presence，天然覆盖
 *    数组项 / `new URL("./scripts/…")` / 任何 spawn 形 / 注释点名）。`Y` 才是「本文件完全没碰过」那批。
 *  等式只留真该等的那条：`P === K`。`N` / `M` / `Y` 一律下界（`<` 才红）：等式棘轮（反面教材 =
 *  `assert-forge-1182-registry-consts.mjs` 的 `now === pinned`）会让下一次**合法**加门/挪门必红。
 *  `Y` 的下界另配一记**差分对照**（投毒④）证明扫描是活的：往 `selfBlob` 夹具里追加一条 spawn 形引用，
 *  `Y` 必须 −1 且仍绿；只按下界的话，「扫描恒不命中 ⇒ Y=K」与「扫描恒命中 ⇒ Y=0」都不会自己现形。
 */
const FLOOR_REAL_RUN = 30; // 口径 = REAL_RUN_GATES 去重长度（真实值以本链 §S4 自印行「真跑 N 道」为准，会随加门漂）；地板是下界（< 才红），非等式
const FLOOR_SELFTEST = 15; // 口径 = SELFTEST_GATES 去重长度（真实值以本链 §S4 自印行「selftest M 道」为准，会随加门漂）；地板是下界，非等式
const FLOOR_UNREF = 6; // 口径 = 盘上 assert-*.mjs 中「本文件源码零出现（按词边界判引用）」的道数；实测 8；下界，非等式（合法把某道门挪进本文件 spawn 块会让 Y 降，不该红）⇒ 地板取实测 − 2 余量

/**
 * 纯函数：输入（盘上清单 / 全 test-*.mjs+package.json 的引用 blob / **本文件自身源码** / 两条数组）
 * 与三个地板全部可注入 ⇒ 四记投毒只在内存夹具上做，不碰任何生产文件
 * （形状同 `assert-community-attribution.mjs` 的 `evaluate(accessor)`）。
 * @returns {{K:number,P:number,N:number,M:number,Z:number,Y:number,yNames:string[],orphans:string[],errors:string[]}}
 */
function censusChain({ diskGates, blob, pkg, selfBlob, realRun, selftest, floorReal, floorSelf, floorUnref }) {
  const K = diskGates.length;
  // 引用判据用**词边界**而非裸子串（2026-10-30 R2 审计）：`assert-a.mjs` 是 `assert-a.mjs.bak`
  // 的前缀 ⇒ 裸 `includes` 会把「只提过一个更长的名字」读成「这道门被引用了」（Y 假降 / P 假升）。
  // 前瞻排除 `[\w.-]`：文件名后接引号、`)`、`"` 等结构字符才算真出现。
  const mentions = (hay, g) => new RegExp(`${g.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w.-])`).test(hay);
  const orphans = diskGates.filter((g) => !mentions(blob, g) && !mentions(pkg, g));
  const P = K - orphans.length;
  const N = new Set(realRun).size;
  const M = new Set(selftest).size;
  const yNames = diskGates.filter((g) => !mentions(selfBlob, g));
  const Y = yNames.length;
  const inArrays = new Set([...realRun, ...selftest].map((p) => String(p).split("/").pop()));
  const Z = diskGates.filter((g) => mentions(selfBlob, g) && !inArrays.has(g)).length;
  const errors = [];
  if (orphans.length > 0)
    errors.push(`可达性: 以下门禁没有任何调用方 ⇒ 手跑绿也不会进 npm test：\n${orphans.join("\n")}`);
  if (P !== K) errors.push(`可达性: 可达 P=${P} ≠ 盘上 K=${K}`);
  if (N < floorReal)
    errors.push(`真跑: §S18/S19 数组 N=${N} < 地板 ${floorReal} ⇒ 有人从默认链上摘门（数组=唯一真值源）`);
  if (M < floorSelf)
    errors.push(`selftest: W1-2 数组 M=${M} < 地板 ${floorSelf} ⇒ 判据死活的自证不再被默认链跑到`);
  if (Y < floorUnref)
    errors.push(`本文件未引用: Y=${Y} < 地板 ${floorUnref} ⇒ 引用扫描多半失效（selfBlob 读到空数组会退化成「盘上门全被本文件跑」的假话）`);
  return { K, P, N, M, Z, Y, yNames, orphans, errors };
}
{
  const { readdirSync } = await import("node:fs");
  const SCRIPTS = jpath(import.meta.dirname, "scripts");
  const gates = readdirSync(SCRIPTS).filter((f) => /^assert-.*\.mjs$/.test(f)).sort();
  const tests = readdirSync(import.meta.dirname).filter((f) => /^test-.*\.mjs$/.test(f));
  const blob = tests.map((t) => readFileSync(jpath(import.meta.dirname, t), "utf8")).join("\n");
  const pkg = readFileSync(jpath(import.meta.dirname, "package.json"), "utf8");
  // 本文件**自身**源码：Y/Z 的判据面（第 26 轮没有这一路，只能拿 K−N 猜差额 ⇒ 猜错了）。
  const selfBlob = readFileSync(import.meta.filename, "utf8");
  assert.ok(
    selfBlob.length > 100_000,
    `selfBlob 只有 ${selfBlob.length} 字符 ⇒ 本文件源码没读到，Y/Z 全是垃圾数（宁可红，不可假绿）`,
  );
  const prod = censusChain({
    diskGates: gates,
    blob,
    pkg,
    selfBlob,
    realRun: REAL_RUN_GATES,
    selftest: SELFTEST_GATES,
    floorReal: FLOOR_REAL_RUN,
    floorSelf: FLOOR_SELFTEST,
    floorUnref: FLOOR_UNREF,
  });
  assert.equal(prod.errors.length, 0, `§S4 门链四数普查不通过：\n${prod.errors.join("\n")}`);

  // 反身自证（新腿必须能红）。2026-09-19（N3/N5/N9c 批次）留下的口径：去掉某门在 blob/pkg 里的
  // **全部**出现（原用 String.replace 只去首个，一门在同一宿主被调两处时自证会静默失效）。
  const probe = gates[0];
  const strip = (text) => text.split(probe).join("");
  const base = {
    diskGates: gates,
    blob,
    pkg,
    selfBlob,
    realRun: REAL_RUN_GATES,
    selftest: SELFTEST_GATES,
    floorReal: FLOOR_REAL_RUN,
    floorSelf: FLOOR_SELFTEST,
    floorUnref: FLOOR_UNREF,
  };
  // 「红在哪句话」必须印出来：否则「投毒能红」又是一句只有作者自己看得见的自述。
  const firstRed = (label, c, pred, notRedMsg) => {
    const m = c.errors.find(pred);
    assert.ok(m, `${label} 打不红 ⇒ ${notRedMsg}`);
    return m.replace(/\n/g, " ⏎ ");
  };
  // 投毒①（可达腿）：摘掉一道的引用 ⇒ 必须红，且红在该门的名字上。
  const redReach = firstRed(
    "投毒① 可达腿",
    censusChain({ ...base, blob: strip(blob), pkg: strip(pkg) }),
    (e) => e.includes(probe),
    `删掉 ${probe} 的引用后仍然全绿`,
  );
  // 投毒②（N 地板腿）：把真跑地板抬到数组不可能达到的高度 ⇒ 必须红。
  const redFloorN = firstRed(
    "投毒② N 地板腿",
    censusChain({ ...base, floorReal: prod.K + 1 }),
    (e) => e.startsWith("真跑:"),
    `地板抬到 ${prod.K + 1} 仍不报`,
  );
  // 投毒③（M 地板腿）：selftest 数组删一项 + 地板取真实 M ⇒ 必须红。
  // 真实地板留 15（实测值减一点）是**故意的**：单掉一道不会红（下界不脆）；这里把地板抬到实测 M
  // 只为证明那条 `<` 判据本身活着，不是恒真。
  const redFloorM = firstRed(
    "投毒③ M 地板腿",
    censusChain({ ...base, selftest: SELFTEST_GATES.slice(0, -1), floorSelf: prod.M }),
    (e) => e.startsWith("selftest:"),
    "selftest 数组删一项后仍不报",
  );
  // 投毒④（L22 新增·N 地板的**数组侧**）：把真跑数组整段截到地板以下 ⇒ 红在同一条 `真跑:` 上。
  // ⚠️ 口径：写单要的是「摘一项必红」，但 `N ≥ 地板` 是**下界**、地板按实测 32 减了 2 ⇒ 单摘一道
  // 按设计不该红（等式棘轮反面教材见上）。所以这一记截到 `FLOOR_REAL_RUN - 1` 道，证明的是
  // 「数组缩水这条路真能红」，与投毒②（抬地板那条路）互补。
  const redShrink = firstRed(
    "投毒④ N 数组截断",
    censusChain({ ...base, realRun: REAL_RUN_GATES.slice(0, FLOOR_REAL_RUN - 1) }),
    (e) => e.startsWith("真跑:"),
    `真跑数组截到 ${FLOOR_REAL_RUN - 1} 道仍不报 ⇒ N 根本没在数数组`,
  );
  // 投毒⑤（L22 新增·可达**等式**侧）：盘上凭空多一道没人引用的门 ⇒ 必须红在 `P === K`。
  // 名字运行时拼出来：写成字面量的话它就真出现在本文件源码里 ⇒ 被 blob 认成"有引用"，夹具当场失效。
  // 只看等式那一行（孤儿清单那一行由投毒① 证），否则 find 会先命中① 同款文案、白证一次。
  const ghost = "assert-" + "zz-ghost-gate" + "-r27.mjs";
  const redGhost = firstRed(
    "投毒⑤ 凭空假门",
    censusChain({ ...base, diskGates: gates.concat([ghost]) }),
    (e) => e.startsWith("可达性: 可达 P="),
    `${ghost} 无人引用却不报 P≠K ⇒ 那条等式是摆设`,
  );
  assert.match(redGhost, /P=\d+ ≠ 盘上 K=\d+/, `投毒⑤ 没落在等式上：${redGhost}`);
  assert.ok(!blob.includes(ghost) && !pkg.includes(ghost), `幽灵门夹具失效：${ghost} 竟被 blob/pkg 引用`);
  // 不判对照 A（防等式棘轮）：只增不减 —— 模拟合法加一门进真跑数组，必须仍绿。
  const extra = gates.find((g) => !REAL_RUN_GATES.some((p) => p.endsWith(g)));
  assert.ok(extra, "找不到「盘上有、真跑数组里没有」的门 ⇒ 对照例失效，本块须重设计");
  const control = censusChain({ ...base, realRun: REAL_RUN_GATES.concat([`./scripts/${extra}`]) });
  assert.equal(
    control.errors.length,
    0,
    `合法加一门（${extra}）被判成红 ⇒ 地板退化成了等式：\n${control.errors.join("\n")}`,
  );
  // 不判对照 B（L22 新增·证明 Y 是**扫描**来的、不是拿两条数组算的）：把 Y 里的一道门改成
  // 「本文件某编号块现 spawn」的形状（只动 selfBlob 夹具，两条数组一字未动）⇒
  // Y 必须 −1、Z 必须 +1、N/M 不变、errors 仍 0（合法挪门不该红）。
  const y0 = prod.yNames[0];
  assert.ok(y0, `Y=${prod.Y} 为空 ⇒ 本文件声称 spawn 了全部 ${prod.K} 道门，与 §S18/S19 数组长度矛盾`);
  const spawnedNow = selfBlob + `\nspawnSync(node, [fileURLToPath(new URL("./scripts/${y0}", import.meta.url))]);\n`;
  // ⚠ 2026-10-21 修正（F-7/F-9 挂载时暴露）：本对照证的是「Y 是**扫出来的**」这个**差分**性质，
  // 不是 Y 的地板。此前沿用生产地板 ⇒ 只要合法加门把 prod.Y 压到 FLOOR_UNREF+1 以下，
  // 这条对照就会自己红（本轮把 assert-sync-normalizers / assert-cli-quick 两道挂进 SELFTEST_GATES，
  // 它们的文件名出现在本文件 ⇒ Y 由 10 降到 8，控制组算得 7 < 地板 8）。故对照组显式把地板降到 0，
  // 只留差分断言；地板本身仍由生产调用守着（另有投毒②③④三记证地板能红）。
  const ctrlY = censusChain({ ...base, selfBlob: spawnedNow, floorUnref: 0 });
  assert.equal(ctrlY.errors.length, 0, `把 ${y0} 挪进本文件 spawn 块被判红 ⇒ Y 退化成了等式：\n${ctrlY.errors.join("\n")}`);
  assert.equal(ctrlY.Y, prod.Y - 1, `Y 不随引用面变化（${prod.Y}→${ctrlY.Y}）⇒ Y 不是扫本文件源码算的`);
  assert.equal(ctrlY.Z, prod.Z + 1, `Z 不随引用面变化（${prod.Z}→${ctrlY.Z}）⇒ Z 不是扫本文件源码算的`);
  assert.equal(ctrlY.N, prod.N, "对照 B 不该动 N");
  assert.equal(ctrlY.M, prod.M, "对照 B 不该动 M");

  console.log(
    `  §S4 门链四数: 盘上 ${prod.K} 道 assert-* · 可达 ${prod.P} 道（= 被 ${tests.length} 个 test-*.mjs + package.json 引用，不是被执行）· ` +
      `两条数组逐道 spawn：§S18/S19 真跑 ${prod.N} 道 · W1-2 selftest ${prod.M} 道`,
  );
  console.log(
    `    口径: N/M = **这两条数组**的去重长度；另有 Z=${prod.Z} 道在本文件其它编号块/散块里现 spawn（不被两条数组计入）；` +
      `本文件完全未引用 Y=${prod.Y} 道（列名：${prod.yNames.join(", ") || "无"}）`,
  );
  console.log(
    `    断言: P===K（唯一等式）· N≥${FLOOR_REAL_RUN} · M≥${FLOOR_SELFTEST} · Y≥${FLOOR_UNREF}（三条下界，实测 N/M/Y=${prod.N}/${prod.M}/${prod.Y}）`,
  );
  console.log(`    投毒① 可达腿（摘掉 ${probe} 的全部引用）红在: ${redReach}`);
  console.log(`    投毒② N 地板腿（地板抬到 K+1=${prod.K + 1}）红在: ${redFloorN}`);
  console.log(`    投毒③ M 地板腿（selftest 数组删一项、地板取实测 M=${prod.M}）红在: ${redFloorM}`);
  console.log(
    `    投毒④ N 数组截断（真跑数组砍到 ${FLOOR_REAL_RUN - 1} 道，证明数组侧能红）红在: ${redShrink}`,
  );
  console.log(`    投毒⑤ 凭空假门（盘上加一道 ${ghost}，名字运行时拼出）红在: ${redGhost}`);
  console.log(
    `    对照·不判A 只增不减（真跑数组再加 ${extra} ⇒ N=${prod.N + 1}）errors=${control.errors.length} ⇒ 仍绿`,
  );
  console.log(
    `    对照·不判B 引用面挪门（${y0} 追加一条 spawn 形引用）Y=${prod.Y}→${ctrlY.Y} · Z=${prod.Z}→${ctrlY.Z} · N/M 不变 · errors=${ctrlY.errors.length} ⇒ 仍绿`,
  );
}

/**
 * §S18/S19 · 两道新门的**真跑**（不只是被字符串引用骗过门串链）。
 * 串链断言只保证「有人提到这门」，这里保证「npm test 真的跑过它一次」。
 */
{
  const { spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  for (const gate of REAL_RUN_GATES) {
    const GATE = fileURLToPath(new URL(gate, import.meta.url));
    const r = spawnSync(process.execPath, [GATE], {
      encoding: "utf8",
      windowsHide: true,
      env: { ...process.env },
    });
    assert.equal(
      r.status,
      0,
      `${gate} 真跑失败（rc=${r.status}）：\n${String(r.stdout || "").slice(0, 800)}${String(r.stderr || "").slice(0, 400)}`,
    );
  }
  // W1-2（2026-09-19）：以下这些门自带 --selftest 投毒自证，把自证也接进默认链 ——
  // 条数**不写死**（2026-09-19 接线时是 4 道，此后按轮递增；写死必然过期，见 CONTRIBUTING_LIST.md §未排期清单 L18）。
  // 本块跑几道**不在这里自述**：上面 §S4 的「门链四数」行现算现印（盘上 K / 可达 P / 真跑 N / selftest M），
  // 那两条数组（`REAL_RUN_GATES` / `SELFTEST_GATES`）是唯一真值源，地板断言也在那一块里。
  // 上面的「真跑」只证明**数据**绿；「selftest」才证明**判据**活着（改瞎 banned 形态必须当场红）。
  // 原缺陷：selftest 只能手跑，默认链永远看不见判据死活。
  for (const gate of SELFTEST_GATES) {
    const GATE = fileURLToPath(new URL(gate, import.meta.url));
    const r = spawnSync(process.execPath, [GATE, "--selftest"], {
      encoding: "utf8",
      windowsHide: true,
      env: { ...process.env },
    });
    assert.equal(
      r.status,
      0,
      `${gate} --selftest 失败（rc=${r.status}）：\n${String(r.stdout || "").slice(0, 800)}${String(r.stderr || "").slice(0, 400)}`,
    );
  }
  // sweep81 C-6/C-2 附带的诚实性修正：此处原写死「共 7 道」（且逐名枚举），加入新门后立刻陈旧。
  // 按本仓规矩（CONTRIBUTING:212「文档不重述会腐烂的计数，只述口径」）去掉计数与逐名枚举：
  // 真跑面以**上面那个数组**为唯一权威，数组里每一道都在本块内被 assert.equal(rc,0) 咬住。
  console.log("  §S18/S19/S20/S25a/S30/S32/S34 新门真跑: 本块清单逐道 rc=0（含 sweep81 新增 blockshape-family 与 rule-ledger；权威=上方数组）");
}

/**
 * §A5/§idx · 两个 2026-09-14 新层的**投毒自检**：判死符号台账（A5）与 api-index 通道布局。
 * 每例先证明基线绿，再证明改一处必红 —— 门不投毒，就不知道它是否还活着。
 */
{
  const { spawnSync } = await import("node:child_process");
  const { mkdtempSync, writeFileSync, readFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { fileURLToPath } = await import("node:url");
  const { join } = await import("node:path");
  const tmp = mkdtempSync(join(tmpdir(), "mcp-gate-poison-"));
  // try/finally 而不是末尾裸 rmSync：六记 expect 任何一记抛错，摊位也得收（下面 finally 里还自证收干净）。
  try {
  const runGate = (rel, env) =>
    spawnSync(process.execPath, [fileURLToPath(new URL(rel, import.meta.url))], {
      encoding: "utf8",
      windowsHide: true,
      env: { ...process.env, ...env },
    });
  const expect = (label, rc, want) => assert.equal(rc, want, `${label}: rc=${rc} 期望 ${want}`);

  // A5 · 判死符号台账
  const LED = fileURLToPath(new URL("./scripts/data/scaffold-banned-symbols.json", import.meta.url));
  const led = JSON.parse(readFileSync(LED, "utf8"));
  const pk = Object.keys(led.packs)[0];
  const sym = Object.keys(led.packs[pk])[0];
  const p1 = join(tmp, "led-missing.json");
  const o1 = JSON.parse(JSON.stringify(led));
  delete o1.packs[pk][sym];
  writeFileSync(p1, JSON.stringify(o1));
  const p2 = join(tmp, "led-ghost.json");
  const o2 = JSON.parse(JSON.stringify(led));
  o2.packs[pk].GhostSymbolForPoison = "01-registry.mdc:1";
  writeFileSync(p2, JSON.stringify(o2));
  const p3 = join(tmp, "led-anchor.json");
  const o3 = JSON.parse(JSON.stringify(led));
  o3.packs[pk][sym] = "02-block.mdc:9999";
  writeFileSync(p3, JSON.stringify(o3));
  const G = "./scripts/assert-scaffold-rules-conflict.mjs";
  expect("A5 台账基线", runGate(G, { MC_SKILL_SCAFFOLD_SYMBOL_LEDGER: LED }).status, 0);
  for (const [tag, p] of [["少记", p1], ["多记", p2], ["锚点挪位", p3]]) {
    expect(`A5 判死符号台账投毒（${tag}）`, runGate(G, { MC_SKILL_SCAFFOLD_SYMBOL_LEDGER: p }).status, 1);
  }

  // api-index · 通道类名布局
  const IDX = fileURLToPath(new URL("../data/forge_1.16.5/extracted/api-index.json", import.meta.url));
  const idx = JSON.parse(readFileSync(IDX, "utf8"));
  const q1 = join(tmp, "idx-mojangpath.json");
  const i1 = { ...idx };
  i1["net/minecraft/world/level/Level"] = idx["net/minecraft/world/World"];
  writeFileSync(q1, JSON.stringify(i1));
  const q2 = join(tmp, "idx-renamed.json");
  const i2 = { ...idx };
  delete i2["net/minecraft/data/loot/BlockLootTables"];
  i2["net/minecraft/data/loot/BlockLoot"] = { methods: [], fields: [] };
  writeFileSync(q2, JSON.stringify(i2));
  const q3 = join(tmp, "idx-anchor.json");
  const i3 = { ...idx };
  delete i3["net/minecraft/loot/ItemLootEntry"];
  writeFileSync(q3, JSON.stringify(i3));
  const H = "./scripts/assert-index-channel-layout.mjs";
  expect("idx 布局基线", runGate(H, { MC_SKILL_INDEX_LAYOUT_TEST_INDEX: IDX }).status, 0);
  for (const [tag, p] of [["注入 Mojang 专属类", q1], ["改名 BlockLootTables", q2], ["删锚点", q3]]) {
    expect(`api-index 通道布局投毒（${tag}）`, runGate(H, { MC_SKILL_INDEX_LAYOUT_TEST_INDEX: p }).status, 1);
  }
  // 旧 SRG 档（1.7.10–1.12.2）成员分布地板（A5）：基线绿 + 折成「单类吞全部成员」必红。
  const IDX1122 = fileURLToPath(new URL("../data/forge_1.12.2/extracted/api-index.json", import.meta.url));
  const idx1122 = JSON.parse(readFileSync(IDX1122, "utf8"));
  const k1122 = Object.keys(idx1122);
  const foldM = [], foldF = [];
  for (const k of k1122) { foldM.push(...(idx1122[k].methods || [])); foldF.push(...(idx1122[k].fields || [])); }
  const folded = {};
  for (const k of k1122) folded[k] = { javadoc: null, methods: [], fields: [] };
  folded[k1122[0]] = { javadoc: null, methods: foldM, fields: foldF };
  const q4 = join(tmp, "idx-fold-1122.json");
  writeFileSync(q4, JSON.stringify(folded));
  expect("idx 旧档成员分布基线", runGate(H, { MC_SKILL_INDEX_LAYOUT_TEST_INDEX: IDX1122, MC_SKILL_INDEX_LAYOUT_TEST_INDEX_PACK: "forge/1.12.2" }).status, 0);
  expect("api-index 旧档成员分布投毒（全并进一类）", runGate(H, { MC_SKILL_INDEX_LAYOUT_TEST_INDEX: q4, MC_SKILL_INDEX_LAYOUT_TEST_INDEX_PACK: "forge/1.12.2" }).status, 1);
  console.log(
    "  §A5/§idx 投毒自检: 判死符号台账（基线绿 + 少记/多记/锚点挪位 3 记必红）· api-index 通道布局（基线绿 + Mojang 类注入/改名/删锚点 3 记必红 + 旧档成员分布 1 记必红）",
  );
  } finally {
    // 本块夹具 = 3 份 6.5MB api-index 投毒副本 + 3 份台账副本；此前从不清理 ⇒ 2026-09-25 实测盘上
    // 积累 226 个 %TEMP%\mcp-gate-poison-* / 4.13GB，每跑一轮 test:scripts 多一个。
    // maxRetries 是 Windows EBUSY 兜底（与 §S4-G4 收摊同一模式）；后面那记 assert 防「finally 写了但没删掉」悄悄绿。
    rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
    assert.ok(!existsSync(tmp), `§A5/§idx 摊位未收干净，残留：${tmp}`);
  }
}

/**
 * S9 · javadoc 落盘冲突计划（F123 根因侧）的负例测。
 *
 * 抓取器已用 planClassWrites 在写盘前摊开两类重复来源，但仓库里没有任何测试引用它：
 * 没有测试的修复等于没修，下次改抓取器时没人知道这条约束存在。
 * 历史包袱是盘上 1,490 个带空格括号后缀的 .md（旧自动改名产物，删除归数据拥有者）。
 */
{
  const jd = await import("./scripts/fetch-forge-javadoc.js");
  const { planClassWrites } = jd;
  const fails = [];
  const push = (name, fn) => {
    try {
      fn();
      console.log("  \u2714 S9 " + name);
    } catch (e) {
      fails.push(name + " :: " + e.message);
      console.log("  \u2718 S9 " + name + "\n      " + e.message);
    }
  };
  const dupUrl = [
    { name: "Foo", absUrl: "http://x/net/minecraft/Foo.html" },
    { name: "Foo", absUrl: "http://x/net/minecraft/Foo.html" },
  ];
  push('同 URL 出现两次只写一遍', () => {
    const r = planClassWrites(dupUrl);
    assert.equal(r.writes.length, 1, JSON.stringify(r.writes));
  });
  const diffUrlSameName = [
    { name: "Bar", absUrl: "http://x/p1/Bar.html" },
    { name: "Bar", absUrl: "http://x/p2/Bar.html" },
  ];
  push('异 URL 同名两份并存且后缀确定、无空格括号', () => {
    const a = planClassWrites(diffUrlSameName);
    const b = planClassWrites(diffUrlSameName);
    assert.equal(a.writes.length, 2, "冲突被吞掉，之后又会互相覆盖");
    const names = a.writes.map((w) => w.fileName);
    assert.equal(new Set(names).size, 2, "两个 writes 落在同一文件名：" + names.join(","));
    for (const n of names) {
      assert.ok(!/ \(\d+\)/.test(n), "复现了历史上的空格括号形态：" + n);
      assert.ok(/^[A-Za-z0-9_.~-]{1,120}\.md$/.test(n), "后缀不是纯 ASCII 定长片段：" + n);
    }
    assert.match(names[1], /~[0-9a-z]{1,6}\.md$/, "冲突后缀必须是 `~` + 短哈希（换成可读后缀即回到历史形态）");
    assert.deepEqual(names, b.writes.map((w) => w.fileName), "后缀不确定：同一输入两次结果不同");
    assert.ok(a.conflicts.length >= 1, "冲突没记进台账");
  });
  push('只差大小写的类名在大小写不敏感卷上也不互相覆盖', () => {
    const r = planClassWrites([
      { name: "Foo", absUrl: "http://x/p/Foo.html" },
      { name: "foo", absUrl: "http://x/p/foo.html" },
    ]);
    assert.equal(r.writes.length, 2, JSON.stringify(r.writes));
    const lower = r.writes.map((w) => w.fileName.toLowerCase());
    assert.equal(new Set(lower).size, 2, "仍会在不敏感卷上合并：" + r.writes.map((w) => w.fileName).join(","));
  });
  push('抓取器被 import 时不启动联网爬取 / 索引器被 import 时不重建索引', () => {
    // 这些脚本都在顶层读 argv 且带副作用（爬网 / mkdir / 写 index-l0-2 / process.exit）。
    // 本文件就 import 其中一个 ⇒ 没有直跑守卫时，npm test 等于真爬外网并写 data/。
    // 清单口径（不是"随便挑四个"）：`scripts/**` 下**顶层带副作用的生产者脚本**逐个登记。
    // 前三个是本文件直接 import 的（没守卫 ⇒ npm test 真爬外网）；forge-javadoc-indexer.js 目前没人 import，
    // 但它一被 import 就会在测试进程里重写六档 index-l0/1/2.json（覆盖刚落盘、尚未过一致性判据的产物），
    // 2026-09-22 补抓那轮顺着流水线核到时它正是"裸顶层跑完"的形态 ⇒ 补了守卫并要求在此挂住。
    for (const f of ["fetch-forge-javadoc.js", "fetch-fabric-wiki.js", "fetch-liteloader-wiki.js", "forge-javadoc-indexer.js"]) {
      const src = readFileSync(jpath(dirname(fileURLToPath(import.meta.url)), "scripts", f), "utf8");
      assert.match(src, /const invokedDirectly =/, `${f} 直跑守卫被摘掉 ⇒ import 它就等于 npm test 真爬外网/写真 data/`);
      assert.ok(!/^main\(\)/m.test(src), `${f} 又出现裸的顶层 main() 调用 ⇒ 守卫形同虚设`);
      assert.ok(!/^runAll\(\)/m.test(src), `${f} 又出现裸的顶层 runAll() 调用 ⇒ 守卫形同虚设`);
    }
  });
  push("孤儿真删必须留下可核对的凭据（_orphan-pruned.json 的形状）", () => {
    const { orphanPrunedRecord, PRODUCER_REV: rev } = jd;
    const rec = orphanPrunedRecord("1.12.2", ["net/A.md", "net/B.md"]);
    assert.equal(rec.version, "1.12.2", `留痕的档位字段错：${rec.version}`);
    assert.equal(rec.producerRev, rev, "留痕没带当前生产者修订 ⇒ 判据门「记录过期」那条腿会空转");
    assert.equal(rec.count, rec.files.length, `count 与 files 自相矛盾：${rec.count} vs ${rec.files.length}`);
    assert.ok(!Number.isNaN(Date.parse(rec.prunedAt)), `prunedAt 不是可解析时间：${JSON.stringify(rec.prunedAt)}`);
    assert.deepEqual(rec.files, ["net/A.md", "net/B.md"], "点名内容被改动 ⇒ 删除记录不再等于执行计划");
    assert.equal(orphanPrunedRecord("1.7.10", []).count, 0, "空清单的 count 必须是 0（缺字段 = 门的自洽判据判不出）");
  });
  push("旧式 javadoc 表格必须解析得出成员（2026-09-22 事故回归）", () => {
    const { parseClassPage, htmlToMarkdown } = jd;
    // 形状取自实抓：skmedix ForgeJavaDocs（jdk8 javadoc）—— 成员在 `table.memberSummary` 的
    // colFirst（修饰符与类型）+ colLast（`<code><span class="memberNameLink">名</span>(参数)</code>`），
    // 类声明在 `<hr><br><pre>public class …`。旧实现只匹配新式 `<pre class="memberSignatures">`，
    // 对这份 HTML 解析出 0 成员，于是整批 `--force` 把 1.8 万页正文刷成空壳（已回滚）。
    const old = [
      '<div class="description"><ul class="blockList"><li class="blockList">',
      '<dl><dt>All Implemented Interfaces:</dt><dd><a href="../Foo.html">Bar</a>&lt;<a href="../X.html">X</a>&gt;</dd></dl>',
      '<hr><br><pre>public class <span class="typeNameLabel">Block</span> extends <a href="../I.html">Impl</a>&lt;<a href="../X.html">X</a>&gt;</pre>',
      '<div class="block">Some prose.</div></li></ul></div>',
      '<ul class="inheritance"><li>java.lang.Object</li><li><ul class="inheritance"><li><a href="../I.html">Impl</a></li><li><ul class="inheritance"><li>net.minecraft.Block</li></ul></li></ul></li></ul>',
      '<h3>Constructor Summary</h3><table class="memberSummary"><tr><th class="colOne">Constructor</th></tr>',
      '<tr><td class="colOne"><code><span class="memberNameLink"><a href="#">Block</a></span>(<a href="#">Material</a>&nbsp;m)</code>&nbsp;</td></tr></table>',
      '<h3>Field Summary</h3><table class="memberSummary"><tr><th class="colFirst">Type</th><th>Field</th></tr>',
      '<tr><td class="colFirst"><code>static <a href="#">Map</a>&lt;<a href="#">String</a>&gt;</code></td><td class="colLast"><code><span class="memberNameLink">LOOKUP</span></code></td></tr></table>',
      '<h3>Method Summary</h3><table class="memberSummary"><tr><th class="colFirst">Modifier and Type</th><th>Method</th></tr>',
      '<tr><td class="colFirst"><code>protected static void</code></td><td class="colLast"><code><span class="memberNameLink"><a href="#">add</a></span>(<a href="#">List</a>&lt;<a href="#">BB</a>&gt;&nbsp;boxes)</code><br><div class="block">Adds.</div></td></tr>',
      '<tr><td class="colFirst"><code>void</code></td><td class="colLast"><code><span class="memberNameLink"><a href="#">gone</a></span>()</code><br><div class="block"><span class="deprecatedLabel">Deprecated.</span></div></td></tr>',
      '</table>',
    ].join("\n");
    const p = parseClassPage(old);
    assert.equal(p.classSig, "public class Block extends Impl<X>", `类声明解析不符：${p.classSig}`);
    assert.equal(p.constructors.length, 1, `构造子没解析出来：${JSON.stringify(p.constructors)}`);
    assert.equal(p.fields.length, 1, `字段没解析出来：${JSON.stringify(p.fields)}`);
    assert.equal(p.fields[0].type, "static Map<String>", `字段类型折叠不符：${p.fields[0].type}`);
    assert.equal(p.methods.length, 2, `方法数不符：${JSON.stringify(p.methods.map((m) => m.sig))}`);
    assert.equal(p.methods[0].sig, "protected static void add(List<BB> boxes)", `签名形状不符：${p.methods[0].sig}`);
    assert.equal(p.methods[1].sig, "@Deprecated void gone()", `废弃标记没落进签名：${p.methods[1].sig}`);
    assert.equal(p.methods[1].desc, "", "「Deprecated.」不该再复读进描述位");
    assert.equal(p.inheritance, "java.lang.Object → Impl → net.minecraft.Block", `继承链不符：${p.inheritance}`);
    // 反证（2026-09-22 全量比对抓到的真实回归）：继承链的 `</ul>` 后面紧挨着 `<li class="blockList">`
    // （类注释 / 类声明 / Summary 表）。旧实现"从外层切 6000 字收不含嵌套 ul 的 li"会把这些
    // 兄弟 li 一并并进 Inheritance —— 实测 14704/16423 页中招，个别页连类声明都被吞掉（丢 ```java 块）。
    const noisyChain = '<ul class="inheritance"><li>java.lang.Object</li><li><ul class="inheritance">'
      + '<li><a href="../I.html">Impl</a></li><li><ul class="inheritance"><li>net.minecraft.Block</li></ul></li></ul></li></ul>'
      + '<li class="blockList"><dl><dt>All Implemented Interfaces:</dt><dd>IFoo, IBar</dd></dl></li>'
      + '<li class="blockList"><h3>Constructor Summary</h3></li>'
      + '<hr><br><pre>@Deprecated\npublic class <span class="typeNameLabel">Block</span> extends <a href="../I.html">Impl</a></pre>';
    const pn = parseClassPage(noisyChain);
    assert.equal(pn.inheritance, "java.lang.Object → Impl → net.minecraft.Block",
      `继承链越界：把 Summary / All Implemented Interfaces 并进来了 ⇒ ${pn.inheritance.slice(0, 120)}`);
    assert.equal(pn.classSig, "public class Block extends Impl",
      `类声明被吞 ⇒ classSig=${JSON.stringify(pn.classSig)}（@Deprecated 前导行必须被跳过，不是被吃掉）`);
    const md = htmlToMarkdown("Block", "net/minecraft", p, "1.12.2", "https://x/Block.html", "14.23.5.2859");
    for (const h of ["## Class signature", "## Constructors", "## Methods", "## Fields"]) {
      assert.ok(md.includes(h), `渲染缺分节 ${h}`);
    }
    // 反证 A：新式（jdk 9+）页面在这份解析器下抽出 0 成员 —— 页面级判据**抓不到**它
    // （classSig 抽得出、memberNameLink 不存在），所以批量级判据必须是独立的一条腿。
    const modern = '<pre class="classSignatures">public class Foo extends Bar</pre><pre class="methodSignature">void a()</pre>';
    const pm = parseClassPage(modern);
    assert.equal(pm.constructors.length + pm.methods.length + pm.fields.length + pm.nested.length, 0,
      "新式页面竟然解析出成员 ⇒ 两条判据的前提都没了");
    assert.equal(pm.memberNameLinks, 0, "新式页面里不该有旧式 memberNameLink");
    assert.ok(!jd.isUnreadableParse(pm), "页面级判据按「0 成员 && 0 类声明」写 ⇒ 新式页正好两腿都不成立，事故会静默写盘");
    assert.ok(jd.ZERO_MEMBER_RATIO_MAX > 0 && jd.ZERO_MEMBER_RATIO_MAX < 0.1,
      `批量级红线 ${jd.ZERO_MEMBER_RATIO_MAX} 离真·空类率（盘上实测 ≈1.5%）没余量，或松到抓不住 98% 那次的事故`);
    // 反证 B：类声明抽得出、HTML 却声称有成员（memberNameLink）而抽出 0 个 ⇒ 页面级判据必须成立。
    // 夹具特意带上 classSig，否则抓它的会是「连类声明都没有」那条腿，memberNameLink 这条腿等于没测。
    const poisoned = '<hr><br><pre>public class <span class="typeNameLabel">Foo</span></pre>'
      + '<h3>Method Summary</h3><table class="memberSummary"><tr><th class="colFirst">Type</th></tr>'
      + '<tr><td class="colFirst"><code>void</code></td><td class="colLast"><code><span class="memberNameLink"></span></code></td></tr></table>';
    const pp = parseClassPage(poisoned);
    assert.ok(pp.classSig, "夹具失效：这页应该能抽出类声明，不然测的是另一条腿");
    assert.equal(pp.methods.length, 0, "夹具失效：这行本该抽不出方法名");
    assert.equal(pp.memberNameLinks, 1, "memberNameLink 计数没跟上 ⇒ 「HTML 声称有成员」这条腿是空的");
    assert.ok(jd.isUnreadableParse(pp), "表格声称有成员却抽出 0 个 ⇒ 正是 2026-09-22 的形状，必须判为读不懂");
    // 真·空类（marker interface）两腿都不成立 ⇒ 放行，否则整批重抓会把 ~1.5% 合法空页记成拒绝覆盖。
    assert.ok(!jd.isUnreadableParse(parseClassPage('<hr><br><pre>public interface <span class="typeNameLabel">IMarker</span> extends <a href="#">IForgeEventType</a></pre>')),
      "无成员、无 memberNameLink 的接口被误判为读不懂 ⇒ --force 会把合法空页全挡掉");
    // 注解页（@interface）：成员在「Required/Optional Element Summary」表里，且类声明**前面还有注解行**
    // （`@Retention(…) @Target(…) public @interface API`）。两个形状都真踩过：Element 表不认 ⇒ 六档共 30 篇
    // 注解页被自己的守卫挡下；压空格把 `PACKAGE) public` 的边界吃掉 ⇒ 类声明也丢。
    const anno = '<pre>@Retention(value=RUNTIME)\n @Target(value=PACKAGE)\npublic @interface <span class="memberNameLabel">API</span></pre>'
      + '<h3>Required Element Summary</h3><table class="memberSummary"><tr><th class="colFirst">Modifier and Type</th></tr>'
      + '<tr><td class="colFirst"><code>java.lang.String</code></td><td class="colLast"><code><span class="memberNameLink"><a href="#">owner</a></span></code></td></tr></table>';
    const pa = parseClassPage(anno);
    assert.equal(pa.classSig, "public @interface API", `注解页类声明不符：${pa.classSig}`);
    assert.equal((pa.elements ?? []).length, 1, `注解元素没解析出来：${JSON.stringify(pa.elements)}`);
    assert.ok(!jd.isUnreadableParse(pa), "注解页被判成「读不懂」⇒ 守卫会把好正文挡住，整批重抓漏 30 篇");
    assert.ok(htmlToMarkdown("API", "cpw/mods/fml/common", pa, "1.7.10", "https://x/API.html", "10.13.4.1614").includes("## Elements"),
      "渲染缺 ## Elements 分节 ⇒ 与 HEAD 语料的注解页体裁不一致");
    assert.equal(parseClassPage("<pre>@Override\npublic void interfaceMethod()</pre>").classSig, "",
      "成员详情的 <pre>（带 @Override / 方法名含 interface）被当成类声明");
  });
  assert.equal(fails.length, 0, "planClassWrites 回归：\n" + fails.join("\n"));
  console.log("  S9 javadoc 冲突计划 + 解析器: 5 组负例全过（同 URL 去重 / 异 URL 确定后缀 / 大小写共存 / import 不触发爬取 / 旧式表格 + 注解元素 + 判据⑥两条腿）");
}
// ── #17 yarn 名存在性门（assert-skill-yarn-attest）：挂载 + 证明它真会红 ──────
// 2026-09-20 用户裁定把 yarn-mappings.sqlite 升格为「类名存在性」合法来源并配门。
// 独立脚本不会被测试链执行，所以这里挂四件事：门自带沙盒自检（投毒必红）、真清单
// 必须绿（否则等于给仓库挂了个常红门）、清单指向不存在的文件要红、空清单要红。
// 后两条证明挂载不是装饰：坏输入 / 零输入都不许静默放行。
{
  const GATE = fileURLToPath(new URL("./scripts/assert-skill-yarn-attest.mjs", import.meta.url));
  const run = (args, env = {}) =>
    spawnSync(process.execPath, [GATE, ...args], {
      env: { ...process.env, ...env },
      encoding: "utf8",
      windowsHide: true,
    });

  mkdirSync(GATE_SCRATCH, { recursive: true });

  const self = run(["--selftest"]);
  assert.equal(self.status, 0, `yarn 名存在性门自检失败（含"投毒必红"用例）：\n${self.stdout}${self.stderr}`);

  const real = run([]);
  assert.equal(real.status, 0, `真清单上有标识符既无本档语料也无本档 yarn 映射：\n${real.stdout}${real.stderr}`);

  const badList = jpath(GATE_SCRATCH, "yarn-attest-bad-list.txt");
  writeFileSync(badList, "fabric/1.21.11/.cursor/skills/__no_such_skill__.md\n", "utf8");
  const missing = run([], { MC_SKILL_YARN_ATTEST_LIST: badList });
  assert.notEqual(missing.status, 0, "清单指向不存在的技能正文却仍然放行 ⇒ 门对坏输入无防御");

  const emptyList = jpath(GATE_SCRATCH, "yarn-attest-empty.txt");
  writeFileSync(emptyList, "# 只有注释\n", "utf8");
  const empty = run([], { MC_SKILL_YARN_ATTEST_LIST: emptyList });
  assert.notEqual(empty.status, 0, "零输入被当通过 ⇒ 清空清单就能让门静默失效");

  // 臂（归属名单第三来源 = fabric-loader 摘要件）：拿**仓库真文件**做两臂，只切
  // MC_SKILL_YARN_ATTEST_LOADER_SUMMARIES 一个 env、载荷逐字相同 ⇒ 红差只能来自那一路来源。
  // 故意不钉条数（内容一改就假红）：断言形状 = 切掉 ③ 多出 loader 名、且原有红一条没少（单调）。
  const particleList = jpath(GATE_SCRATCH, "yarn-attest-particle-list.txt");
  const REPO = jpath(import.meta.dirname, "..");
  const ldrArm = () => {
    const particleFiles = readdirSync(jpath(REPO, "fabric"))
      .filter((d) => /^\d+(\.\d+)+$/.test(d))
      .map((d) => `fabric/${d}/.cursor/skills/mc-particle.md`)
      .filter((rel) => existsSync(jpath(REPO, rel)));
    if (particleFiles.length < 3) {
      assert.fail(`particle 试挂清单只有 ${particleFiles.length} 件 ⇒ 两臂没有母体，这条证据不成立（清单面变了要同步改这里）`);
    }
    writeFileSync(particleList, particleFiles.map((f) => `${f}\n`).join(""), "utf8");
    const ldrA = run([], { MC_SKILL_YARN_ATTEST_LIST: particleList });
    const ldrC = run([], { MC_SKILL_YARN_ATTEST_LIST: particleList, MC_SKILL_YARN_ATTEST_LOADER_SUMMARIES: jpath(GATE_SCRATCH, "loader-sums-empty") });
    const redNames = (s) => new Set(
      [...String(s.stdout || "").concat("\n", String(s.stderr || "")).matchAll(/^ {2}- \S*\.md:\S+ ([A-Za-z_][A-Za-z0-9_]*)/gm).map((m) => m[1])],
    );
    const a = redNames(ldrA);
    const c = redNames(ldrC);
    assert.ok(c.has("ClientModInitializer"), `摘掉归属名单③ 之后 ClientModInitializer 仍不红 ⇒ ③ 没接线或该名被别的路挡了（判词：\n${ldrC.stdout}${ldrC.stderr}）`);
    assert.ok(!a.has("ClientModInitializer"), "③ 在册时 ClientModInitializer 仍红 ⇒ 否决腿是装饰");
    assert.ok([...a].every((n) => c.has(n)), `切掉③ 反而少红了（${[...a].filter((n) => !c.has(n)).join(",")}）⇒ 两臂不单调，红差不只来自那一路来源`);
    assert.ok(c.size > a.size, `两臂红名数相同（${a.size}）⇒ ③ 在这批真文件上没吃到任何东西，等于没接`);
    return { packs: particleFiles.length, withLoader: a.size, withoutLoader: c.size };
  };
  // 夹具文件用完即删：SCRATCH_RESIDENTS 那条「名单只许降」的规矩不该被我新增一枚居民钻掉
  //（抛出路径上也删 ⇒ 用 finally，否则下一次链替我红）。
  let ldrTally;
  try {
    ldrTally = ldrArm();
  } finally {
    try { rmSync(particleList, { force: true }); } catch { /* 删不掉由 scratchLeak 那一腿去红 */ }
  }

  console.log(`  #17 yarn 名存在性门: 自检 / 真清单绿 / 坏清单红 / 空清单红 / loader 摘要件真文件两臂(${ldrTally.packs} 件 ${ldrTally.withLoader}→${ldrTally.withoutLoader} 名) 五项挂载生效`);
}
// ── #18 query_upstream_releases（A2 · P0-1 上游可用性 + P0-2 分层输出）──────────
// 判据分三条腿：① 纯函数（白名单 / slug 形状 / 版本归属规则 / 降序）离线可投毒；
// ② CLI 拒绝路径不联网也必须拒绝（MISSING_VERSION / MISSING_SLUG，rc=1 + 信封 success:false）；
// ③ 「上游没有」与「没查到」不得塌成同一个值 —— 那是本工具存在的理由，也是最容易被改回去的地方。
{
  const up = await import("./dist/upstream/releases.js");
  const {
    assertAllowedUpstreamUrl, isSafeSlug, parseMavenVersions, parseMetaJson,
    mcMatchRule, compareVersionDesc, UPSTREAM_ENDPOINTS, UPSTREAM_SOURCES, queryUpstreamReleases,
    MAVEN_HOST_ALIASES, parseMavenSlug, parseMojangManifest, mavenNotFoundHint, notFoundPayload,
  } = up;
  const fails = [];
  const t = async (name, fn) => { try { await fn(); } catch (e) { fails.push(`${name}: ${e.message}`); } };

  await t("主机白名单：只收 https 与自家 host（含 A4c 的 maven 别名表）", () => {
    for (const s of UPSTREAM_SOURCES) {
      if (s === "modrinth") continue;
      // maven 的 URL 由 slug 的别名解析（其余源直接 build）。
      const u = s === "maven"
        ? UPSTREAM_ENDPOINTS[s].build(undefined, "fabric:net/fabricmc/yarn")
        : UPSTREAM_ENDPOINTS[s].build("1.20.1", undefined);
      assertAllowedUpstreamUrl(u);
    }
    // A4c：别名表里每个主机都必须在白名单内（否则坐标一合法就撞 URL_REJECTED）
    for (const [alias, e] of Object.entries(MAVEN_HOST_ALIASES)) {
      assertAllowedUpstreamUrl(`https://${e.host}/${e.prefix ? e.prefix + "/" : ""}x/y/maven-metadata.xml`);
      assert.ok(e.host.length > 0, `别名 ${alias} 的主机为空`);
    }
    assert.throws(() => assertAllowedUpstreamUrl("http://maven.minecraftforge.net/x"), /https/);
    assert.throws(() => assertAllowedUpstreamUrl("https://evil.example.com/x"), /白名单/);
    assert.throws(() => assertAllowedUpstreamUrl("https://maven.minecraftforge.net.evil.com/x"), /白名单/);
    // 重定向落点：parchment 的托管后端已登记；其余主机（含内网回环）一律拒绝，且不因「入口在白名单」而放行
    assertAllowedUpstreamUrl("https://ldtteam.jfrog.io/artifactory/parchmentmc-public/x", true);
    assert.throws(() => assertAllowedUpstreamUrl("https://ldtteam.jfrog.io/x"), /白名单/, "落点白名单不得反向放宽入口白名单");
    // A4c：legacyfabric 的入口 302 到自家新域名（实测），已显式登记落点；同样不得反向放宽入口。
    assertAllowedUpstreamUrl("https://repo.legacyfabric.net/legacyfabric/net/legacyfabric/yarn/maven-metadata.xml", true);
    assert.throws(() => assertAllowedUpstreamUrl("https://repo.legacyfabric.net/legacyfabric/x"), /白名单/, "落点登记不得反向放宽入口白名单");
    assert.throws(() => assertAllowedUpstreamUrl("https://169.254.169.254/latest/meta-data/", true), /白名单/);
    assert.throws(() => assertAllowedUpstreamUrl("https://127.0.0.1:8787/x", true), /白名单/);
  });

  await t("slug 形状校验挡在拼 URL 之前（SSRF / 路径穿越）", () => {
    assert.equal(isSafeSlug("fabric-api"), true);
    for (const bad of ["../etc", "a/b", "A-Api", "", "-lead", "x?".concat("y"), "z#frag", "a".repeat(65)]) {
      assert.equal(isSafeSlug(bad), false, `应拒绝 ${JSON.stringify(bad)}`);
    }
  });

  await t("maven-metadata 解析不吃嵌套标签", () => {
    const xml = `<metadata><groupId>n</groupId><artifactId>forge</artifactId>
<versioning><latest>1.20.1-47.4.23</latest><release>1.20.1-47.4.23</release>
<versions><version>1.20.1-47.4.22</version><version>1.20.1-47.4.23</version></versions>
<lastUpdated>20260919195254</lastUpdated></versioning></metadata>`;
    const rows = parseMavenVersions(xml);
    assert.deepEqual(rows.map((r) => r.version), ["1.20.1-47.4.22", "1.20.1-47.4.23"]);
    assert.equal(rows[0].lastUpdated, "20260919195254");
    assert.deepEqual(parseMavenVersions("<html>502 Bad Gateway</html>").length, 0, "HTML 壳必须解析成 0 条，交给上层报 UPSTREAM_PARSE");
  });

  await t("meta/modrinth 三种形状各自归一", () => {
    const loader = parseMetaJson("fabric-loader", [{ loader: { version: "0.15.11", maven: "net.fabricmc:fabric-loader:0.15.11", stable: true }, intermappings: {} }, { junk: 1 }]);
    assert.deepEqual(loader, [{ version: "0.15.11", maven: "net.fabricmc:fabric-loader:0.15.11", stable: true }]);
    // A9：非 modrinth 源上游不提供版本类型 ⇒ 字段必须缺席（缺席 ≠ release，禁止猜）
    assert.equal(loader[0].versionType, undefined, "fabric-loader 不得凭空产出 versionType");
    const yarn = parseMetaJson("fabric-yarn", [{ version: "1.21.4+build.8", maven: "net.fabricmc:yarn:1.21.4+build.8", stable: false }]);
    assert.equal(yarn[0].stable, false);
    assert.equal(yarn[0].versionType, undefined, "fabric-yarn 不得凭空产出 versionType");
    const mr = parseMetaJson("modrinth", [{ id: "v1", version_number: "0.98.0", version_type: "beta", game_versions: ["1.20", "1.20.1"], loaders: ["fabric"], filename: "x.jar" }]);
    assert.deepEqual(mr[0].gameVersions, ["1.20", "1.20.1"]);
    // A9（R111④）：modrinth 的 version_type 逐字回显 ⇒ 工具面能判 release/beta
    assert.equal(mr[0].versionType, "beta", "modrinth version_type 必须逐字回显");
    const mrNoType = parseMetaJson("modrinth", [{ id: "v2", version_number: "1.0.0" }]);
    assert.equal(mrNoType[0].versionType, undefined, "上游没给 version_type 就不给字段（不得默认 release）");
    assert.equal(parseMetaJson("modrinth", []).length, 0);
  });

  // ── A4c（2026-09-24 用户裁定「全补 8+3」）：maven 坐标 / Mojang 清单 / legacyfabric ──
  await t("A4c：maven 坐标形状与别名表挡在拼 URL 之前", () => {
    const ok = parseMavenSlug("fabric:net/fabricmc/yarn");
    assert.ok(ok, "合法坐标被拒");
    assert.equal(ok.host, "maven.fabricmc.net");
    assert.equal(parseMavenSlug("quilt:org/quiltmc/quilt-mappings").prefix, "repository/release", "带前缀的主机必须从别名表取前缀");
    // 坐标段允许驼峰（实测 maven 上真有 ClothConfig / RoughlyEnoughItems 这类 artifact）
    assert.ok(parseMavenSlug("shedaniel:me/shedaniel/ClothConfig"), "驼峰 artifact 不该被挡");
    const bad = [
      "net/fabricmc/yarn", // 无别名
      "unknown:net/fabricmc/yarn", // 别名不在表里
      "fabric:", // 无坐标
      "fabric:net", // 坐标层级不足
      "fabric:net/../yarn", // 路径穿越
      "fabric:net//yarn", // 空段
      "fabric:net/fabricmc/yarn/", // 尾斜杠 = 空段
      "FABRIC:net/fabricmc/yarn", // 别名大写
      "fabric:net/fabricmc/yarn?x=1", // 查询串
    ];
    for (const s of bad) assert.equal(parseMavenSlug(s), null, `应拒绝 ${JSON.stringify(s)}`);
    assert.throws(() => UPSTREAM_ENDPOINTS.maven.build(undefined, "evil.example.com/x/y"), /slug|别名/);
  });

  await t("A4c：Mojang 清单归一（type → versionType 逐字）", () => {
    const rows = parseMojangManifest({
      latest: { release: "1.21.1", snapshot: "24w33a" },
      versions: [
        { id: "1.21.1", type: "release", releaseTime: "2024-08-08T14:00:00+00:00" },
        { id: "24w33a", type: "snapshot" },
        { junk: 1 },
      ],
    });
    assert.deepEqual(rows.map((r) => r.version), ["1.21.1", "24w33a"]);
    assert.equal(rows[0].versionType, "release");
    assert.equal(rows[1].versionType, "snapshot");
    assert.equal(parseMojangManifest({}).length, 0, "没有 versions[] 必须归一成 0 条（交给上层报 UPSTREAM_PARSE）");
    assert.equal(parseMojangManifest("<html>502</html>").length, 0);
    assert.equal(mcMatchRule("mojang-manifest", "1.21.1").test({ version: "1.21.1" }), true);
    assert.equal(mcMatchRule("mojang-manifest", "1.21.1").test({ version: "1.21.2" }), false);
  });

  await t("A4c：legacyfabric loader 是扁平形状（不是 fabric-loader 的嵌套 loader）", () => {
    const rows = parseMetaJson("legacyfabric-loader", [
      { separator: ".", build: 3, maven: "net.fabricmc:fabric-loader:0.19.3", version: "0.19.3", stable: true },
    ]);
    assert.equal(rows[0].version, "0.19.3");
    assert.equal(rows[0].stable, true);
    assert.equal(
      parseMetaJson("legacyfabric-loader", [{ loader: { version: "9.9.9" } }]).length,
      0,
      "嵌套形状必须解析不出 —— 实测该端点是扁平的，抄 fabric-loader 的解析会全空",
    );
  });

  await t("A4c：maven 缺 slug / 坏 slug 不联网也当场拒", async () => {
    const miss = await queryUpstreamReleases({ source: "maven" });
    assert.equal(miss.ok, false);
    assert.equal(miss.error.code, "MISSING_SLUG");
    const bad = await queryUpstreamReleases({ source: "maven", slug: "unknown:net/x" });
    assert.equal(bad.ok, false);
    assert.equal(bad.error.code, "MISSING_SLUG", "别名不在表里必须在拼 URL 之前拒（防 SSRF）");
  });

  // A4c 口径洞（2026-09-24 用户回报）：`source=maven` 的 404 被三态承诺说过头了 ——
  // 它真实含义只是「该路径没有 maven-metadata.xml」，分不清「构件不存在」与「坐标写法不对」。
  await t("A4c 口径洞：maven 的 404 不得替「上游确实没有」背书", () => {
    const p = notFoundPayload({ source: "maven", url: "https://maven.example/x", slug: "progwml6:mezz/jei", via: "fetch", fetchedAt: "t" });
    assert.equal(p.ok, true);
    assert.equal(p.available, false, "404 仍落 available:false（三态形状不变）");
    assert.match(String(p.hint), /只证明|坐标/, "maven 404 必须带语义边界 hint");
    assert.ok(!/上游没有该模组|上游确实没有该/.test(String(p.hint)), "hint 不得把「写法不对」说成「上游没有」");
    assert.match(String(p.hint), /modrinth/, "hint 要给可证的替代出口（按 slug 查的源）");
    assert.match(mavenNotFoundHint("fabric:net/fabricmc/nope"), /fabric:net\/fabricmc\/nope/, "hint 要点回被查的坐标");
    // 其余源查的是写死的 artifact，不含此歧义 ⇒ 不加 hint（形状不动）
    const f = notFoundPayload({ source: "forge", url: "https://x/y", minecraftVersion: "1.20.1", via: "fetch", fetchedAt: "t" });
    assert.equal(f.hint, undefined, "非 maven 源不得凭空多出 hint");
    assert.match(String(f.matchRule), /1\.20\.1/, "matchRule 仍要回显");
  });

  // 反证腿：MC 1.21.1 的 NeoForge 编号是 21.1.x（实测 maven 上 244 条，scaffold 钉 21.1.248）。
  // 旧实现按 `${mc}-` 前缀过滤 ⇒ 244 条全被滤掉 ⇒ available:false，把「上游有 244 个 build」报成
  // 「上游没有 1.21.1」。下面第一句就是在钉「朴素规则确实错」，第二句钉新规则对。
  await t("版本归属规则：neoforge 去掉前导 1.，且不得反向放宽", () => {
    const naive = (v, mc) => v.startsWith(`${mc}-`) || v === mc;
    assert.equal(naive("21.1.248", "1.21.1"), false, "对照失效：朴素规则若不再误判，本反证就该换成别的缺陷锚点");
    assert.equal(mcMatchRule("neoforge", "1.21.1").test({ version: "21.1.248" }), true);
    assert.equal(mcMatchRule("neoforge", "1.21.1").test({ version: "21.4.100" }), false, "跨 minor 不得放行");
    assert.equal(mcMatchRule("neoforge", "26.1").test({ version: "26.1.0" }), true, "MC 26.x 无前导 1. 也要能推前缀");
    assert.equal(mcMatchRule("neoforge", "26.1").test({ version: "26.3.0-beta" }), false);
    assert.equal(mcMatchRule("forge", "1.20.1").test({ version: "1.20.1-47.4.23" }), true);
    // parchment 与 forge 不是一套编号：版本串是日期（2023.09.03 / …-nightly-SNAPSHOT），
    // MC 版本在 artifact 名里 ⇒ 与 forge 共用 "${mc}-" 前缀会把整表滤空（实测 parchment-data 路径还是 404）。
    assert.equal(mcMatchRule("parchment", "1.20.1").test({ version: "2023.09.03" }), true);
    assert.equal(UPSTREAM_ENDPOINTS.parchment.needsMc, true, "parchment 不带 MC 就拼不出 artifact 名");
    assert.match(UPSTREAM_ENDPOINTS.parchment.build("1.20.1", undefined), /\/parchment-1\.20\.1\/maven-metadata\.xml$/);
    assert.equal(mcMatchRule("modrinth", "1.20.1").test({ version: "0.98.0", gameVersions: ["1.20.1"] }), true);
    assert.equal(mcMatchRule("modrinth", "1.20.1").test({ version: "0.98.0", gameVersions: ["1.21"] }), false);
    assert.equal(mcMatchRule("fabric-yarn", "1.21.4").test({ version: "1.14.4+build.3" }), true, "meta 端点已按 MC 分列 ⇒ 整表都属于它");
  });

  await t("降序按数值段比，不是字典序也不是上游原地顺序", () => {
    const vs = ["21.1.9", "21.1.249", "21.1.251", "21.1.100"].sort(compareVersionDesc);
    assert.deepEqual(vs, ["21.1.251", "21.1.249", "21.1.100", "21.1.9"]);
    assert.ok(compareVersionDesc("1.21.4+build.8", "1.21.4+build.10") > 0, "build.10 应大于 build.8");
    // 正式版要压过同号的 nightly / beta，否则 latest 会报成一个预发布（parchment 每条都有 nightly 兄弟）。
    // 比较器是 Array.sort 语义：**负数 = 前者排前面**（与上一行 build.8/build.10 同口径）。
    assert.ok(compareVersionDesc("2023.09.03", "2023.09.03-nightly-SNAPSHOT") < 0, "正式版应排在 nightly 前");
    assert.deepEqual(["2023.09.03-nightly-SNAPSHOT", "2023.09.03"].sort(compareVersionDesc), ["2023.09.03", "2023.09.03-nightly-SNAPSHOT"]);
    assert.equal(compareVersionDesc("1.20.1", "1.20.1"), 0);
  });

  // ② 拒绝路径离线可验：这三条都不该碰网络。
  await t("入参不合法时不发请求，且三态不塌", async () => {
    const noVer = await queryUpstreamReleases({ source: "fabric-loader" });
    assert.equal(noVer.ok, false);
    assert.equal(noVer.error?.code, "MISSING_VERSION");
    const badSlug = await queryUpstreamReleases({ source: "modrinth", slug: "../etc" });
    assert.equal(badSlug.error?.code, "MISSING_SLUG");
    const unknown = await queryUpstreamReleases({ source: "sponge" });
    assert.equal(unknown.error?.code, "UNKNOWN_SOURCE");
    // parchment 的 artifact 名里就带 MC 版本 ⇒ 少版本是「拼不出 URL」，不是「上游没有」
    const noVerParchment = await queryUpstreamReleases({ source: "parchment" });
    assert.equal(noVerParchment.error?.code, "MISSING_VERSION");
    for (const r of [noVer, badSlug, unknown, noVerParchment]) {
      assert.equal(r.ok, false, "拒绝路径必须 ok:false（否则 CLI 退出码会说没问题）");
      assert.equal(r.releases.length, 0);
    }
  });

  const CLI = jpath(import.meta.dirname, "dist", "cli.js");
  const cli = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", windowsHide: true, timeout: 60_000 });
  await t("CLI 拒绝路径：rc=1 + 信封 success:false + 错误码原样", () => {
    const r = cli(["query_upstream_releases", "--source=fabric-loader"]);
    assert.notEqual(r.status, 0, "缺 minecraftVersion 却 rc=0 ⇒ 退出码在撒谎");
    const env = JSON.parse(r.stdout);
    assert.equal(env.success, false);
    assert.equal(env.result.error.code, "MISSING_VERSION");
  });

  await t("注册面：outputSchema 与 structuredContent 同层，indexToolSchemas 有镜像", async () => {
    const reg = await import("./dist/tool-registry.js");
    const entry = reg.indexToolSchemas.find((e) => e.name === "query_upstream_releases");
    assert.ok(entry, "indexToolSchemas 缺镜像 ⇒ CLI list-tools 少一个工具");
    assert.ok(reg.queryUpstreamReleasesOutputSchema, "outputSchema 常量被摘掉 ⇒ structuredContent 不再被校验");
    // S4′（2026-09-25）加了 `refresh`（跳缓存回源）⇒ 名单跟着走；`project` 仍必须在名单外
    assert.deepEqual(Object.keys(reg.queryUpstreamReleasesSchema.shape).sort(), ["limit", "minecraftVersion", "refresh", "slug", "source"]);
    assert.equal("project" in reg.queryUpstreamReleasesSchema.shape, false, "--project 是 CLI 保留别名，参数名不得回退成 project");
  });

  await t("A4b 棘轮：outputSchema 保持 1/82（铺开须先撤本判据）", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(jpath(import.meta.dirname, "src", "tool-registry.ts"), "utf8");
    const n = (src.match(/^\s*outputSchema:/gm) || []).length;
    assert.equal(n, 1, `outputSchema 注册出现 ${n} 次 ⇒ A4b「暂不铺」（2026-09-24 用户裁定）被突破（基准 1/82）`);
  });

  await t("A4a 探针落点：clientCapabilities 回显随 build 在场（只许一处）", async () => {
    const { readFileSync } = await import("node:fs");
    const dist = readFileSync(jpath(import.meta.dirname, "dist", "tool-registry.js"), "utf8");
    assert.ok(
      dist.includes("getClientCapabilities?.() ?? null"),
      "dist/tool-registry.js 丢了 A4a 探针（clientCapabilities 回显）⇒ 先 npm run build 再测",
    );
    const src = readFileSync(jpath(import.meta.dirname, "src", "tool-registry.ts"), "utf8");
    assert.equal(
      (src.match(/\bclientCapabilities\s*:/g) || []).length,
      1,
      "A4a 探针被复制铺开（基准恰 1 处；要铺开先改本判据与 docs/mcmap-linkie-absorption.md §4）",
    );
  });

  if (fails.length) assert.fail(`#18 上游可用性判据：\n  - ${fails.join("\n  - ")}`);
  console.log("  #18 query_upstream_releases: 白名单（含 A4c maven 别名表）/slug/解析/版本归属/降序/拒绝路径/注册面 + A4c 五组（maven 坐标 / Mojang 清单 / legacyfabric 扁平 / 缺 slug 拒绝 / **maven-404 语义边界**）+ neoforge 前缀反证钉住");
}
// ── #19 基岩 scriptapi 的「大小写碰撞 → 静默覆盖」防腿（A3 收口）───────────────
// 实测缺陷：@minecraft/server 的 d.ts 里 `System`(class) 与 `system`(const) 成对存在，
// 按 name+".md" 直写在 NTFS 上后者覆盖前者 ⇒ 盘上 622 个正文、索引 624 条，且丢的是两页 class。
// 这里把「防覆盖计划」和「索引剪枝」两件事各钉一组，全部离线（临时目录），不联网、不动 data/。
{
  const fails = [];
  const t = async (name, fn) => { try { await fn(); } catch (e) { fails.push(`${name}: ${e.message}`); } };
  const api = await import("./scripts/fetch-bedrock-script-api.mjs");
  const corpus = await import("./scripts/_lib/bedrock-corpus.mjs");

  await t("planScriptApiWrites：碰撞者拿后缀，两条都保住", () => {
    const { writes, conflicts } = api.planScriptApiWrites([
      { name: "System", kind: "class" }, { name: "system", kind: "const" },
      { name: "World", kind: "class" }, { name: "world", kind: "const" },
      { name: "Block", kind: "class" },
    ]);
    assert.equal(writes.length, 5, "一条都不许丢");
    assert.equal(conflicts.length, 2, JSON.stringify(conflicts));
    const lower = writes.map((w) => w.fileName.toLowerCase());
    assert.equal(new Set(lower).size, 5, "大小写不敏感卷上仍会互相覆盖：" + lower.join(","));
    assert.equal(writes[0].fileName, "System.md", "首条不得被改名（否则每次跑批都在换 id）");
    assert.match(writes[1].fileName, /^system~[0-9a-f]{6}\.md$/);
  });

  // 反证腿：碰撞处理若被改回「后来者直接覆盖」，这里必须红 —— 所以判据写成性质（一条都不丢 +
  // 大小写不敏感互不相同），而不是「某种输入会抛」（抛是函数自身的不变量自证，正常输入到不了）。
  await t("planScriptApiWrites：任意大小写变体与重复声明都不得丢页", () => {
    const adversarial = [
      { name: "Foo", kind: "const" }, { name: "foo", kind: "const" }, { name: "FOO", kind: "const" },
      { name: "Foo", kind: "const" }, { name: "Bar", kind: "class" }, { name: "bar", kind: "interface" },
      { name: "bar", kind: "interface" }, { name: "baz", kind: "enum" },
    ];
    const { writes } = api.planScriptApiWrites(adversarial);
    assert.equal(writes.length, adversarial.length, "一条都不许被静默折叠");
    assert.equal(new Set(writes.map((w) => w.fileName.toLowerCase())).size, adversarial.length,
      "大小写不敏感地仍互相覆盖：" + writes.map((w) => w.fileName).join(","));
  });

  await t("planScriptApiWrites 对真实语料可跑（后缀确定性）", () => {
    // 2026-09-21 拆树：scriptapi 语料（含 typed JSON）从 bedrock-docs 挪到独立树 bedrock-scriptapi。
    // 判据本身不变（真实 624 声明可跑 + 碰撞对恰 2 组 + 后缀确定性），只跟着数据改读取路径。
    const typed = JSON.parse(readFileSync(jpath(import.meta.dirname, "..", "data", "bedrock_stable", "bedrock-scriptapi", "stable", "scriptapi-typed.json"), "utf8"));
    const { writes, conflicts } = api.planScriptApiWrites(typed.decls);
    assert.equal(writes.length, typed.decls.length);
    assert.equal(conflicts.length, 2, `真实 d.ts 的碰撞对实测 2 组，实得 ${conflicts.length}`);
    assert.equal(new Set(writes.map((w) => w.fileName.toLowerCase())).size, writes.length);
  });

  await t("pruneIndexToDisk：只剪本命名空间里正文真不存在的条目", () => {
    const dir = jpath(GATE_SCRATCH, "prune-case");
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    writeFileSync(jpath(dir, "System.md"), "class page", "utf8");
    const entries = [
      { id: "stable/scriptapi/System" },   // 正文在（大小写一致）⇒ 留
      { id: "stable/scriptapi/system" },   // 盘上真名是 System.md ⇒ NTFS 会误指到 class 页 ⇒ 剪
      { id: "stable/molang-syntax" },      // 别的命名空间 ⇒ 原样透传，本函数无权剪
    ];
    const { kept, pruned } = corpus.pruneIndexToDisk(entries, "stable/scriptapi/", dir);
    assert.deepEqual(pruned.map((p) => p.id), ["stable/scriptapi/system"], JSON.stringify(pruned));
    assert.deepEqual(kept.map((e) => e.id), ["stable/scriptapi/System", "stable/molang-syntax"]);
  });

  await t("pruneIndexToDisk：目录空/不存在时不得清空索引", () => {
    const r = corpus.pruneIndexToDisk([{ id: "stable/scriptapi/A" }], "stable/scriptapi/", jpath(GATE_SCRATCH, "no-such-dir"));
    assert.equal(r.pruned.length, 0, "目录取不到就剪 ⇒ 一次读盘失败能清空整片索引");
    assert.equal(r.kept.length, 1);
  });

  if (fails.length) assert.fail(`#19 基岩 scriptapi 防覆盖判据：\n  - ${fails.join("\n  - ")}`);
  console.log("  #19 scriptapi 大小写碰撞 / 索引剪枝: 5 组判据（含真实 624 声明的可跑性与后缀确定性）");
}
// ── #20 scaffold mixin 注入形状门（assert-scaffold-mixin-shape）：挂载 + 证明它真会红 ──
// story S1 / 审计 P0-1：三处 scaffold mixin 注入 `)V` 方法却声明 CallbackInfoReturnable —— 编译期合法、
// 只在 Mixin apply 期抛 InvalidInjectionException，而三档 pack.meta.json 都是 buildVerified:true，
// 现有构建检查抓不到。判据是**被注入方法的返回类型**（签名取自该档自己的
// data/fabric_<ver>/mappings/yarn-mappings.sqlite），不是方法名字符串。
// 挂四件事：门自带夹具自检（投毒必红 + NO_MAPPING_LAYER 独立态）、真树必须绿、自检必须报 N/N、
// 以及「映射层坏了不许静默放行」由自检的 BAD_MAPPING_LAYER 用例守住。
{
  const GATE = fileURLToPath(new URL("./scripts/assert-scaffold-mixin-shape.mjs", import.meta.url));
  const run = (args) =>
    spawnSync(process.execPath, [GATE, ...args], {
      env: { ...process.env },
      encoding: "utf8",
      windowsHide: true,
    });

  const self = run(["--selftest"]);
  assert.equal(self.status, 0, `scaffold mixin 形状门自检失败（含"投毒必红"用例）：\n${self.stdout}${self.stderr}`);
  const tally = /selftest: (\d+)\/(\d+)/.exec(self.stdout || "");
  assert.ok(tally, `自检未打印 selftest: N/M 计数：\n${self.stdout}`);
  assert.equal(Number(tally[1]), Number(tally[2]), `自检用例未全过（${tally[1]}/${tally[2]}）：\n${self.stdout}`);

  const real = run([]);
  assert.equal(real.status, 0, `scaffold 里存在注入形状与目标方法返回类型不符的 mixin：\n${real.stdout}${real.stderr}`);
  const shape = /（scaffold java (\d+) · 含注入 (\d+) · 注入点 (\d+)/.exec(real.stdout || "");
  assert.ok(shape, `真树扫描未打印分母：\n${real.stdout}`);
  console.log(
    `  #20 scaffold mixin 形状门: 自检 ${tally[1]}/${tally[2]} 通过 · 真树 ${shape[1]} 个 scaffold java / ${shape[2]} 个含注入 / ${shape[3]} 个注入点全绿`,
  );
}
// ── #21 同档「禁令 ↔ 活围栏示范」一致性门（assert-rule-ban-vs-example）──
// story S4 task 4 / 类一：neoforge/26.1 的 01-registry:12 明令禁止裸 `BlockBehaviour.Properties.of()`，
// 同档 02-block.mdc 与 skills/mc-registry/SKILL.md 的活围栏却正在示范它 —— 现有 assert-rule-java-shapes
// 的四条判据全是**同文件自洽**、采集面又不含 skills/，抓不到这种跨文件互斥 ⇒ 单开一道表驱动门。
// 挂四件事（计数全部现取，不硬编码）：自带夹具自检（投毒必红 + 下界地板不误伤）、真树必须绿、
// 覆盖面三数必须同屏（表内对 / 判档 / 被扫文件）、汇总五数必须同屏（扫文件 / 判行 / 拒 / 采集面 / 地板）且拒=0。
{
  const GATE = fileURLToPath(new URL("./scripts/assert-rule-ban-vs-example.mjs", import.meta.url));
  const run = (args) =>
    spawnSync(process.execPath, [GATE, ...args], {
      env: { ...process.env },
      encoding: "utf8",
      windowsHide: true,
    });

  const self = run(["--selftest"]);
  assert.equal(self.status, 0, `禁令↔示范一致性门自检失败（含"投毒必红"用例）：\n${self.stdout}${self.stderr}`);
  const tally = /selftest\): (\d+)\/(\d+)/.exec(self.stdout || "");
  assert.ok(tally, `自检未打印 selftest: N/M 计数：\n${self.stdout}`);
  assert.equal(Number(tally[1]), Number(tally[2]), `自检用例未全过（${tally[1]}/${tally[2]}）：\n${self.stdout}`);

  const real = run([]);
  assert.equal(real.status, 0, `存在「同档既列为禁令、又在活围栏代码里示范」的互斥：\n${real.stdout}${real.stderr}`);
  const face = /覆盖面：表内 (\d+) 对 \/ 判 (\d+) 档 \/ 被扫文件 (\d+)/.exec(real.stdout || "");
  assert.ok(face, `真跑未打印覆盖面分母（表内对 / 判档 / 被扫文件）：\n${real.stdout}`);
  const sum = /汇总 扫文件=(\d+) 判行=(\d+) 拒=(\d+) 采集面=活禁令 (\d+)\/登记对 (\d+) 地板=文件≥(\d+) 且 活禁令≥(\d+)/.exec(real.stdout || "");
  assert.ok(sum, `真跑未打印汇总五数（扫文件 / 判行 / 拒 / 采集面 / 地板）：\n${real.stdout}`);
  assert.equal(Number(sum[3]), 0, `汇总行拒=${sum[3]} 而 rc 仍为 0（判据与退出码不一致）`);
  assert.ok(Number(sum[1]) >= Number(sum[6]), `扫文件 ${sum[1]} 低于自报地板 ${sum[6]} 却没红（地板腿失效）`);
  assert.ok(Number(sum[4]) >= Number(sum[7]), `活禁令 ${sum[4]} 低于自报地板 ${sum[7]} 却没红（地板腿失效）`);
  console.log(
    `  #21 禁令↔示范一致性门: 自检 ${tally[1]}/${tally[2]} 通过 · 表内 ${face[1]} 对 / 判 ${face[2]} 档 / 被扫 ${face[3]} 件 · 判行 ${sum[2]} · 拒 ${sum[3]} · 活禁令 ${sum[4]}/${sum[5]}（地板 文件≥${sum[6]} / 禁令≥${sum[7]}，均为下界）`,
  );
}
// ── #22 「文档缺页断言 ↔ 检索实况」一致性门（assert-doc-absence-claims）──
// story S5 / 第 5c 轮：neoforge/1.20.6 的 AGENTS.md:16/:23 与 1.20.4 的 mc-networking/SKILL.md:16
// 声称「本档无已核实 payload 页 / 该页 DOC_NOT_FOUND / 本档事件名是抄来的」，而同一份已入库语料
// 实测能取到该页（ok:true / total:10 / 首选 id networking/payload / versionFallback:false），
// 且两档 06-networking 早在 09-13 / 09-19 已改对 ⇒ 同树内规则与总纲/skill 互斥。
// 现有门全部只看代码形状，没有一道钉「文档存在性声称」⇒ 单开一道表驱动门（它同时钉住反证陷阱：
// 更正行里引用的 DOC_NOT_FOUND 落 citation 桶、不判红，所以验收判据不能是 grep DOC_NOT_FOUND 归零）。
// 挂四件事（计数全部现取，不硬编码）：夹具自检（投毒必红 + 下界地板不误伤 + 未判定不判红）、
// 真树必须绿、覆盖面三数同屏、汇总七数同屏且拒=0；另钉本门单次墙钟 < 2000 ms（禁止 spawn CLI 拖慢门链）。
{
  const GATE = fileURLToPath(new URL("./scripts/assert-doc-absence-claims.mjs", import.meta.url));
  const run = (args) =>
    spawnSync(process.execPath, [GATE, ...args], {
      env: { ...process.env },
      encoding: "utf8",
      windowsHide: true,
    });

  const self = run(["--selftest"]);
  assert.equal(self.status, 0, `文档缺页断言门自检失败（含"投毒必红"用例）：\n${self.stdout}${self.stderr}`);
  const tally = /selftest\): (\d+)\/(\d+)/.exec(self.stdout || "");
  assert.ok(tally, `自检未打印 selftest: N/M 计数：\n${self.stdout}`);
  assert.equal(Number(tally[1]), Number(tally[2]), `自检用例未全过（${tally[1]}/${tally[2]}）：\n${self.stdout}`);
  const poisoned = Number((/（(\d+) 记含红/.exec(self.stdout || "") || [])[1]);
  assert.ok(poisoned >= 5, `自检投毒例仅 ${poisoned} 记含红（要求 ≥5：声称↔可取互斥必红 + 采集塌 0 + 判据改瞎 + 引用桶 + 未判定桶）：\n${self.stdout}`);

  const t0 = Date.now();
  const real = run([]);
  const ms = Date.now() - t0;
  assert.equal(real.status, 0, `存在「声称本仓没有该文档页 / 该事件名非本档」而检索侧实测可取的互斥：\n${real.stdout}${real.stderr}`);
  // 相对预算（2026-10-30 R2 审计）：原来的绝对墙钟 `ms < 2000` 在慢机 / 并发跑门链时假红。
  // 判据本意是「本门不得 spawn CLI 拖慢门链」⇒ 与**同机**一次空 node 启动比：纯静态扫门给 20× + 250ms 余量
  // （WP8 给本门加了「显式路径不存在」通用腿，要读 2541 个 md/mdc，实测 406ms ≈ 12.7× 基线；
  //  spawn 一次 CLI 的代价是秒级，20× 仍咬得住那类回归），基线本身现测（不是常数），机器整体变慢时两侧一起涨。
  const tBase0 = Date.now();
  const base = spawnSync(process.execPath, ["-e", ""], { encoding: "utf8", windowsHide: true });
  const baseMs = Date.now() - tBase0;
  assert.equal(base.status, 0, "node 空启动基线没跑起来 ⇒ 相对预算无从判");
  assert.ok(ms <= baseMs * 20 + 250, `本门单次 ${ms}ms > 基线 ${baseMs}ms × 20 + 250ms —— 判据本意是禁止 spawn CLI 拖慢门链，请退回纯静态核对（或把扫描面收窄）`);
  const face = /覆盖面：表内 (\d+) 条 \/ 判 (\d+) 档 \/ 被扫文件 (\d+)/.exec(real.stdout || "");
  assert.ok(face, `真跑未打印覆盖面分母（表内条 / 判档 / 被扫文件）：\n${real.stdout}`);
  const sum = /汇总 扫文件=(\d+) 判条目=(\d+) 未判定=(\d+) 引用=(\d+) 拒=(\d+) 采集面=活声称 (\d+)\/登记 (\d+) 地板=文件≥(\d+) 且 判定条目≥(\d+) 且 活声称≥(\d+)/.exec(real.stdout || "");
  assert.ok(sum, `真跑未打印汇总七数（扫文件 / 判条目 / 未判定 / 引用 / 拒 / 采集面 / 地板）：\n${real.stdout}`);
  assert.equal(Number(sum[5]), 0, `汇总行拒=${sum[5]} 而 rc 仍为 0（判据与退出码不一致）`);
  assert.ok(Number(sum[1]) >= Number(sum[8]), `扫文件 ${sum[1]} 低于自报地板 ${sum[8]} 却没红（地板腿失效）`);
  assert.ok(Number(sum[2]) >= Number(sum[9]), `判条目 ${sum[2]} 低于自报地板 ${sum[9]} 却没红（地板腿失效）`);
  assert.ok(Number(sum[6]) >= Number(sum[10]), `活声称 ${sum[6]} 低于自报地板 ${sum[10]} 却没红（地板腿失效）`);
  console.log(
    `  #22 文档缺页断言↔检索实况门: 自检 ${tally[1]}/${tally[2]} 通过（含红投毒 ${poisoned} 记）· 真树 ${ms}ms · 表内 ${face[1]} 条 / 判 ${face[2]} 档 / 被扫 ${face[3]} 件 · 判条目 ${sum[2]} · 未判定 ${sum[3]} · 引用 ${sum[4]} · 拒 ${sum[5]} · 活声称 ${sum[6]}/${sum[7]}（地板 文件≥${sum[8]} / 条目≥${sum[9]} / 声称≥${sum[10]}，均为下界）`,
  );
}
// ── #23 规则树 API 名门（assert-rules-api-names）：挂载 + 证明它真会红 ──────────
// 2026-09-27 切片 1 建档、切片 4 修真缺陷。判据 = fabric/<ver>/.cursor/rules/*.mdc 围栏内的类名，
// 本档 yarn 映射查无而 intermediary 等价类给出本档正解 ⇒【RENAME-STALE】红
// （规划稿 temp/新门问题与建议/规划稿.md）。
// ⚠ 真树现在 0 红，所以本段最要紧的一条不是「真树绿」，而是下面那组**活证八臂**：同一份真映射
//   （MC_SKILL_RULES_DATA 仍指仓库 data/）、只把规则树面换成 tmp 里一份单文件夹具 ——
//   A 旧名必红（点名正解 + 锚）· B 只换标识符必绿 · C 坏 basis 不生效 · D 合形态 basis 真放行 ·
//   E 奇偶不闭合围栏必红并点名 · F 从键集齐全的基线里删一条地板键必红并按名点出 ·
//   G FAPI 与 vanilla 同名的类写进真代码位必须被第二否决源挡下（同一载荷只切 MC_SKILL_RULES_FAPI_SUMMARIES：有件必绿／无件必红）·
//   H --queue 产物跨进程逐字节确定 + 目标落在仓库内即 [QUEUE-IN-REPO] 拒绝。A/B 两臂只差一个标识符 ⇒ rc 差只能是红腿本身。少了这组，
//   「红=0」与「红腿死了」在链上不可区分（切片 4 之前那条「真树 rc=1」免费提供了这半证据，现在要自己挣）。
{
  const GATE = fileURLToPath(new URL("./scripts/assert-rules-api-names.mjs", import.meta.url));
  const run = (args, env = {}) =>
    spawnSync(process.execPath, [GATE, ...args], { env: { ...process.env, ...env }, encoding: "utf8", windowsHide: true });

  mkdirSync(GATE_SCRATCH, { recursive: true });

  const self = run(["--selftest"]);
  assert.equal(self.status, 0, `规则树 API 名门自检失败（夹具含逐条否决投毒 + 现门等价臂）：\n${self.stdout}${self.stderr}`);
  const tally = /selftest: (\d+)\/(\d+)/.exec(self.stdout || "");
  assert.ok(tally, `自检未打印 selftest: N/M 计数：\n${self.stdout}`);
  assert.equal(Number(tally[1]), Number(tally[2]), `自检用例未全过（${tally[1]}/${tally[2]}）：\n${self.stdout}`);

  const real = run([]);
  const reds = (String(real.stderr).match(/【RENAME-STALE】/g) || []).length;
  assert.equal(real.status, 0, `真树 rc=${real.status} —— 规则树里冒出了新的 RENAME-STALE 红（或别的腿红了），逐条看 stderr：\n${real.stderr}`);
  assert.equal(reds, 0, `真树红条数=${reds}（基线 renameStaleRedMax=0 ⇒ 任何一条都算新增缺陷）：\n${real.stderr}`);
  const sum = /汇总 档=(\d+) 有库=(\d+) 类行=(\d+) 等价类=(\d+)\/(\d+)名 名单=(\d+)\(歧义(\d+)\) 语料档=(\d+) \| 文件=(\d+) 判名=(\d+) 桶1=(\d+) 桶2\.\.5=(\d+)\/(\d+)\/(\d+)\/(\d+) \| 红=(\d+) 豁免=(\d+) CLASS-OR-FAPI=(\d+) 队列=(\d+) 未执法腿=(\d+)/.exec(real.stdout || "");
  assert.ok(sum, `真跑未打印汇总（档/库/等价类/名单/桶/红/豁免/队列/未执法腿）：\n${real.stdout}`);
  assert.equal(Number(sum[10]), Number(sum[11]) + Number(sum[12]) + Number(sum[13]) + Number(sum[14]) + Number(sum[15]),
    `判名 ${sum[10]} ≠ 五桶之和（${sum[11]}+${sum[12]}+${sum[13]}+${sum[14]}+${sum[15]}）⇒ 有名字没进任何桶，分母自述不闭合：\n${real.stdout}`);
  assert.ok(Number(sum[16]) <= Number(sum[13]), `红=${sum[16]} 大于桶3=${sum[13]} ⇒ 红腿越出了它声称的判据面：\n${real.stdout}`);
  assert.equal(Number(sum[17]), 0, `真树是靠豁免洗掉 ${sum[17]} 条才做到 0 红 —— 台账 exemptionsMax=0，不许挂账：\n${real.stdout}`);
  assert.equal(Number(sum[20]), 0, `未执法腿=${sum[20]} 非 0 —— 本门若有腿被 markSkip，不得算绿：\n${real.stdout}`);
  assert.ok(/围栏奇偶不闭合文件=0\(上界 0/.test(String(real.stdout)), `真树第二行未印「围栏奇偶不闭合文件=0(上界 0」⇒ 采集面完整性这一腿没在盘上跑：\n${real.stdout}`);

  // 活证：规则树面只放一份 tmp 夹具，映射腿与语料仍读仓库真 data/（所以锚、正解、链全是现产的）。
  // ⚠ scratch 目录名必须带 PID：2026-09-27 两条链并发跑时，固定名 rules-api-names 让对面把我这一臂
  //   刚写的载荷读成别一臂的载荷 ⇒ 假红（诊断与复跑见 CONTRIBUTING L87；同一路径也可以是假绿）。
  const LIVE = jpath(GATE_SCRATCH, `rules-api-names-${process.pid}`);
  const LIVE_DIR = jpath(LIVE, "fabric", "1.14.4", ".cursor", "rules");
  mkdirSync(LIVE_DIR, { recursive: true });
  // 清理不得只走在 happy path：本段末尾那句 rmSync(LIVE) 在任一臂 assert 抛出时根本执行不到，
  // 2026-09-27 实测留过一枚 rules-api-names-<pid>/ 在盘上。'exit' 在断言抛出、进程以非零码终止时
  // 仍会触发 ⇒ 兜底一枚。force:true 只吞 ENOENT，OneDrive 卷抖动仍会抛 ⇒ catch 里必须打印路径，
  // 静默 catch 等于把这条清理腿做成装饰。
  const scratchPaths = [LIVE];
  process.once("exit", () => {
    for (const p of scratchPaths) {
      try {
        rmSync(p, { recursive: true, force: true });
      } catch {
        console.log(`  #23 ⚠ scratch 未清（须人工按名删）：${p}`);
      }
    }
  });
  const liveFile = jpath(LIVE_DIR, "90-poison.mdc");
  const bodyOf = (cls) => [
    "## 活证夹具",
    "",
    "```java",
    "public class MyContainer extends Container {",
    "    private final Inventory blockInventory;",
    "",
    "    public MyContainer(int syncId, PlayerInventory playerInventory) {",
    `        this(syncId, playerInventory, new ${cls}(9));`,
    "    }",
    "}",
    "```",
    "",
  ].join("\n");
  const liveBl = jpath(LIVE, "permissive-baseline.json");
  // 主入口现在要求「基线键集齐全」（缺一键 = 那条棘轮被静默删掉 ⇒ [BASELINE-KEY-LOSS] 红），
  // 所以夹具按导出的必需键生成，地板取 0、上界取宽 —— 键在、数不咬。
  const { REQUIRED_FLOOR_KEYS, REQUIRED_CEILING_KEYS } = await import("./scripts/_lib/api-name-collector.mjs");
  // 上界一律取宽**除了两条我们自己要投毒的**：fenceOddFilesMax=0（臂 E 靠它红）、multiAnchorRedMax=0
  // （设计恒 0）。把它们也放宽到 99 就等于自己把臂 E 熄火 —— 这条注释是本段第二次踩到的（第一次见 L88 的臂 E 假绿）。
  const ceilOf = (k) => (k === "fenceOddFilesMax" || k === "multiAnchorRedMax" ? 0 : k === "renameStaleRedMax" || k === "exemptionsMax" || k === "ambiguousRosterMax" ? 9 : 99);
  writeFileSync(
    liveBl,
    JSON.stringify({
      asOf: "fixture",
      floors: Object.fromEntries(REQUIRED_FLOOR_KEYS.map((k) => [k, 0])),
      ceilings: Object.fromEntries(REQUIRED_CEILING_KEYS.map((k) => [k, ceilOf(k)])),
      basis: {},
    }),
    "utf8",
  );
  const liveEnv = {
    MC_SKILL_RULES_ROOT: LIVE,
    MC_SKILL_RULES_DATA: jpath(import.meta.dirname, "..", "data"),
    MC_SKILL_RULES_BASELINE: liveBl,
  };
  const redLines = (r) => String(r.stderr).split(/\r?\n/).filter((l) => l.includes("【RENAME-STALE】"));

  // 臂 A：写本档旧名 ⇒ 必红，且红行必须点名本档正解 + intermediary 锚（两串都由真映射现产，不手抄）。
  writeFileSync(liveFile, bodyOf("SimpleInventory"), "utf8");
  const armA = run([], liveEnv);
  assert.equal(armA.status, 1, "旧名臂放行 ⇒ 红腿在真映射数据上是死的，真树「红=0」就不算证据");
  assert.equal(redLines(armA).length, 1, `旧名臂红行数=${redLines(armA).length}（须恰好 1）：\n${armA.stderr}`);
  assert.ok(
    /RENAME-STALE】fabric\/1\.14\.4\/\.cursor\/rules\/90-poison\.mdc:8 SimpleInventory → 本档该叫 BasicInventory/.test(String(armA.stderr)),
    `旧名臂红行没点名「复刻位 → BasicInventory」：\n${armA.stderr}`,
  );
  assert.ok(/锚 net\/minecraft\/class_1277/.test(String(armA.stderr)), `旧名臂红行没带 intermediary 锚 ⇒ 正解不是从等价类来的：\n${armA.stderr}`);

  // 臂 B：只把那个标识符换成本档正名 ⇒ 必须绿。A/B 只差一个词，所以 B 证明 A 的红来自名字而非夹具形状。
  writeFileSync(liveFile, bodyOf("BasicInventory"), "utf8");
  const armB = run([], liveEnv);
  assert.equal(armB.status, 0, `正名臂仍 rc=${armB.status} ⇒ 判据在跟夹具形状较劲，不是跟名字：\n${armB.stderr}${armB.stdout}`);
  assert.equal(redLines(armB).length, 0, `正名臂红腿仍响：\n${armB.stderr}`);

  // 豁免两面（都在臂 A 那份红上做）：坏 basis 不得顺手生效；合形态 basis 必须真能放行 ——
  // 否则「坏 basis 仍红」可以是「豁免腿根本不工作」的假象。
  writeFileSync(liveFile, bodyOf("SimpleInventory"), "utf8");
  const exBad = jpath(LIVE, "bad-basis.txt");
  const exGood = jpath(LIVE, "good-basis.txt");
  writeFileSync(exBad, "fabric/1.14.4/.cursor/rules/90-poison.mdc\t8\tSimpleInventory\tBasicInventory\tbecause-i-said-so\tR1\n", "utf8");
  writeFileSync(exGood, "fabric/1.14.4/.cursor/rules/90-poison.mdc\t8\tSimpleInventory\tBasicInventory\tmapping:1.14.4\tR1\n", "utf8");
  const armC = run([], { ...liveEnv, MC_SKILL_RULES_EXEMPTIONS: exBad });
  assert.equal(armC.status, 1, "不合形态的 basis 被放行 ⇒ 豁免表可以靠一句白话洗白红点");
  assert.ok(/EXEMPTION-BAD/.test(String(armC.stderr)), `未点名 EXEMPTION-BAD：\n${armC.stderr}`);
  assert.equal(redLines(armC).length, 1, "坏 basis 的豁免行虽被报 bad，却同时把那条红消掉了 ⇒ 报 bad ≠ 不生效");
  const armD = run([], { ...liveEnv, MC_SKILL_RULES_EXEMPTIONS: exGood });
  assert.equal(
    armD.status,
    0,
    `合形态 basis 没能放行（rc=${armD.status}）⇒ 臂 C 的「红仍在」可能只是因为豁免腿根本不工作：\n${armD.stderr}${armD.stdout}`,
  );
  assert.equal(redLines(armD).length, 0, `合形态 basis 下红腿仍响：\n${armD.stderr}`);
  assert.ok(/豁免=1/.test(String(armD.stdout)), `放行未计入 豁免= 计数（洗红不留痕）：\n${armD.stdout}`);

  // 臂 E：奇偶不闭合的围栏 ⇒ 必须红并点名。理由不是格式洁癖 —— fenceIds 从落单那道围栏起把内外读反，
  // 该文件后半篇的名字可以整段不进判名面，而汇总里的 文件= 仍是一个看起来正常的数（采集面塌缩）。
  // 三道围栏 = 奇数（第一道开、第二道其实把上一块关掉、第三道又开 ⇒ b 那行落在块外）。
  writeFileSync(liveFile, "```java\npublic class C extends Container {\n    Object a = new BasicInventory(9);\n```java\n    Object b = new PlayerInventory();\n```\n", "utf8");
  const armE = run([], liveEnv);
  assert.equal(armE.status, 1, "奇偶不闭合围栏被放行 ⇒ 后半篇可以整段不被判名而门仍绿（采集面塌缩无人管）");
  assert.ok(/\[FENCE-ODD\] fabric\/1\.14\.4\/\.cursor\/rules\/90-poison\.mdc/.test(String(armE.stderr)), `未点名 FENCE-ODD：\n${armE.stderr}`);
  assert.ok(/围栏奇偶不闭合文件=1\(上界 0/.test(String(armE.stdout)), `第二行未数出不闭合件数与上界：\n${armE.stdout}`);
  // 臂 F：从**键集齐全**的基线里只删掉一条地板键 ⇒ 必须红，并按名点出那一键。
  // 对照 = 臂 B（同一份干净载荷 + 键齐全的基线 ⇒ rc=0）：所以这里的红只可能来自被删的键本身。
  // 为什么要管：compareFloors 是「按基线现有哪些键」循环的 ⇒ 删键比把地板写成 0 更安静，等于静默撤掉一条棘轮。
  const blStripped = jpath(LIVE, "baseline-stripped.json");
  writeFileSync(
    blStripped,
    JSON.stringify({
      asOf: "fixture",
      floors: Object.fromEntries(REQUIRED_FLOOR_KEYS.filter((k) => k !== "bucket1Min").map((k) => [k, 0])),
      ceilings: Object.fromEntries(REQUIRED_CEILING_KEYS.map((k) => [k, ceilOf(k)])),
      basis: {},
    }),
    "utf8",
  );
  writeFileSync(liveFile, bodyOf("BasicInventory"), "utf8");
  const armF = run([], { ...liveEnv, MC_SKILL_RULES_BASELINE: blStripped });
  assert.equal(armF.status, 1, "从基线删一条地板键仍然放行 ⇒ 「删键做绿」没被堵（棘轮可以整条静默消失）");
  assert.ok(/\[BASELINE-KEY-LOSS\] bucket1Min/.test(String(armF.stderr)), `未按名点出被删的那一条键：\n${armF.stderr}`);
  assert.equal(redLines(armF).length, 0, `删键红顺带把内容判成了 RENAME-STALE ⇒ 两腿混在一起，红因不可归因：\n${armF.stderr}`);

  // 臂 G：FAPI 否决面的**第二来源**（逐档 fabric-api 摘要件）必须真接在线上。
  // 为什么必须有这条：规划稿 §27 ① 登记的洞 —— 语料正文从不写 FAPI 的限定名（实测 data/fabric_{1.18.2,1.19.4,1.20.1}
  // 里 net[/.]fabricmc.*TagProvider = 0 串），所以 FabricTagProvider$BlockTagProvider 这类「与 vanilla 历史名同名的
  // FAPI 嵌套类」进不了语料名单；本轮现扫 12 条桶 3 未决里有 6 条 BlockTagProvider 只靠「非强类型位 + 箭头简写行」挡着。
  // ⇒ 作者把它写进真代码位就会假红。两臂只差 MC_SKILL_RULES_FAPI_SUMMARIES 一个 env，载荷逐字相同 ⇒ 红因只能来自那个来源。
  const G_EMPTY = jpath(LIVE, "fapi-empty-dir");
  mkdirSync(G_EMPTY, { recursive: true });
  const SUMS_DIR = jpath(import.meta.dirname, "data", "loader-api-summaries");
  writeFileSync(liveFile, bodyOf("BasicInventory"), "utf8"); // 1.14.4 那面退回干净载荷 ⇒ 红只可能来自 1.19.4 这份新夹具
  const gRules = jpath(LIVE, "fabric", "1.19.4", ".cursor", "rules");
  mkdirSync(gRules, { recursive: true });
  writeFileSync(
    jpath(gRules, "90-fapi.mdc"),
    [
      "## 活证夹具 · FAPI 与 vanilla 同名的类",
      "",
      "```java",
      "public void register(FabricDataOutput output) {",
      "    pack.addProvider(new BlockTagProvider(output));",
      "}",
      "```",
      "",
    ].join("\n"),
    "utf8",
  );
  const armG1 = run([], { ...liveEnv, MC_SKILL_RULES_FAPI_SUMMARIES: SUMS_DIR });
  assert.equal(armG1.status, 0, `摘要件在册时 FAPI 名仍判红 ⇒ 第二否决源没接线（§27 ① 那条洞还开着）：\n${armG1.stderr}`);
  // 印数只钉**形状 + 算术不变式**，不钉分子：上一版这里写死 `摘要件1[01]\/14档`（把「11 档在场」当契约），
  // 于是 2026-09-28 补满 14/14 之后本臂假红 —— 合法扩容把断言打红，正是本页反复登记的「门自印分母别写死」。
  // 现在要求：该来源至少有一档在场（0 = 没接），且「在场 + 缺席 = 档数」这条算术必须闭合。
  const printedSums = (re) => {
    const mm = re.exec(String(armG1.stdout));
    if (!mm) return null;
    return { present: Number(mm[1]), packs: Number(mm[2]), absent: Number(mm[3]) };
  };
  const s2 = printedSums(/FAPI否决源=语料\d+名\+摘要件(\d+)\/(\d+)档\(逐档\d+·并集\d+·缺席(\d+)\)/);
  assert.ok(s2 && s2.present >= 1 && s2.present + s2.absent === s2.packs && s2.packs >= 1,
    `汇总第二行没把第二来源（fabric-api 摘要件）的在场数按形状印出来（在场≥1 ∧ 在场+缺席=档数）⇒ 这腿在盘上跑了但没被读到：\n${armG1.stdout}`);
  // 第三来源（loader 摘要件）在场数必须同形状印出来。真树上它目前否决 0 名（现扫：只有 ③ 能否决、
  // 又落在等价类锚集里的名字 = 0 个 ⇒ 机制证据在门自己的 T57–T59 合成夹具那边），但**印数**这条要钉住：
  // 谁把 ③ 接断了，输出上必须看得见（否则「接了但没人查」与「没接」不可区分）。同样不钉分子。
  const s3 = printedSums(/\+loader摘要件(\d+)\/(\d+)档\(逐档\d+·并集\d+·缺席(\d+)\)/);
  assert.ok(s3 && s3.present >= 1 && s3.present + s3.absent === s3.packs && s3.packs >= 1,
    `汇总第二行没把第三来源（loader 摘要件）的在场数按形状印出来（在场≥1 ∧ 在场+缺席=档数）：\n${armG1.stdout}`);
  const armG2 = run([], { ...liveEnv, MC_SKILL_RULES_FAPI_SUMMARIES: G_EMPTY });
  assert.equal(armG2.status, 1, `把第二来源摘掉仍然放行 ⇒ 臂 G1 的绿不是来自那个来源（可能整条红腿就没接线）：\n${armG2.stdout}`);
  assert.ok(
    /【RENAME-STALE】fabric\/1\.19\.4\/\.cursor\/rules\/90-fapi\.mdc:\d+ BlockTagProvider → 本档该叫 VanillaBlockTagProvider/.test(String(armG2.stderr)),
    `摘掉第二来源后没有按本档 vanilla 正解点名 ⇒ 洞的形状与我量到的不一致：\n${armG2.stderr}`,
  );
  rmSync(LIVE, { recursive: true, force: true });

  // 臂 H：--queue 的两条腿在链上原本**没有任何执法证据**。
  // H1 确定性（规划稿 §21 原话是「同一输入跑两次，队列文件逐字节相同」）：selftest 的 T36 是**同进程**跑两遍，
  //    readdir 顺序必然一致 ⇒ 那一轴结构上抓不到「格式化函数不排序」（T52 钉机制，本臂钉线上真路径 + 真 1,090 行）。
  //    必须读**真树**（liveEnv 那套 tmp 规则树只有两枚夹具文件，队列接近空，比对两份空文件也「逐字节相同」= 假证）。
  // H2 写盘禁令：队列被指进仓库面 ⇒ 必须 rc=1 并点名 QUEUE-IN-REPO，且磁盘上不得出现该文件。
  const { verCmp: vcQ } = await import("./scripts/_lib/api-name-collector.mjs");
  const TMP_ROOT = process.env.TEMP ?? process.env.TMP ?? "/tmp"; // 队列产物必须在仓库外，否则撞 H2 那条禁令
  const q1p = jpath(TMP_ROOT, `rules-names-queue-${process.pid}-1.tsv`);
  const q2p = jpath(TMP_ROOT, `rules-names-queue-${process.pid}-2.tsv`);
  scratchPaths.push(q1p, q2p); // 抛出路径上也不得留盘（同 §#23 兜底钩子的裁定）
  const armH1 = run([`--queue=${q1p}`], {});
  const armH2 = run([`--queue=${q2p}`], {});
  assert.equal(armH1.status, 0, `真树带 --queue 不放行（rc=${armH1.status}）⇒ 本臂与「真树 rc=0」那条不同源，比较无意义：\n${armH1.stderr}`);
  const qm = /队列=(\d+)/.exec(String(armH1.stdout));
  assert.ok(qm, `带 --queue 的跑没印汇总的「队列=N」⇒ 下面的行数对账没有分母：\n${armH1.stdout}`);
  const bodyOf1 = readFileSync(q1p, "utf8");
  const bodyOf2 = readFileSync(q2p, "utf8");
  assert.equal(bodyOf1 === bodyOf2, true, `两次 --queue 产物不逐字节相同（${bodyOf1.length}B vs ${bodyOf2.length}B）⇒ 队列行序仍随目录枚举序变，人工审的 diff 全是噪音`);
  const qRows = bodyOf1.split(/\r?\n/).slice(1).filter(Boolean).map((l) => l.split("\t"));
  assert.equal(qRows.length, Number(qm[1]), `队列文件行数=${qRows.length} 与自印「队列=${qm[1]}」不等 ⇒ 表头/行数口径分叉，或 renderQueue 漏了行`);
  assert.ok(qRows.length >= 500, `队列只有 ${qRows.length} 行 ⇒ 这份「逐字节相同」可能是两份近空文件，不构证据`);
  let orderBad = null;
  for (let i = 1; i < qRows.length; i++) {
    const [a, b] = [qRows[i - 1], qRows[i]];
    const pc = vcQ(String(a[1]).slice("fabric_".length), String(b[1]).slice("fabric_".length));
    if (pc > 0) { orderBad = `第 ${i} 行 pack 数值序倒退：${a[1]} 之后出现 ${b[1]}（字典序会把 1.21.10 排到 1.21.8 前面）`; break; }
    if (pc < 0) continue;
    if (String(a[2]) > String(b[2])) { orderBad = `第 ${i} 行同档内 relPath 倒退：${a[2]} → ${b[2]}`; break; }
    if (String(a[2]) !== String(b[2])) continue;
    if (Number(a[3]) > Number(b[3])) { orderBad = `第 ${i} 行同文件行号倒退：${a[2]}:${a[3]} → ${b[3]}`; break; }
    if (Number(a[3]) === Number(b[3]) && String(a[4]) > String(b[4])) { orderBad = `第 ${i} 行同行号名序倒退：${a[4]} → ${b[4]}`; break; }
  }
  assert.equal(orderBad, null, `队列不是 §21 要求的 pack 数值序 → relPath → line → id：${orderBad}`);
  const inRepo = jpath(GATE_SCRATCH, `queue-in-repo-${process.pid}.tsv`);
  try { rmSync(inRepo, { force: true }); } catch {}
  const armH3 = run([`--queue=${inRepo}`], {});
  assert.equal(armH3.status, 1, `队列被指进仓库面却放行（rc=${armH3.status}）⇒ 「本门不写仓库」那条禁令在链上没人执法`);
  assert.ok(/QUEUE-IN-REPO/.test(String(armH3.stderr)), `拒绝写进仓库时没点名 QUEUE-IN-REPO：\n${armH3.stderr}`);
  let leaked = "gone";
  try { leaked = readFileSync(inRepo, "utf8").slice(0, 40); } catch {}
  assert.equal(leaked, "gone", `禁令只印了句话、文件照样落盘（前 40 字：${leaked}）⇒ 写盘禁令是装饰`);
  for (const p of [q1p, q2p, inRepo]) { try { rmSync(p, { force: true }); } catch {} }

  // 不许静默绿 ①：缺基线 = 棘轮不存在 ⇒ 必须红
  const noBaseline = run([], { MC_SKILL_RULES_BASELINE: jpath(GATE_SCRATCH, "names-none.json") });
  assert.equal(noBaseline.status, 1, "缺基线文件却放行 ⇒ 采集面地板可以整张被删掉做绿");
  assert.ok(/缺基线文件/.test(String(noBaseline.stderr)), `缺基线时未点名「缺基线」：\n${noBaseline.stderr}`);

  // 不许静默绿 ②：地板高于实扫 ⇒ FLOOR-LOW 必须咬住（证明地板腿在链上真跑，不是装饰）
  const lowFile = jpath(GATE_SCRATCH, `names-low-baseline-${process.pid}.json`);
  writeFileSync(lowFile, JSON.stringify({ asOf: "fixture", floors: { judgedNamesMin: 999999 }, ceilings: {}, basis: {} }), "utf8");
  scratchPaths.push(lowFile); // 上面两句与下面三条断言之间若抛出，这枚文件同样不得留盘
  const low = run([], { MC_SKILL_RULES_BASELINE: lowFile });
  assert.equal(low.status, 1, "地板 999999 仍放行 ⇒ compareFloors 腿挂了");
  assert.ok(/FLOOR-LOW/.test(String(low.stderr)), `地板跌破未印 FLOOR-LOW：\n${low.stderr}`);
  rmSync(lowFile, { force: true }); // 带 PID 的名字每轮都会新增一枚 ⇒ 用完即删，别把 scratch 目录养成堆积场

  // 原「不许静默绿 ③：坏 basis 不生效」那条改在上文臂 C/D —— 它以前是**蹭**真树那条红做的证；
  // 红被修掉后蹭不到了，所以换成 tmp 夹具上自己造的红（同一份真映射）。EXEMPTION-STALE /
  // EXEMPTION-FABRICATED 两形由该门 selftest 的 T29 / T30 钉（见 assert-rules-api-names.mjs）。

  console.log(
    `  #23 规则树 API 名门: 自检 ${tally[1]}/${tally[2]} · 真树 rc=0 红 0（靠豁免洗的 ${sum[17]} 条）· 档=${sum[1]} 有库=${sum[2]} 判名=${sum[10]} 桶1=${sum[11]} 队列=${sum[19]} · 活证 旧名必红/正名必绿/坏 basis 不生效/好 basis 真放行/奇围栏塌缩必红/删基线键必红/FAPI 第二来源必挡（同臂另核第三来源 loader 摘要件的在场数必印）/队列跨进程确定+写进仓库被拒 八臂 · 缺基线红 / 地板跌破红 两项挂载生效`,
  );
}
// ── scratch 分叉的收尾：把「每跑各建目录 = 把垃圾藏进新目录」变成可见 + 可咬 ────────────────
// 判的是「名单之外的新居民」，不是「居民总数为 0」。原因实测过一次：按 0 判会让整条链替别人欠的账红 ——
// 首跑就数出 3 枚（写它们的是 :2911 / :2916 / :3222 三块，其中两块从不删夹具）。
// 名单只许降；三块都清干净后把它降为空集，那时这条就退化成「泄漏必须为 0」。
// 计数钩子本身在起跑处用双臂自证（造一枚必数得出 1、收掉必数得出 0），所以这里的数是量出来的不是装饰。
const SCRATCH_RESIDENTS = new Set(["prune-case", "yarn-attest-bad-list.txt", "yarn-attest-empty.txt"]);
{
  const leak = scratchLeak();
  const topOf = (p) => p.slice(GATE_SCRATCH.length + 1).split(/[\\/]/)[0];
  const unknown = leak.filter((p) => !SCRATCH_RESIDENTS.has(topOf(p)));
  const quiet = [...SCRATCH_RESIDENTS].filter((n) => !leak.some((p) => topOf(p) === n));
  // 「共留」只统计 run-<数字> 形状（自己的 / PID 还活 / 未到龄）；非 run-* 在循环里走 continue、根本不进 kept。
  // 本行原措辞把「非 run-*」写进那一句，读起来像它被数进来了 —— 同一族「披露位 ≠ 实测量」，现按语义分列两个数。
  const foreign = scExists(SCRATCH_ROOT)
    ? scReaddir(SCRATCH_ROOT, { withFileTypes: true }).filter((e) => !/^run-\d+$/.test(e.name)).length
    : 0;
  console.log(
    `  §scratch 分叉: 根=${process.env.MC_SKILL_GATE_SCRATCH || `run-${process.pid}`} · ` +
      `起跑扫掉陈旧 ${SCRATCH_SWEEP.deleted.length} 枚（自己的/PID 还活/未到龄 共留 ${SCRATCH_SWEEP.kept} 枚 · 另有非 run-* 形状 ${foreign} 件按形状规则一律不碰）· ` +
      `本轮居民 ${leak.length} 枚（名单内 ${leak.length - unknown.length}／名单外 ${unknown.length}）` +
      (quiet.length ? ` · 名单里 ${quiet.length} 枚本轮没出现（${quiet.join(" ")}）⇒ 可下调` : ""),
  );
  assert.equal(
    unknown.length,
    0,
    `出现了名单之外的新夹具 ${unknown.length} 枚 ⇒ 有块新建了 scratch 却不收，每跑各建目录正是把它们藏起来：\n` +
      unknown.map((p) => `  - ${p.slice(GATE_SCRATCH.length + 1)}`).join("\n"),
  );
}
console.log(renderUnenforced(UNENFORCED));
console.log("script helper regression tests passed");
