#!/usr/bin/env node
/**
 * playtest-build-env.mjs —— 本机 Gradle **复编译 env** 助手（台账坑位 192）。
 *
 * 为什么要有它（本轮 neoforge 1.21.5 档**连续失败三次**才过的真机实证）：
 *   ① `Gradle requires JVM 17 or later to run. Your build is currently configured to use JVM 8`
 *      —— 本机默认 `java` 是 **JDK 8** ⇒ 必须显式 `JAVA_HOME=<JDK 21>`。
 *   ② `Plugin [id: 'net.neoforged.moddev', version: '2.0.144'] was not found`
 *      —— **Gradle 根指错** ⇒ 必须 `GRADLE_USER_HOME=<含 neoforge 21.5.98 userdev.jar 的缓存根>`
 *      （本机那份在 `F:\\MOD_TEST_T1CA`；而 `F:\\MOD_TEST\\caches` 里**没有** 21.5.98 的 userdev.jar）。
 *   ③ `Configuration cache state could not be cached … artifactManifestEntries`
 *      —— ModDevGradle 的配置缓存序列化会失败 ⇒ 必须 `--no-configuration-cache`。
 *   三者齐了才 **BUILD SUCCESSFUL in 13s**。
 *
 * 口径（别外推）：
 *   - **一切本机路径都来自 env**，代码里**不留任何本机绝对路径**：
 *     JDK 候选只认 `MC_SKILL_JDK_BIN`（bin 目录）/ `JAVA_HOME` / `PATH` / `MC_SKILL_JDK_ROOTS`；
 *     Gradle 根只认 `GRADLE_USER_HOME` → `MC_SKILL_EXT_ROOT` 派生的 dev 根 →
 *     `MC_SKILL_GRADLE_HOMES`（`;` 分隔）→ `~/.gradle`。
 *     **没设 env ⇒ 诚实缺件**，不猜、不偷偷降级、不硬编回退路径。
 *   - 默认**只打印**（避免误跑长任务）；`--check` 只体检、缺件即非 0；`--run` 才真的执行 gradle
 *     并回传退出码与 `BUILD SUCCESSFUL/FAILED` 那一行。
 *   - 本脚本**不写盘**（只读盘 + 跑 gradle）。
 *
 * 用法：
 *   node scripts/playtest-build-env.mjs <工程目录>              # = --print
 *   node scripts/playtest-build-env.mjs <工程目录> --check
 *   node scripts/playtest-build-env.mjs <工程目录> --run [--task=compileJava]
 *   node scripts/playtest-build-env.mjs <工程目录> --json
 *   node scripts/playtest-build-env.mjs --selftest
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PREFIX = "[build-env]";

// ── 参数 ──────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const opts = {
    project: "",
    mode: "print", // print | check | run
    task: "compileJava",
    jdk: null,
    json: false,
    selftest: false,
    timeoutSec: 1800,
  };
  for (const a of argv) {
    if (a === "--print") opts.mode = "print";
    else if (a === "--check") opts.mode = "check";
    else if (a === "--run") opts.mode = "run";
    else if (a === "--json") opts.json = true;
    else if (a === "--selftest") opts.selftest = true;
    else if (a.startsWith("--task=")) opts.task = a.slice("--task=".length);
    else if (a.startsWith("--jdk=")) opts.jdk = Number(a.slice("--jdk=".length));
    else if (a.startsWith("--timeout=")) opts.timeoutSec = Number(a.slice("--timeout=".length));
    else if (a.startsWith("-")) throw new Error("未知参数：" + a);
    else if (!opts.project) opts.project = a;
    else throw new Error("多余的位置参数：" + a);
  }
  return opts;
}

function absPath(p) {
  let s = path.resolve(p).replace(/[\\/]+$/, "");
  if (process.platform === "win32") s = s.replace(/\//g, "\\");
  return s;
}

function readText(abs) {
  try {
    return fs.readFileSync(abs, "utf8");
  } catch {
    return "";
  }
}

// ── 档位判定（平台 / MC 版本 / 插件版本 / wrapper 版本） ────────────────────

/** 读 `key=value` 形态的 properties（只看首个 =，忽略 # 注释）。 */
function readProps(abs) {
  const out = {};
  for (const line of readText(abs).split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#") || t.startsWith("!")) continue;
    const i = t.indexOf("=");
    if (i <= 0) continue;
    out[t.slice(0, i).trim()] = t.slice(i + 1).trim();
  }
  return out;
}

/** 解析 MC 版本号：`1.21.5` → {1,21,5}；`26.1` → {26,1,0}；读不出来返回 null。 */
export function parseMcVersion(v) {
  const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(String(v || ""));
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2] ?? 0), patch: Number(m[3] ?? 0) };
}

/**
 * 判定该档：platform / mcVersion / 平台版本（neo_version / forge_version）/ 插件版本 / wrapper 版本。
 * 只读工程目录里的 gradle.properties + build.gradle + settings.gradle + wrapper properties。
 */
export function detectProfile(projectRoot, env = process.env) {
  const props = readProps(path.join(projectRoot, "gradle.properties"));
  const buildGradle = readText(path.join(projectRoot, "build.gradle"));
  const settingsGradle = readText(path.join(projectRoot, "settings.gradle"));
  const wrapperProps = readText(path.join(projectRoot, "gradle", "wrapper", "gradle-wrapper.properties"));
  const all = buildGradle + "\n" + settingsGradle;

  let platform = "";
  if (/net\.neoforged\.moddev/.test(all)) platform = "neoforge";
  else if (/quilt-loom|org\.quiltmc/.test(all)) platform = "quilt";
  else if (/fabric-loom|net\.fabricmc/.test(all)) platform = "fabric";
  else if (/ForgeGradle|net\.minecraftforge/.test(all)) platform = "forge";

  let mcVersion = props.minecraft_version || props.mc_version || "";
  let platformVersion = props.neo_version || props.forge_version || props.forgeVersion || "";

  // forge 老工程把版本写在 build.gradle 的 `minecraft { version = "1.12.2-14.23.5.2847" }`
  const mcBlock = /minecraft\s*\{[^}]*?version\s*=\s*['"]([^'"]+)['"]/.exec(buildGradle);
  if (mcBlock && mcBlock[1]) {
    const raw = mcBlock[1];
    const cut = raw.indexOf("-");
    if (cut > 0) {
      if (!mcVersion) mcVersion = raw.slice(0, cut);
      if (!platformVersion) platformVersion = raw.slice(cut + 1);
    } else if (!mcVersion) {
      mcVersion = raw;
    }
  }
  // 目录名兜底：<platform>-<ver> / <ver>-<platform> / 26.1-neoforge
  const base = path.basename(absPath(projectRoot));
  const dirHit = /(neoforge|forge|quilt|fabric)[-_]([\d][\w.]*)|([\d][\w.]*)[-_](neoforge|forge|quilt|fabric)/.exec(base);
  if (dirHit) {
    if (!platform) platform = dirHit[1] || dirHit[4];
    if (!mcVersion) mcVersion = dirHit[2] || dirHit[3];
  }

  const pluginMatch = /net\.neoforged\.moddev['"]\s+version\s+['"]([\d.]+)['"]/.exec(buildGradle);
  const pluginVersion = pluginMatch ? pluginMatch[1] : "";

  const wrapperMatch = /gradle-([\d.]+)-(?:bin|all)\.zip/.exec(wrapperProps);
  const wrapperVersion = wrapperMatch ? wrapperMatch[1] : "";

  return {
    projectRoot: absPath(projectRoot),
    platform,
    mcVersion,
    platformVersion,
    pluginVersion,
    wrapperVersion,
    wrapperMajor: wrapperVersion ? Number(wrapperVersion.split(".")[0]) : 0,
    props,
  };
}

/**
 * 该档要的 JDK 主版本（按档位运行期需要）。
 * 口径：legacy 1.12.2 → 8；1.13.2–1.16.5 → 8 或 17；1.17.1+ / fabric 1.18+ → 17；
 * neoforge 1.21.x / 26.x → 21。
 * ⚠ 本档的 Gradle wrapper 若 < 5（不支持 JDK 17）⇒ 收窄到 JDK 8。
 */
export function jdkRequirement(profile, override) {
  if (override) {
    return { accept: [override], prefer: override, why: "命令行显式指定 --jdk=" + override };
  }
  const v = parseMcVersion(profile.mcVersion);
  const wm = profile.wrapperMajor || 0;
  let accept = [];
  let prefer = null;
  let why = "";
  if (profile.platform === "neoforge" && v && (v.major >= 26 || (v.major === 1 && v.minor >= 21))) {
    accept = [21];
    prefer = 21;
    why = "neoforge 1.21.x / 26.x：运行期要 JDK 21（MC 1.20.5+ 官方要求 Java 21）";
  } else if (v && v.major === 1 && v.minor === 12 && v.patch <= 2) {
    accept = [8];
    prefer = 8;
    why = "legacy 1.12.2（ForgeGradle 2.3 一代）：只能跑 JDK 8";
  } else if (v && v.major === 1 && v.minor >= 13 && v.minor <= 16) {
    accept = [8, 17];
    prefer = 8;
    why = "1.13.2–1.16.5：JDK 8 或 17（优先 8：那一代 ForgeGradle / Gradle 4.x–6.x 的安全档）";
  } else if (v && v.major === 1 && v.minor >= 17 && v.minor <= 20) {
    accept = [17];
    prefer = 17;
    why = "1.17.1–1.20.x：JDK 17";
  } else if (v && v.major === 1 && v.minor >= 21) {
    accept = [21];
    prefer = 21;
    why = "MC 1.21+ 官方要求 Java 21";
  } else if (v && v.major >= 26) {
    accept = [21];
    prefer = 21;
    why = "26.x 档：按 neoforge 口径取 JDK 21";
  } else {
    accept = [17];
    prefer = 17;
    why = "版本读不出来 ⇒ 按基线取 17（诚实缺档：可用 --jdk=<major> 显式指定）";
  }
  if (wm && wm < 5 && !accept.includes(8)) {
    accept = [8];
    prefer = 8;
    why += "；且本档 wrapper 是 Gradle " + profile.wrapperVersion + "（不支持 JDK 17）⇒ 收窄到 JDK 8";
  }
  return { accept, prefer, why };
}

// ── JDK 候选（只认 env） ───────────────────────────────────────────────────

function javaExeName() {
  return process.platform === "win32" ? "java.exe" : "java";
}
function javacExeName() {
  return process.platform === "win32" ? "javac.exe" : "javac";
}

/** `java -version` 的主版本（JDK 8 印 `1.8.0_451` ⇒ 8；JDK 21 印 `21.0.13.1` ⇒ 21）。 */
export function javaMajor(javaExe, { timeout = 8000 } = {}) {
  const r = spawnSync(javaExe, ["-version"], { encoding: "utf8", timeout, windowsHide: true });
  if (r.error || r.status !== 0) return 0;
  const text = String(r.stdout || "") + String(r.stderr || "");
  const m = /version\s+"(\d+)(?:\.(\d+))?/.exec(text);
  if (!m) return 0;
  return m[1] === "1" ? Number(m[2] ?? 0) : Number(m[1]);
}

/** 在安装根下浅层找 `<root>\\bin\\java.exe`（最多 3 层）。 */
function probeJdkRoot(root, add, depth) {
  if (depth > 3) return;
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const d = path.join(root, e.name);
    const exe = path.join(d, "bin", javaExeName());
    if (fs.existsSync(exe)) {
      add(exe, "MC_SKILL_JDK_ROOTS");
      continue;
    }
    probeJdkRoot(d, add, depth + 1);
  }
}

/**
 * 这个目录能不能当 `JAVA_HOME` 用。
 * 判据 = 像个 JDK 根（有自己的 bin/ 且带 lib/ 或 release 或 jre/）**且** bin 下有 javac。
 * ⚠ 本机 PATH 上的 `java8path` 只是个**转发器**（只有 java.exe/javaw.exe，没有 lib/、没有 javac），
 * 拿它的上级目录当 JAVA_HOME 会得到一个根本不存在的 JDK ⇒ 必须判出来、照实说缺件。
 */
export function looksLikeJdkHome(dir) {
  try {
    if (!fs.existsSync(path.join(dir, "bin", javaExeName()))) return false;
    const hasLayout =
      fs.existsSync(path.join(dir, "lib")) ||
      fs.existsSync(path.join(dir, "release")) ||
      fs.existsSync(path.join(dir, "jre"));
    return hasLayout;
  } catch {
    return false;
  }
}

/**
 * 收集本机 JDK 候选。来源**只有 env**：MC_SKILL_JDK_BIN / JAVA_HOME / PATH / MC_SKILL_JDK_ROOTS。
 * 返回 [{javaExe, home, source, hasJavac, major}]。
 */
export function collectJdkCandidates(env = process.env) {
  const out = [];
  const seen = new Set();
  const add = (javaExe, source) => {
    if (!javaExe || !fs.existsSync(javaExe)) return;
    const key = process.platform === "win32" ? javaExe.toLowerCase() : javaExe;
    if (seen.has(key)) return;
    seen.add(key);
    const bin = path.dirname(javaExe);
    const hasJavac = fs.existsSync(path.join(bin, javacExeName()));
    out.push({
      javaExe,
      home: path.dirname(bin),
      bin,
      source,
      hasJavac,
      isJdkHome: looksLikeJdkHome(path.dirname(bin)),
      usableAsHome: hasJavac && looksLikeJdkHome(path.dirname(bin)),
      major: javaMajor(javaExe),
    });
  };
  const jdkBin = String(env.MC_SKILL_JDK_BIN || "").trim();
  if (jdkBin) add(path.join(jdkBin, javaExeName()), "MC_SKILL_JDK_BIN");
  const jh = String(env.JAVA_HOME || "").trim();
  if (jh) add(path.join(jh, "bin", javaExeName()), "JAVA_HOME");
  for (const dir of String(env.PATH || "").split(path.delimiter)) {
    if (!dir) continue;
    add(path.join(dir, javaExeName()), "PATH");
  }
  for (const root of String(env.MC_SKILL_JDK_ROOTS || "").split(path.delimiter)) {
    if (!root) continue;
    probeJdkRoot(root, add, 0);
  }
  return out;
}

/** 按要求挑一个 JDK 候选（优先档位要求的 major，再退到接受集里最小的；只要完整 JDK）。 */
export function pickJdk(candidates, requirement) {
  const usable = candidates.filter((c) => c.major > 0);
  const order = [requirement.prefer, ...requirement.accept].filter((m, i, a) => m && a.indexOf(m) === i);
  // 第一轮：major 对得上 **且** 是可用的 JAVA_HOME（完整 JDK，有 javac）
  for (const want of order) {
    const hit = usable.find((c) => c.major === want && c.usableAsHome);
    if (hit) return { picked: hit, exact: true, usable: true };
  }
  // 第二轮：major 对得上，但不是完整 JDK（照实报缺件，不假装能用）
  for (const want of order) {
    const hit = usable.find((c) => c.major === want);
    if (hit) return { picked: hit, exact: true, usable: false };
  }
  // 第三轮：接受集里 major 最小的那个
  const fallback = usable
    .filter((c) => requirement.accept.includes(c.major))
    .sort((a, b) => a.major - b.major)[0];
  if (fallback) return { picked: fallback, exact: false, usable: fallback.usableAsHome };
  return { picked: null, exact: false, usable: false };
}

// ── Gradle 根候选（只认 env） ──────────────────────────────────────────────

/**
 * Gradle 根候选（按优先级）：
 * `GRADLE_USER_HOME` → `MC_SKILL_EXT_ROOT` 派生的 dev 根（根本身 + `<root>/dev`）→
 * `MC_SKILL_GRADLE_HOMES`（`;` 分隔）→ `~/.gradle`。
 */
export function gradleHomeCandidates(env = process.env) {
  const out = [];
  const push = (p, origin) => {
    if (!p) return;
    const abs = absPath(p);
    if (out.some((x) => x.path === abs)) return;
    out.push({ path: abs, origin });
  };
  const guh = String(env.GRADLE_USER_HOME || "").trim();
  if (guh) push(guh, "GRADLE_USER_HOME");
  for (const ext of String(env.MC_SKILL_EXT_ROOT || "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)) {
    push(ext, "MC_SKILL_EXT_ROOT");
    push(path.join(ext, "dev"), "MC_SKILL_EXT_ROOT 派生的 dev 根");
  }
  for (const g of String(env.MC_SKILL_GRADLE_HOMES || "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)) {
    push(g, "MC_SKILL_GRADLE_HOMES");
  }
  push(path.join(os.homedir(), ".gradle"), "~/.gradle");
  return out;
}

// ── 构件核对（该档编译需要的件在不在候选 Gradle 根里） ────────────────────

/** Gradle 模块缓存里的某个件（`<home>/caches/modules-2/files-2.1/<group>/<artifact>/<ver>/<sha>/<file>.jar`）。 */
function moduleJar(home, group, artifact, version, classifier) {
  const dir = path.join(home, "caches", "modules-2", "files-2.1", group, artifact, version);
  let shas;
  try {
    shas = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out = [];
  const name = artifact + "-" + version + (classifier ? "-" + classifier : "") + ".jar";
  for (const sha of shas) {
    const full = path.join(dir, sha, name);
    if (fs.existsSync(full)) out.push(full);
  }
  return out;
}

/** loom 的 merged jar（两代命名都认：新一代 `caches/<loom>/minecraftMaven/net/minecraft/minecraft-merged/<ver>-…-v2/` 下的件；旧一代 `caches/<loom>/<ver>/minecraft-merged.jar`）。 */
function loomMerged(home, loomDir, version) {
  const out = [];
  const newRoot = path.join(home, "caches", loomDir, "minecraftMaven", "net", "minecraft", "minecraft-merged");
  try {
    for (const d of fs.readdirSync(newRoot)) {
      if (!d.startsWith(version + "-")) continue;
      const ddir = path.join(newRoot, d);
      for (const sha of fs.readdirSync(ddir)) {
        const full = path.join(ddir, sha, d + ".jar");
        if (fs.existsSync(full)) out.push(full);
      }
    }
  } catch {
    /* 没有新一代目录就试旧一代 */
  }
  const old = path.join(home, "caches", loomDir, version, "minecraft-merged.jar");
  if (fs.existsSync(old)) out.push(old);
  return out;
}

/**
 * 该档需要的构件清单。
 * 每条 = {id, desc, required, hits: [{root, file}]}。
 */
export function requiredArtifacts(profile, homes) {
  const list = [];
  const scan = (fn) => {
    const hits = [];
    for (const h of homes) {
      for (const file of fn(h.path)) hits.push({ root: h.path, file });
    }
    return hits;
  };
  const p = profile;
  if (p.platform === "neoforge" && p.platformVersion) {
    list.push({
      id: "neoforge-userdev",
      desc: "net.neoforged:neoforge:" + p.platformVersion + ":userdev（MDG 要的 userdev 件）",
      required: true,
      hits: scan((home) => moduleJar(home, "net.neoforged", "neoforge", p.platformVersion, "userdev")),
    });
    if (p.pluginVersion) {
      list.push({
        id: "moddev-gradle",
        desc: "net.neoforged:moddev-gradle:" + p.pluginVersion + "（插件实现件）",
        required: false,
        hits: scan((home) => moduleJar(home, "net.neoforged", "moddev-gradle", p.pluginVersion, null)),
      });
      list.push({
        id: "moddev-marker",
        desc: "net.neoforged.moddev:net.neoforged.moddev.gradle.plugin:" + p.pluginVersion + "（插件标记件；缺了会报「Plugin … was not found」，但它常是联网现拉的，不一定在缓存里）",
        required: false,
        hits: scan((home) =>
          moduleJar(home, "net.neoforged.moddev", "net.neoforged.moddev.gradle.plugin", p.pluginVersion, null),
        ),
      });
    }
  } else if (p.platform === "forge" && p.platformVersion) {
    const coord = p.mcVersion ? p.mcVersion + "-" + p.platformVersion : p.platformVersion;
    list.push({
      id: "forge-userdev",
      desc: "net.minecraftforge:forge:" + coord + ":userdev（ForgeGradle 要的 userdev 件）",
      required: true,
      hits: scan((home) => moduleJar(home, "net.minecraftforge", "forge", coord, "userdev")),
    });
  } else if (p.platform === "fabric" && p.mcVersion) {
    list.push({
      id: "loom-merged",
      desc: "loom 的 minecraft-merged（MC " + p.mcVersion + "，yarn named）",
      required: true,
      hits: scan((home) => loomMerged(home, "fabric-loom", p.mcVersion)),
    });
  } else if (p.platform === "quilt" && p.mcVersion) {
    list.push({
      id: "loom-merged",
      desc: "loom 的 minecraft-merged（MC " + p.mcVersion + "，quilt named）",
      required: true,
      hits: scan((home) => loomMerged(home, "quilt-loom", p.mcVersion)),
    });
  } else {
    list.push({
      id: "unknown-platform",
      desc: "平台未判定（platform=" + (p.platform || "?") + "）⇒ 无法列出该档需要的构件",
      required: false,
      hits: [],
    });
  }
  return list;
}

// ── 附加参数 ──────────────────────────────────────────────────────────────

/** 该档该加哪些 gradle 参数（依据档位 + 构件是否在缓存里）。 */
export function gradleArgs(profile, { artifactsOk }) {
  const args = [];
  const notes = [];
  if (profile.platform === "neoforge") {
    args.push("--no-configuration-cache");
    notes.push(
      "--no-configuration-cache：neoforge 系 ModDevGradle 的配置缓存序列化会炸（实测「Configuration cache state could not be cached … artifactManifestEntries」）",
    );
  }
  if (profile.platform === "forge" && profile.mcVersion === "1.20.1") {
    args.push("-Dnet.minecraftforge.gradle.check.certs=false");
    notes.push("-Dnet.minecraftforge.gradle.check.certs=false：forge 1.20.1 本轮实测需要（跳过证书校验那一段）");
  }
  if (artifactsOk) {
    args.push("--offline");
    notes.push("--offline：**必需构件**全在缓存里 ⇒ 建议加（避免联网抖动；提示件如插件标记件缺失通常不挡离线，若离线解析报 Plugin not found 再去掉）");
  } else {
    notes.push("--offline：**暂不建议加**（有必需构件没在缓存里 ⇒ 加了会挂）；若实际构件已齐（缓存布局不同）可去掉 --offline 先跑一次，按实测结果决定");
  }
  return { args, notes };
}

// ── 计划（打印 / 体检） ────────────────────────────────────────────────────

/**
 * [T4h / 坑位 193] 构件齐不齐 = **只按必需件**判定。
 *
 * <p>为什么不再把提示件（`required:false`，如 neoforge 的插件标记件 net.neoforged.moddev.gradle.plugin）算进去：
 * 本机 neoforge 1.21.5 实测该标记件不在缓存里，但插件实现已在缓存 ⇒ `--offline` 跑 runClient 与 compileJava **两次都成功**；
 * 旧口径按「含提示件全在才算齐」把 `--offline` 说成「不建议加」，和实测相反。
 */
export function artifactsReady(artifacts) {
  return artifacts.filter((a) => a.required).every((a) => a.hits.length > 0);
}

/** 算出这一档的编译计划（纯计算；不执行 gradle）。 */
export function buildPlan(projectRoot, { env = process.env, jdkOverride = null } = {}) {
  const profile = detectProfile(projectRoot, env);
  const requirement = jdkRequirement(profile, jdkOverride);
  const candidates = collectJdkCandidates(env);
  const { picked, exact, usable: pickedUsable } = pickJdk(candidates, requirement);
  const homes = gradleHomeCandidates(env);
  const artifacts = requiredArtifacts(profile, homes);

  // 选根：优先「必需构件全齐」的根；否则挑命中最多的那个（并列取靠前的），并照实说缺件。
  const required = artifacts.filter((a) => a.required);
  let chosen = null;
  let best = -1;
  for (const h of homes) {
    const score = required.filter((a) => a.hits.some((x) => x.root === h.path)).length;
    if (score > best) {
      best = score;
      chosen = h;
    }
  }
  const missing = required
    .filter((a) => a.hits.length === 0)
    .map((a) => ({
      id: a.id,
      desc: a.desc,
      searched: homes.map((h) => h.path),
    }));
  // [T4h / 坑位 193] --offline 只按**必需件**判定（提示件缺失不挡离线 —— neoforge 1.21.5 实测两次 --offline 都成功）；
  // 旧口径把提示件缺失也算「不齐」，把 --offline 说成「不建议加」，与实际相反。
  const notCached = required.filter((a) => a.hits.length === 0).map((a) => a.id);
  const artifactsOk = artifactsReady(artifacts);
  const { args, notes } = gradleArgs(profile, { artifactsOk });

  const problems = [];
  if (!picked) {
    problems.push("没有可用 JDK（要求 " + requirement.accept.join("/") + " major；候选：MC_SKILL_JDK_BIN / JAVA_HOME / PATH / MC_SKILL_JDK_ROOTS 全都没命中）");
  } else if (!pickedUsable) {
    problems.push(
      "选中的 JDK " +
        picked.major +
        "（" +
        picked.javaExe +
        "）**不能当 JAVA_HOME**（" +
        (picked.hasJavac ? "不是 JDK 根（没有 lib/release）" : "只有 JRE，没有 javac") +
        "）⇒ 只能跑 Gradle，不能 compileJava ⇒ 需要一个**完整 JDK**（用 MC_SKILL_JDK_ROOTS / MC_SKILL_JDK_BIN 指过去）",
    );
  }
  for (const m of missing) {
    problems.push("缺件：" + m.desc + " ⇒ 候选根 " + m.searched.join(" | ") + " 里都没有");
  }

  return {
    profile,
    requirement,
    candidates,
    picked,
    pickedExact: exact,
    pickedUsable: pickedUsable,
    homes,
    artifacts,
    missing,
    artifactsOk,
    chosen,
    args,
    notes,
    problems,
    ok: problems.length === 0,
  };
}

/** 打印计划（人话、逐条可 grep）。 */
export function printPlan(plan, { json = false, task = "compileJava" } = {}) {
  if (json) {
    process.stdout.write(JSON.stringify(plan, null, 2) + "\n");
    return;
  }
  const L = (s) => console.log(PREFIX + " " + s);
  const p = plan.profile;
  L("工程目录: " + p.projectRoot);
  L(
    "判定档: platform=" +
      (p.platform || "(未判定)") +
      " mc=" +
      (p.mcVersion || "(未读到)") +
      " 平台版本=" +
      (p.platformVersion || "(未读到)") +
      (p.pluginVersion ? " 插件=net.neoforged.moddev:" + p.pluginVersion : "") +
      (p.wrapperVersion ? " wrapper=Gradle " + p.wrapperVersion : " wrapper=(未读到)"),
  );
  L("JDK 要求: " + plan.requirement.accept.join("/") + "（优先 " + plan.requirement.prefer + "）⇒ " + plan.requirement.why);
  L("JDK 候选（只认 env，逐个列出来源）:");
  if (!plan.candidates.length) {
    L("  (无) MC_SKILL_JDK_BIN / JAVA_HOME / PATH / MC_SKILL_JDK_ROOTS 都没命中任何 java");
  }
  for (const c of plan.candidates) {
    L(
      "  " +
        c.major +
        "@" +
        c.javaExe +
        "（来源=" +
        c.source +
        (c.hasJavac ? "，完整 JDK（有 javac）" : "，**只有 JRE（无 javac）⇒ 不能 compileJava**") +
        "）",
    );
  }
  if (plan.picked) {
    L(
      "选中 JDK " +
        plan.picked.major +
        ": JAVA_HOME=" +
        (plan.pickedUsable ? plan.picked.home : "(**不能当 JAVA_HOME**)") +
        "（来源=" +
        plan.picked.source +
        (plan.pickedExact ? "，与要求精确对上" : "，**与要求不完全一致**（没找到精确 major，退到可用的最近档）") +
        (plan.pickedUsable ? "" : "，" + plan.picked.javaExe) +
        "）",
    );
  } else {
    L("选中 JDK: (无) ⇒ 缺件");
  }
  L("Gradle 根候选（按优先级）:");
  for (const h of plan.homes) L("  " + h.path + "（来源: " + h.origin + "）");
  L("构件核对（该档编译需要的件在不在候选根里）:");
  for (const a of plan.artifacts) {
    if (a.hits.length) {
      L("  [有] " + a.desc);
      for (const h of a.hits) L("        " + h.file + "（在根 " + h.root + "）");
    } else {
      L("  [" + (a.required ? "缺" : "无") + "] " + a.desc + " ⇒ 候选根里都没有");
    }
  }
  L("附加参数: " + (plan.args.length ? plan.args.join(" ") : "(无)"));
  for (const n of plan.notes) L("  · " + n);
  const envLines = [];
  if (plan.pickedUsable) {
    envLines.push("$env:JAVA_HOME='" + plan.picked.home + "'");
    envLines.push('$env:PATH="$env:JAVA_HOME\\bin;$env:PATH"');
  }
  if (plan.chosen) envLines.push("$env:GRADLE_USER_HOME='" + plan.chosen.path + "'");
  envLines.push("Set-Location '" + p.projectRoot + "'");
  envLines.push(".\\gradlew.bat " + task + (plan.args.length ? " " + plan.args.join(" ") : ""));
  L("可直接复制执行（PowerShell）:");
  for (const e of envLines) L("  " + e);
  const posix = [];
  if (plan.pickedUsable) {
    posix.push("export JAVA_HOME='" + plan.picked.home + "'");
    posix.push('export PATH="$JAVA_HOME/bin:$PATH"');
  }
  if (plan.chosen) posix.push("export GRADLE_USER_HOME='" + plan.chosen.path + "'");
  posix.push("cd '" + p.projectRoot + "'");
  posix.push("./gradlew " + task + (plan.args.length ? " " + plan.args.join(" ") : ""));
  L("可直接复制执行（POSIX sh）:");
  for (const e of posix) L("  " + e);
  if (plan.problems.length) {
    L("结论: 缺件 ⇒ 先补齐再编译（照实说缺哪个根、哪个件，不猜、不降级）:");
    for (const pr of plan.problems) L("  - " + pr);
  } else {
    L("结论: 齐了 ⇒ 上面那串命令可直接复制执行");
  }
}

// ── --run（真的执行 gradle） ───────────────────────────────────────────────

function runGradle(plan, task, timeoutSec) {
  const p = plan.profile;
  const isWin = process.platform === "win32";
  const env = { ...process.env };
  if (plan.pickedUsable) {
    env.JAVA_HOME = plan.picked.home;
    env.PATH = plan.picked.bin + path.delimiter + String(env.PATH || "");
  }
  if (plan.chosen) env.GRADLE_USER_HOME = plan.chosen.path;
  const args = [task, ...plan.args];
  const wrapper = path.join(p.projectRoot, isWin ? "gradlew.bat" : "gradlew");
  if (!fs.existsSync(wrapper)) {
    console.error(PREFIX + " 工程里没有 gradlew wrapper：" + wrapper);
    return { rc: 2, output: "", buildLine: "" };
  }
  let r;
  if (isWin) {
    const cmdline = [wrapper, ...args].map((a) => (/\s/.test(a) ? '"' + a + '"' : a)).join(" ");
    r = spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/c", cmdline], {
      cwd: p.projectRoot,
      env,
      encoding: "utf8",
      timeout: timeoutSec * 1000,
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
    });
  } else {
    r = spawnSync(wrapper, args, {
      cwd: p.projectRoot,
      env,
      encoding: "utf8",
      timeout: timeoutSec * 1000,
      maxBuffer: 64 * 1024 * 1024,
    });
  }
  const output = String(r.stdout || "") + String(r.stderr || "");
  // 取**整行**（形如「BUILD SUCCESSFUL in 13s」）⇒ 汇报时能看出耗时，别只丢一个词。
  const line = output.split(/\r?\n/).find((l) => /BUILD (SUCCESSFUL|FAILED)/.test(l));
  return {
    rc: r.status === null ? 124 : r.status,
    output,
    buildLine: line ? line.trim() : "(没看到 BUILD SUCCESSFUL/FAILED 那一行)",
  };
}

// ── 自测（读仓库内只读夹具；脚本自身不写盘） ──────────────────────────────

function selftest() {
  const cases = [];
  const fxNeoforge = path.join(HERE, "fixtures", "playtest-build-env-neoforge");
  const fxLegacy = path.join(HERE, "fixtures", "playtest-build-env-legacy");

  const p1 = detectProfile(fxNeoforge);
  cases.push(["夹具 neoforge：平台判成 neoforge", p1.platform === "neoforge"]);
  cases.push(["夹具 neoforge：mc=1.21.5", p1.mcVersion === "1.21.5"]);
  cases.push(["夹具 neoforge：neo=21.5.98", p1.platformVersion === "21.5.98"]);
  cases.push(["夹具 neoforge：插件版本 2.0.144", p1.pluginVersion === "2.0.144"]);
  cases.push(["夹具 neoforge：wrapper 9.2.1", p1.wrapperVersion === "9.2.1"]);
  const r1 = jdkRequirement(p1);
  cases.push(["夹具 neoforge：JDK 要求 21", r1.accept.join() === "21" && r1.prefer === 21]);

  const p2 = detectProfile(fxLegacy);
  cases.push(["夹具 legacy：平台判成 forge", p2.platform === "forge"]);
  cases.push(["夹具 legacy：mc=1.12.2", p2.mcVersion === "1.12.2"]);
  cases.push(["夹具 legacy：forge=14.23.5.2847", p2.platformVersion === "14.23.5.2847"]);
  const r2 = jdkRequirement(p2);
  cases.push(["夹具 legacy：JDK 要求 8（wrapper 4.9 收窄）", r2.accept.join() === "8" && r2.prefer === 8]);

  cases.push(["版本解析 1.21.5", JSON.stringify(parseMcVersion("1.21.5")) === '{"major":1,"minor":21,"patch":5}']);
  cases.push(["版本解析 26.1", JSON.stringify(parseMcVersion("26.1")) === '{"major":26,"minor":1,"patch":0}']);
  cases.push(["版本解析 空 ⇒ null", parseMcVersion("") === null]);

  const homes = gradleHomeCandidates({
    GRADLE_USER_HOME: "/guh",
    MC_SKILL_EXT_ROOT: "/ext",
    MC_SKILL_GRADLE_HOMES: "/gh1;/gh2",
  });
  cases.push([
    "Gradle 根顺序：GRADLE_USER_HOME → EXT_ROOT → EXT_ROOT/dev → GRADLE_HOMES → ~/.gradle",
    homes[0].path === absPath("/guh") &&
      homes[1].path === absPath("/ext") &&
      homes[2].path === absPath("/ext/dev") &&
      homes[3].path === absPath("/gh1") &&
      homes[4].path === absPath("/gh2"),
  ]);

  const noEnv = collectJdkCandidates({ PATH: "", JAVA_HOME: "", MC_SKILL_JDK_BIN: "", MC_SKILL_JDK_ROOTS: "" });
  cases.push(["没 env ⇒ 没有 JDK 候选（诚实缺件，不硬编回退）", noEnv.length === 0]);

  const args = gradleArgs({ platform: "neoforge", mcVersion: "1.21.5" }, { artifactsOk: false });
  cases.push(["neoforge：带 --no-configuration-cache", args.args.includes("--no-configuration-cache")]);
  cases.push(["构件不齐 ⇒ 不加 --offline", !args.args.includes("--offline")]);
  cases.push([
    "构件判定：仅必需件齐全（提示件缺失）⇒ 仍算齐",
    artifactsReady([
      { id: "req", required: true, hits: [{ root: "x" }] },
      { id: "opt", required: false, hits: [] },
    ]),
  ]);
  cases.push([
    "构件判定：必需件缺失 ⇒ 不算齐",
    !artifactsReady([
      { id: "req", required: true, hits: [] },
      { id: "opt", required: false, hits: [{ root: "x" }] },
    ]),
  ]);
  cases.push([
    "构件齐（仅必需件判定）⇒ neoforge 建议加 --offline",
    gradleArgs({ platform: "neoforge", mcVersion: "1.21.5" }, { artifactsOk: artifactsReady([{ id: "req", required: true, hits: [{ root: "x" }] }, { id: "opt", required: false, hits: [] }]) }).args.includes("--offline"),
  ]);
  const args2 = gradleArgs({ platform: "forge", mcVersion: "1.20.1" }, { artifactsOk: true });
  cases.push([
    "forge 1.20.1：--offline + -Dnet.minecraftforge.gradle.check.certs=false",
    args2.args.includes("--offline") && args2.args.includes("-Dnet.minecraftforge.gradle.check.certs=false"),
  ]);

  let fails = 0;
  for (const [name, ok] of cases) {
    if (!ok) fails++;
    console.log((ok ? "PASS  " : "FAIL  ") + name);
  }
  console.log(fails ? "selftest FAILED（" + fails + "/" + cases.length + "）" : "selftest OK（" + cases.length + "/" + cases.length + "）");
  process.exit(fails ? 1 : 0);
}

// ── 入口 ──────────────────────────────────────────────────────────────────

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.selftest) {
    selftest();
    return;
  }
  if (!opts.project) {
    console.error(
      "用法：node scripts/playtest-build-env.mjs <工程目录> [--print|--check|--run] [--task=<name>] [--jdk=<major>] [--json]",
    );
    process.exit(2);
  }
  if (!fs.existsSync(opts.project)) {
    console.error(PREFIX + " 工程目录不存在：" + opts.project);
    process.exit(2);
  }
  const plan = buildPlan(opts.project, { jdkOverride: opts.jdk });
  printPlan(plan, { json: opts.json, task: opts.task });

  if (opts.mode === "check") {
    if (plan.ok) {
      console.log(PREFIX + " check: ok（构件齐 / JDK 可用）");
      process.exit(0);
    }
    console.error(PREFIX + " check: 缺件 ⇒ rc=1（" + plan.problems.length + " 项）");
    process.exit(1);
  }
  if (opts.mode === "run") {
    if (!plan.pickedUsable) {
      // 没有完整 JDK 就别跑：Gradle 会拿环境里的 java（本机默认是 JDK 8）⇒ 正是那个误导性报错的源头。
      console.error(PREFIX + " --run：没有可用 JAVA_HOME ⇒ 不执行（缺件见上）");
      process.exit(2);
    }
    console.log(PREFIX + " --run：开始执行 gradle（" + opts.task + " " + plan.args.join(" ") + "）…");
    const r = runGradle(plan, opts.task, opts.timeoutSec);
    console.log(PREFIX + " gradle 退出码: " + r.rc);
    console.log(PREFIX + " " + r.buildLine);
    if (r.rc !== 0) {
      const tail = r.output.split(/\r?\n/).filter((l) => l.trim()).slice(-15);
      for (const l of tail) console.log(PREFIX + " | " + l);
    }
    process.exit(r.rc);
  }
  if (!plan.ok) {
    console.log(PREFIX + " 提示：缺件 ⇒ 上面那串命令现在跑也会挂（--check 会以 rc=1 报同样的缺件）");
  }
}

main();
