import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { validateAddonManifest, validateBpJson } from "../bedrock/index.js";
import { analyzeBuildLog } from "../build-log/index.js";
import { validateDatapackJson } from "../datapack/index.js";
import { checkDependencies } from "../diagnostics/index.js";
import { detectModProject } from "../platform-pack/detect.js";
import { inspectPlaytestEvidence } from "../playtest-evidence/index.js";
import { analyzePortingPath } from "../porting/index.js";
import { isExactMcVersionToken } from "../utils/minecraft-version.js";
import { nativeReal } from "../utils/path.js";
import { validateProject } from "./index.js";

type State = "passed" | "failed" | "missing_prerequisite" | "unverified" | "not_applicable";
type Check = { id: string; status: State; message: string; details?: unknown };
export interface ChecklistInput {
  workflow: "build" | "port" | "playtest";
  projectPath?: string;
  platform?: string;
  version?: string;
  targetPlatform?: string;
  targetVersion?: string;
  sourceMapping?: string;
  targetMapping?: string;
  buildLogPath?: string;
  evidenceDir?: string;
  receiptPath?: string;
}

function object(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : undefined;
}
function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 20) : [];
}
function errorText(e: unknown): string { return (e instanceof Error ? e.message : String(e)).slice(0, 500); }
function isMissing(e: unknown): boolean { return (e as NodeJS.ErrnoException)?.code === "ENOENT"; }
function sha256(bytes: Buffer): string { return createHash("sha256").update(bytes).digest("hex"); }

function inProject(root: string, child: string): string {
  const full = resolve(root, child);
  const rel = relative(root, full);
  if (!rel || rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) throw new Error("路径必须在选定工程目录内");
  return full;
}
function readLocal(root: string, name: string, maxBytes: number): Buffer {
  const p = inProject(root, name);
  const st = lstatSync(p);
  if (!st.isFile() || st.size > maxBytes) throw new Error("证据不是普通文件或超过读取上限：" + name);
  inProject(root, nativeReal(p));
  const bytes = readFileSync(p);
  if (bytes.length !== st.size || lstatSync(p).mtimeMs !== st.mtimeMs) throw new Error("读取期间文件发生变化：" + name);
  return bytes;
}

// Hash a bounded, declared source/config scope. Build outputs and acceptance logs
// aren't inputs (otherwise writing a receipt would invalidate its own digest).
const INPUTS = [
  "src", "buildSrc", "gradle", "libs", "build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts",
  "gradle.properties", "gradlew", "gradlew.bat", "mods.toml", "META-INF", "fabric.mod.json",
  "quilt.mod.json", "manifest.json", "recipes", "entities", "items", "blocks", "loot_tables",
] as const;
function snapshot(root: string) {
  const paths: string[] = [];
  const walk = (name: string, optional = false, depth = 0): void => {
    if (depth > 28 || paths.length >= 6_000) throw new Error("工程输入过大，未完整取证");
    const p = inProject(root, name);
    let st;
    try { st = lstatSync(p); } catch (e) { if (optional && isMissing(e)) return; throw e; }
    if (st.isSymbolicLink()) throw new Error("源目录中有链接，未完整取证：" + name);
    if (st.isDirectory()) for (const entry of readdirSync(p).sort()) walk(name + "/" + entry, false, depth + 1);
    else if (st.isFile()) paths.push(name);
  };
  for (const name of ["settings.gradle", "settings.gradle.kts"]) {
    try {
      const settings = readLocal(root, name, 512 * 1024).toString("utf8");
      // No Gradle execution to evaluate arbitrary includes or build composition.
      if (/^\s*(?:include|includeBuild|includeFlat)\b/m.test(settings)) {
        throw new Error("选的是复合或多模块构建根，无法绑定完整输入；请验收单一 loader 模组模块");
      }
    } catch (e) { if (!isMissing(e)) throw e; }
  }
  for (const name of INPUTS) walk(name, true);
  paths.sort();
  if (!paths.length) throw new Error("未找到可核验的工程输入");
  const hash = createHash("sha256").update("mc-skill/project-inputs@1\0");
  let size = 0;
  for (const name of paths) {
    const bytes = readLocal(root, name, Math.min(32 * 1024 * 1024, 128 * 1024 * 1024 - size));
    size += bytes.length;
    hash.update(name).update("\0").update(sha256(bytes)).update("\0");
  }
  return { paths, sha256: hash.digest("hex"), bytes: size };
}

function reviewRecipes(root: string, paths: string[], platform: string, version?: string): Check {
  const recipes = paths.filter(path => platform === "bedrock"
    ? /^recipes\/.+\.json$/i.test(path)
    : /^src\/[^/]+\/resources\/data\/[^/]+\/recipes?\/.+\.json$/i.test(path));
  if (!recipes.length) return { id: "recipes", status: "not_applicable", message: "本轮输入范围内未发现配方 JSON" };
  if (platform !== "bedrock" && !version) return { id: "recipes", status: "unverified", message: "需要明确 Java Minecraft 版本才能校验配方" };
  const failures: { path: string; errors: string[] }[] = [], unreadable: { path: string; error: string }[] = [];
  for (const path of recipes) {
    try {
      const json = readLocal(root, path, 2 * 1024 * 1024).toString("utf8");
      const result = platform === "bedrock" ? validateBpJson("recipe", json) : validateDatapackJson({ kind: "recipe", version, jsonContent: json });
      if (("valid" in result ? result.valid : result.ok) !== true) failures.push({ path, errors: strings(result.errors) });
    } catch (e) { unreadable.push({ path, error: errorText(e) }); }
  }
  return {
    id: "recipes", status: failures.length ? "failed" : unreadable.length ? "unverified" : "passed",
    message: "已发现 " + recipes.length + " 个配方；实测错误 " + failures.length + " 个，不可读 " + unreadable.length + " 个",
    details: { files: recipes.length, failedCount: failures.length, failures: failures.slice(0, 20), unreadable: unreadable.slice(0, 20) },
  };
}

export async function inspectProjectChecklist(input: ChecklistInput) {
  const checks: Check[] = [];
  const add = (id: string, status: State, message: string, details?: unknown) => checks.push({ id, status, message, ...(details === undefined ? {} : { details }) });
  let project: { path: string; platform?: string; version?: string; inputSha256?: string; inputFiles?: number; inputBytes?: number } | undefined;
  const finish = () => {
    const status: State = checks.some(x => x.status === "failed") ? "failed"
      : checks.some(x => x.status === "missing_prerequisite") ? "missing_prerequisite"
      : checks.some(x => x.status === "unverified") ? "unverified" : "passed";
    return { ok: true, passed: status === "passed", status, workflow: input.workflow, readOnly: true, project, checks,
      scope: "只验所列检查、选定工程和精确版本；不运行 Gradle、下载依赖、启动游戏或证明未执行的任务",
      nextSteps: checks.filter(x => x.status !== "passed" && x.status !== "not_applicable").map(x => ({ check: x.id, message: x.message })) };
  };
  const explicit = input.projectPath?.trim();
  if (!explicit || !isAbsolute(explicit)) {
    add("project", "missing_prerequisite", "传入已有模组/附加包的绝对 projectPath；用单一 loader 子工程，不选知识库脚手架");
    return finish();
  }
  let root: string;
  try { root = nativeReal(explicit); if (!lstatSync(root).isDirectory()) throw new Error("不是工程目录"); }
  catch (e) { add("project", "missing_prerequisite", "找不到可读取的工程目录", errorText(e)); return finish(); }

  project = { path: root };
  let detected;
  try { detected = detectModProject({ projectPath: root }); }
  catch (e) { add("project", "unverified", "项目探测失败", errorText(e)); return finish(); }
  const platform = detected.platform;
  const sourceVersion = detected.minecraftVersion ?? undefined;
  if (!platform || platform === "unknown" || (detected.ok && detected.multiLoader) || (!detected.ok && detected.action.code !== "PACK_NOT_FOUND")) {
    add("project", "missing_prerequisite", "无法确定单一模组平台；请检查工程元数据或明确选择 loader 子工程", detected);
    return finish();
  }
  const version = platform === "bedrock" ? input.version?.trim() : sourceVersion;
  project.platform = platform;
  project.version = version;
  if (input.platform && input.platform !== platform) add("target", "failed", "声明平台与被检查的工程不一致", { expected: input.platform, detected: platform });
  if (platform === "bedrock") {
    if (version && !isExactMcVersionToken(version)) add("version", "missing_prerequisite", "Bedrock 运行版本必须是精确数字；stable 资料渠道不是游戏版本");
    else if (!version) add("version", "missing_prerequisite", "请提供 Bedrock 目标引擎版本；manifest 的 min_engine_version 不是运行版本");
    else add("version", "passed", "已指定 Bedrock 目标版本，未声称这是实际运行版本");
  } else if (!version || !isExactMcVersionToken(version)) {
    add("version", "missing_prerequisite", "工程没有能核实的精确 Minecraft 版本；检查 Gradle 配置");
  } else if (input.version && input.version !== version) {
    add("version", "failed", "声明 Minecraft 版本与工程版本不一致", { expected: input.version, detected: version });
  } else add("version", "passed", "使用工程的精确 Minecraft 版本");
  add("project", "passed", "已识别单一模组平台", { platform, rulePack: detected.packFound, version: sourceVersion });

  const identifiedVersion = version && isExactMcVersionToken(version) ? version : undefined;
  let at: ReturnType<typeof snapshot> | undefined;
  try {
    at = snapshot(root);
    Object.assign(project, { inputSha256: at.sha256, inputFiles: at.paths.length, inputBytes: at.bytes });
    add("inputs", "passed", "已读取可复现的工程输入范围", { files: at.paths.length, sha256: at.sha256 });
  } catch (e) { add("inputs", "unverified", "未能取得有界工程快照；不能绑定运行证据", errorText(e)); }

  if (platform === "bedrock") {
    try {
      const manifest = validateAddonManifest(readLocal(root, "manifest.json", 512 * 1024).toString("utf8"));
      add("structure", manifest.ok === true ? "passed" : "failed", manifest.ok === true ? "附加包 manifest 通过静态校验" : "附加包 manifest 未通过", { errors: strings(manifest.errors), warnings: strings(manifest.warnings) });
    } catch (e) { add("structure", isMissing(e) ? "missing_prerequisite" : "unverified", "请选包含可读 manifest.json 的包根目录", errorText(e)); }
    add("dependencies", "not_applicable", "Java loader 依赖检查不适用于 Bedrock");
  } else {
    try {
      const s = validateProject({ projectPath: root });
      add("structure", s.passed === true ? "passed" : s.status === "skipped" ? "unverified" : "failed",
        s.passed === true ? "模组工程通过现有静态检查" : (s.action?.message ?? "模组工程结构未通过"),
        { errors: s.errors.slice(0, 20), warnings: s.warnings.slice(0, 20), checks: s.checks });
      const d = checkDependencies("", undefined, undefined, undefined, { projectPath: root });
      const conflicts = Array.isArray(d.loaderConflicts) ? d.loaderConflicts : [];
      add("dependencies", d.ok === true && conflicts.length === 0 ? "passed" : "failed",
        "已检查声明的 loader 依赖，不做依赖安装或解析", { issues: strings(d.issues), conflicts: conflicts.slice(0, 20), suggestions: strings(d.suggestions) });
    } catch (e) { add("structure", "unverified", "静态工程或依赖读取失败", errorText(e)); }
  }
  if (at) checks.push(reviewRecipes(root, at.paths, platform, identifiedVersion));
  else add("recipes", "unverified", "工程输入不可用，未核验配方");

  let receipt: Record<string, unknown> | undefined;
  if (input.receiptPath && input.workflow !== "port") {
    try {
      const value = object(JSON.parse(readLocal(root, input.receiptPath, 32 * 1024).toString("utf8")));
      if (!value || value.schema !== "mc-skill/project-proof@1" || value.workflow !== input.workflow ||
          !identifiedVersion || value.version !== identifiedVersion || value.platform !== platform ||
          !at || value.projectInputSha256 !== at.sha256) {
        add("receipt", "unverified", "回执没有绑定当前工程输入、平台、版本和验收流程；不可拿旧结果判绿");
      } else receipt = value;
    } catch (e) { add("receipt", isMissing(e) ? "missing_prerequisite" : "unverified", "无法读取工作流回执", errorText(e)); }
  }

  if (input.workflow === "build") {
    if (platform === "bedrock") {
      add("build", "unverified", "已查附加包静态结构；此入口不能核实 .mcpack 打包或实际引擎载入，不能判 build 通过");
    } else if (!input.buildLogPath) {
      add("build", "unverified", "没提供实际构建日志；请在自己的 CI 或终端运行构建，保留退出码及日志");
    } else {
      try {
        const raw = readLocal(root, input.buildLogPath, 16 * 1024 * 1024);
        const log = raw.toString("utf8");
        const outcomes = [...log.matchAll(/^\s*BUILD (SUCCESSFUL|FAILED)(?: in [^\r\n]+)?\s*$/gm)].map(m => m[1]);
        const analysis = analyzeBuildLog({ logText: log, minecraftVersion: identifiedVersion });
        const matching = receipt?.logSha256 === sha256(raw);
        if (outcomes.at(-1) === "FAILED" || (matching && typeof receipt?.exitCode === "number" && receipt.exitCode !== 0) || analysis.issueCount > 0) {
          add("build", "failed", "提供的实际构建记录含失败信号", { issueCount: analysis.issueCount, issues: analysis.issues.slice(0, 12), lastOutcome: outcomes.at(-1) });
        } else if (outcomes.length !== 1 || outcomes[0] !== "SUCCESSFUL" || !matching || receipt?.exitCode !== 0 || analysis.truncated) {
          add("build", "unverified", "需要一次完整、已结束的构建及同一工程输入的 CI 回执；单个成功字样或没有错误都不能认证");
        } else add("build", "passed", "构建成功、退出码、日志摘要和本次工程输入回执一致");
      } catch (e) {
        add("build", isMissing(e) ? "missing_prerequisite" : "unverified", "构建日志不可用；请提供工程内的日志文件", errorText(e));
      }
    }
  } else if (input.workflow === "playtest") {
    if (platform === "bedrock") add("playtest", "unverified", "当前 Java 驱动证据协议不能验证 Bedrock 引擎行为");
    else if (!input.evidenceDir) add("playtest", "unverified", "未提供已运行的 Playtest 证据；不会自动启动游戏");
    else {
      const result = inspectPlaytestEvidence({ projectPath: root, evidenceDir: resolve(root, input.evidenceDir) });
      const terminal = object(object(result.artifacts)?.roundStatus);
      if (result.ok !== true) add("playtest", "missing_prerequisite", "证据不存在或不在已授权 Playtest 目录内", result.message);
      else if (result.verdict === "fail") add("playtest", "failed", "Playtest 证据判定失败", strings(result.verdictReasons));
      else if (result.verdict !== "pass" || terminal?.phase !== "complete" || terminal.stable !== true ||
          typeof terminal.roundId !== "string" || receipt?.roundId !== terminal.roundId) {
        add("playtest", "unverified", "需要本轮完整 Playtest 证据及相同 roundId 的工程回执", strings(result.verdictReasons));
      } else add("playtest", "passed", "本轮 Playtest 通过，完整轮次与当前工程回执一致", { roundId: terminal.roundId });
    }
  } else if (!input.targetPlatform || !input.targetVersion || !isExactMcVersionToken(input.targetVersion)) {
    add("port", "missing_prerequisite", "移植验收必须明确 targetPlatform 与精确 targetVersion");
  } else if (platform === "bedrock" || input.targetPlatform === "bedrock") {
    add("port", "unverified", "Java 调用点验收不能证明 Bedrock Script API 或 Java/Bedrock 跨面迁移");
  } else {
    try {
      const result = object(JSON.parse(await analyzePortingPath({
        projectPath: root, targetPlatform: input.targetPlatform, targetVersion: input.targetVersion,
        includeApiMigration: true, sourceMapping: input.sourceMapping, targetMapping: input.targetMapping,
      })));
      const api = object(result?.apiMigration);
      const sites = Array.isArray(api?.callSites) ? api.callSites.map(object).filter(Boolean) : [];
      const changed = sites.filter(x => x?.status === "changed");
      const undecided = sites.filter(x => x?.status !== "retained" && x?.status !== "changed");
      if (changed.length) add("port", "failed", "已证实有调用点签名变化，需要处理后复验", { counts: api?.counts, changed: changed.slice(0, 20) });
      else if (result?.ok !== true || api?.status !== "complete" || !sites.length || undecided.length) {
        add("port", "unverified", "只有路径建议、没有调用点或有未知调用，不能判移植已验收", { counts: api?.counts, limitations: api?.limitations, error: result?.error });
      } else {
        add("port", "passed", "本次有证据的 Java 调用均可保留", { counts: api?.counts });
        add("target-build", "unverified", "静态调用点不能认证目标工程；迁移后请对目标工程另跑 workflow=build");
      }
    } catch (e) { add("port", "unverified", "移植证据不可读取", errorText(e)); }
  }
  return finish();
}
