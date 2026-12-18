#!/usr/bin/env node
/**
 * 真构件编译腿 —— 游玩自测 driver 的「验证强度第 ② 等」（真构件编译验证）。
 *
 * 口径（别再外推）：
 *   - **真构件 = Minecraft 侧**：从本机 Gradle 缓存取 **yarn-named** merged jar（loom 产物），
 *     用真 `javac -encoding UTF-8` 把 `generate_playtest_driver` 的产物编一遍。
 *   - **构件从哪找**（2026-12-15 修；2026-12-16 T4g 再改 env 化）：Gradle 根 =
 *     `GRADLE_USER_HOME` → `~/.gradle` → **env `MC_SKILL_EXT_ROOT` 给的外部根**（`;` 分隔多个；
 *     **没设 env 就不扫外部根** ⇒ 诚实缺件/SKIP，代码里不留任何本机绝对路径）；
 *     loom 缓存根按平台取（fabric → `fabric-loom`，quilt → `quilt-loom`）；
 *     named jar 认**新一代 loom 命名**（`minecraft-merged-<ver>-net.fabricmc.yarn…-v2.jar`，
 *     ⚠ 排除 `…-intermediary-…` 件）；库件按该 MC 版的官方 manifest（`minecraft-info.json`）逐条精确取。
 *     旧实现只认 `~/.gradle/caches/fabric-loom` + 1.14.4/1.16.5 一代命名 ⇒ 1.18.2/1.19.4 恒 SKIP(缺件)。
 *   - **Fabric API 侧 = 替身（stub），不是真件**：loom 缓存里只有 **intermediary 命名** 的 FAPI 模块件
 *     （javap 实测 `ClientTickEvents$EndTick.onEndTick(net.minecraft.class_310)`），拿它对 yarn 名编译必挂。
 *     替身的**形状出处** = 真模块件 javap：
 *       `ClientTickEvents.END_CLIENT_TICK : Event<EndTick>`、`EndTick { void onEndTick(MinecraftClient) }`
 *       `ClientReceiveMessageEvents.GAME : Event<Game>`
 *     ⚠ **「替身只证签名形状，不证类存在」** —— 判某类在该版存不存在必须拿真构件（本仓库口径）。
 *   - **编译验证 ≠ 真机验证**：本脚本只证「生成物能被真 javac 编过」，不证跑得起来。
 *
 * 退出码：0 = 参与档全部编译通过（**或**本机缺件而降级）；1 = 有档编译失败；2 = 缺件且带 `--require`。
 * 缺件一律打 `SKIP(缺件)`，并在末行把「未验证」吼出来 —— 缺件的 **0 不是通过**。
 * 为什么默认降级：本门的依赖是**本机**资产（JDK + `~/.gradle` 缓存），CI 上必然缺；
 * 不降级就没法挂进链（S4 门链普查要求每道门可达），而这正是本门要进的链。
 * `--require` 的消费者（2026-10-30 R2 审计 G-06 后补）：`.github/workflows/release-mcp-server.yml`
 * 的「Playtest compile legs」步骤在**探测到 loom 缓存**时用它强口径；探测不到就只跑默认档并打
 * `::warning::`（把「本轮未验证」写进发布日志，而不是当成通过）。
 *
 * ⚠ **本脚本不进 `npm test`**：它依赖本机 JDK 与 `~/.gradle` 缓存，在无此环境的机器/CI 上必然 exit 2。
 *   按需手动跑（或作为夜间批的一腿）。JDK 定位已与 server 侧共用 `scripts/_lib/find-javac.mjs`
 *   （JAVA_HOME → PATH → 已知安装根），不再只认死写的 Windows `G:\…` 三条路径。
 *
 * 用法：
 *   node scripts/assert-playtest-driver-compiles.mjs                 # 默认档表
 *   node scripts/assert-playtest-driver-compiles.mjs quilt/1.18.2    # 只跑指定档
 */

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findJavacs, javacMajor, pickJavac } from "./_lib/find-javac.mjs";
import { GUI_TRANSFER_TARGETS } from "../dist/generators/playtest-gui-transfer.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MCP = path.resolve(HERE, "..");
const REPO = path.resolve(MCP, "..");
// 2026-12-15：真构件在**哪个 Gradle 根**下，此前只认 `~/.gradle/caches` 一处 ——
// 而本机真正的 loom 缓存在**外部根**的 `caches\{fabric-loom,quilt-loom}` 下，`~/.gradle/caches` **没有** loom 缓存
// ⇒ 本门 4 档恒 SKIP(缺件)（实测 2026-12-15：`jar=ABSENT javac=ok`）。
//
// 2026-12-16（T4g / 缺陷 #9）：外部根此前是**写死的本机绝对路径**（`F:/MOD_TEST`）——
// 换机器 / CI 上该根不存在 ⇒ 要么整门断，要么退回「缺件降级」而无人察觉（SKIP 的打印长得像「没毛病」）。
// 现按 Gradle 官方环境变量 `GRADLE_USER_HOME` → 缺省 `~/.gradle` → **env `MC_SKILL_EXT_ROOT` 给的外部根**
// 三处找（与 `audit-content-claims.mjs` 的 `MC_SKILL_EXT_ROOT` 同口径）。**没设 env 就不扫外部根**
// ⇒ 诚实缺件 / SKIP，不再硬编回退到任何本机绝对路径。
const EXT_ROOTS = String(process.env.MC_SKILL_EXT_ROOT || "")
  .split(";")
  .map((s) => s.trim())
  .filter(Boolean);
const GRADLE_HOMES = [
  ...new Set([
    process.env.GRADLE_USER_HOME,
    path.join(os.homedir(), ".gradle"),
    ...EXT_ROOTS,
  ].filter(Boolean)),
];

/**
 * 平台 → loom 缓存根目录名（本机实测：quilt 两档在 `quilt-loom` 下，fabric 两档在 `fabric-loom` 下；
 * 两者里的 named 件**同源**（都是 `net.fabricmc.yarn.*` 命名，实测 2026-12-15）⇒ 数组第二项只是兜底）。
 */
const LOOM_DIRS = { fabric: ["fabric-loom", "quilt-loom"], quilt: ["quilt-loom", "fabric-loom"] };

// 2026-10-30（R2 审计 WP8）：JDK 定位与 `assert-playtest-server-driver-compiles.mjs` 合并到
// `scripts/_lib/find-javac.mjs`（JAVA_HOME → PATH → 已知安装根）。原来的硬写 `G:\…` 三条路径
// 换机器恒 SKIP —— 而 SKIP 的打印长得像「没毛病」。`--require` 已接进 release workflow 兜底。
// 2026-12-16（T4g / #9）：再补一个 env 旋钮 `MC_SKILL_JDK_BIN`（JDK 的 bin 目录）——
// 与 `audit-content-claims.mjs` 的 JDK env 同名，两道门用同一个旋钮；没设 env 时行为不变。
const JAVACS = collectJavacs();

/**
 * 本机 javac 候选：`find-javac.mjs` 的 env 驱动口径（`JAVA_HOME` → `PATH` →
 * `MC_SKILL_JDK_ROOTS` → 已知安装根）**外加** env `MC_SKILL_JDK_BIN` 指定的 bin 目录。
 * 选哪一档仍由 `pickJavac(该档 jdk)` 决定（本门各档要 `--release 17`）。
 */
function collectJavacs() {
  const list = findJavacs();
  const bin = String(process.env.MC_SKILL_JDK_BIN || "").trim();
  if (!bin) return list;
  const exe = path.join(bin, process.platform === "win32" ? "javac.exe" : "javac");
  if (!fs.existsSync(exe)) return list;
  if (list.some((j) => j.path.toLowerCase() === exe.toLowerCase())) return list;
  const major = javacMajor(exe);
  if (!major) return list;
  return [...list, { path: exe, major }].sort((a, b) => b.major - a.major);
}

/** 参与编译腿的档。`jdk` = 该档运行期 JVM（与生成器 `applyJava8LibSwaps` 的判据同源）。 */
const TIERS = [
  { platform: "quilt", version: "1.18.2", jdk: 17, release: 17 },
  { platform: "quilt", version: "1.19.4", jdk: 17, release: 17 },
  { platform: "fabric", version: "1.18.2", jdk: 17, release: 17 },
  { platform: "fabric", version: "1.19.4", jdk: 17, release: 17 },
];

// ── 真构件定位 ────────────────────────────────────────────────────────────────

/**
 * 该文件名是不是**新一代 loom 命名**的 named（yarn-named）merged jar。
 *
 * 1.18/1.19 这一代 loom 把产物放成（实测 2026-12-15）：
 *   `<gradleHome>/caches/<loomDir>/minecraftMaven/net/minecraft/minecraft-merged/`
 *     `<ver>-net.fabricmc.yarn.<映射版本>-v2/minecraft-merged-<ver>-net.fabricmc.yarn.<映射版本>-v2.jar`
 *   例（1.18.2）：`minecraft-merged-1.18.2-net.fabricmc.yarn.1_18_2.1.18.2+build.4-v2.jar`
 * ⚠ **必须排除 intermediary 件**：同目录另有 `minecraft-merged-intermediary-<ver>-…jar`
 *   （实测 6352 个 `class_*` 中间名类）⇒ 拿它对 yarn 名编译必挂（选错件 = 错编译）。
 */
function isNamedMergedJar(fileName, version) {
  if (!fileName.endsWith(".jar") || fileName.includes("sources")) return false;
  if (fileName.includes("intermediary")) return false; // 中间名件：排除
  if (!fileName.startsWith("minecraft-merged-" + version + "-")) return false; // 版本号必须在文件名里
  return /yarn|quilt/i.test(fileName); // 映射标识（yarn / quilt）
}

/** 递归扫 loom 缓存根，收集该版本的 named jar 候选。 */
function walkNamedJarHits(dir, version, hits, loomRank, rel, depth) {
  if (depth > 6) return;
  let ents;
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  // ②③ 两代命名**文件名不带版本** ⇒ 只有当路径上有版本目录时才算命中（否则会拿到别的版本的件）
  const inVersionDir = rel.some((seg) => seg === version || seg.startsWith(version + "-"));
  for (const e of ents) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      walkNamedJarHits(full, version, hits, loomRank, rel.concat(e.name), depth + 1);
      continue;
    }
    if (isNamedMergedJar(e.name, version)) {
      hits.push({ jar: full, kind: "merged", loomRank, yarn: /yarn/i.test(e.name) });
      continue;
    }
    if (!inVersionDir) continue;
    if (e.name === "minecraft-merged-named.jar" || e.name === version + "-named.jar") {
      hits.push({ jar: full, kind: "named", loomRank, yarn: true });
    } else if (e.name.endsWith("-mapped-net.fabricmc.yarn-" + version + "+build.18-v2.jar")) {
      hits.push({ jar: full, kind: "mapped", loomRank, yarn: true });
    }
  }
}

/**
 * 在 loom 缓存里找某 MC 版的 yarn-named jar。返回 `{ jar, kind }` 或 null。
 *
 * 兼容三代命名（后两代**文件名不带版本** ⇒ 靠「所在目录名含版本」限版本）：
 *   ① 新一代（1.18/1.19…）：`minecraft-merged-<ver>-<mappings>-v2.jar`（见 `isNamedMergedJar`）
 *   ② 老 loom：`minecraft-merged-named.jar` / `<ver>-named.jar`
 *   ③ 1.14.4 / 1.16.5 一代：`*-mapped-net.fabricmc.yarn-<ver>+build.18-v2.jar`
 */
function findNamedJar(platform, version) {
  const hits = [];
  const loomDirs = LOOM_DIRS[platform] ?? ["fabric-loom"];
  for (const home of GRADLE_HOMES) {
    for (let i = 0; i < loomDirs.length; i++) {
      const root = path.join(home, "caches", loomDirs[i]);
      if (!fs.existsSync(root)) continue;
      walkNamedJarHits(root, version, hits, i, [], 0);
    }
  }
  if (!hits.length) return null;
  // 排序：新一代命名优先（版本写在文件名里，最不容易挑错）→ 本平台自己的 loom 根优先 → yarn 映射优先（驱动是 yarn 名的）
  const kindRank = { merged: 0, named: 1, mapped: 2 };
  hits.sort(
    (a, b) =>
      kindRank[a.kind] - kindRank[b.kind] ||
      a.loomRank - b.loomRank ||
      (a.yarn ? 0 : 1) - (b.yarn ? 0 : 1) ||
      a.jar.length - b.jar.length,
  );
  return hits[0];
}

/** 该 MC 版的**官方 version manifest**（loom 缓存里的 `minecraft-info.json`；1.18.2 实测 60 条 libraries）。 */
function readVersionManifest(version) {
  for (const home of GRADLE_HOMES) {
    for (const loomDir of ["fabric-loom", "quilt-loom"]) {
      const p = path.join(home, "caches", loomDir, version, "minecraft-info.json");
      try {
        if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, "utf8"));
      } catch {
        // 坏 JSON ⇒ 当作没有 manifest，走旧口径
      }
    }
  }
  return null;
}

/** Gradle 缓存里的某个坐标 jar（`<group>/<artifact>/<version>/<sha1>/<artifact>-<version>.jar`）。 */
function findModuleJar(group, artifact, version) {
  for (const home of GRADLE_HOMES) {
    const dir = path.join(home, "caches", "modules-2", "files-2.1", group, artifact, version);
    let shas;
    try {
      shas = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const sha of shas) {
      const full = path.join(dir, sha, artifact + "-" + version + ".jar");
      if (fs.existsSync(full)) return full;
    }
  }
  return null;
}

/** manifest 的 os 规则过滤（只留本机该有的件；osx / linux 专属件跳过）。 */
function libAllowedHere(lib) {
  const rules = lib.rules;
  if (!rules || !rules.length) return true;
  const osName = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "osx" : "linux";
  let allowed = false;
  for (const rule of rules) {
    const os = rule.os && rule.os.name;
    if (os && os !== osName) continue;
    allowed = rule.action === "allow";
  }
  return allowed;
}

/**
 * MC 自身的**库依赖**（loom 把它们与 named jar 分开缓存）：named jar 里没有
 * `com.mojang.brigadier.Message` / `com.mojang.serialization.*` 这类类，
 * 不补 classpath 会报 `cannot access Message — class file for com.mojang.brigadier.Message not found`
 * （实测 2026-10-14）。
 *
 * ⚠ 不能「把 `com.mojang` 名下的 jar 全量并进来」（旧口径）：本机缓存里同一家有**多个版本**
 *   （实测 brigadier 1.0.14 / 1.0.17 / 1.0.18 / 1.1.8 / 1.2.9 / 1.3.10 / 1.3.11），
 *   而 javac 只认 classpath 上**第一个** ⇒ 挑错版本 = 真编译假红（不是缺件，是选错构件）。
 *   现按该 MC 版的**官方 version manifest**（`minecraft-info.json`）逐条精确取：
 *   1.18.2 ⇒ brigadier 1.0.18 / datafixerupper 4.1.27 / authlib 3.3.39 …
 *   1.19.4 ⇒ brigadier 1.0.18 / datafixerupper 6.0.6 / authlib 3.18.38 …
 *   manifest 取不到（缓存缺件）时**退回旧口径**（com.mojang 全量并入）—— 宁可多带几个版本，也不能把真编译判红。
 */
function collectMcLibJars(version) {
  const out = [];
  const manifest = readVersionManifest(version);
  if (manifest && Array.isArray(manifest.libraries)) {
    for (const lib of manifest.libraries) {
      const m = /^([^:]+):([^:]+):([^:]+)(?::([^:]+))?$/.exec(String(lib.name || ""));
      if (!m) continue;
      const group = m[1];
      const artifact = m[2];
      const ver = m[3];
      if (m[4]) continue; // natives 分类器：不是编译期依赖
      if (!libAllowedHere(lib)) continue; // 按 manifest 的 os 规则过滤
      const jar = findModuleJar(group, artifact, ver);
      if (jar) out.push(jar);
    }
    if (out.length) return out;
  }
  // 退回旧口径：该 Gradle 根下 `com.mojang` 全量并进来
  for (const home of GRADLE_HOMES) {
    const root = path.join(home, "caches", "modules-2", "files-2.1", "com.mojang");
    if (!fs.existsSync(root)) continue;
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, e.name);
        if (e.isDirectory()) walk(full);
        else if (e.name.endsWith(".jar") && !e.name.includes("sources") && !out.includes(full)) out.push(full);
      }
    };
    walk(root);
  }
  return out;
}

/** javac `@argfile` 里的参数转义（含空白才加引号；argfile 里反斜杠不是转义符）。 */
function quoteArg(a) {
  return /[\s"]/.test(a) ? '"' + a.replace(/"/g, '\\"') + '"' : a;
}

// ── FAPI 替身（形状出处见文件头 javap 记录） ─────────────────────────────────

const STUB_EVENT = `package net.fabricmc.fabric.api.event;

/**
 * FAPI 事件容器**替身**（不是真件）。形状出处 = 真模块件 javap：
 * ClientTickEvents.END_CLIENT_TICK : Event&lt;EndTick&gt;。
 */
public interface Event<T> {
    void register(T listener);
}
`;

const STUB_TICK = `package net.fabricmc.fabric.api.client.event.lifecycle.v1;

import net.fabricmc.fabric.api.event.Event;
import net.minecraft.client.MinecraftClient;

/**
 * FAPI 替身。形状出处 = 真模块件 fabric-lifecycle-events-v1-*.jar 的 javap：
 * EndTick { public abstract void onEndTick(net.minecraft.class_310); }
 * —— 真件是 intermediary 名（class_310），不能对 yarn 名编译，故用替身。
 * 替身只证签名形状，不证类存在。
 */
public final class ClientTickEvents {
    public static final Event<EndTick> END_CLIENT_TICK = null;

    private ClientTickEvents() {
    }

    public interface EndTick {
        void onEndTick(MinecraftClient client);
    }
}
`;

const STUB_MESSAGE = `package net.fabricmc.fabric.api.client.message.v1;

import net.fabricmc.fabric.api.event.Event;
import net.minecraft.text.Text;

/**
 * FAPI 替身。形状出处 = 真模块件 fabric-message-api-v1-*.jar 的 javap：
 * GAME : Event&lt;Game&gt;（驱动侧用法 = GAME.register((message, overlay) -&gt; message.getString())）。
 * 替身只证签名形状，不证类存在。
 */
public final class ClientReceiveMessageEvents {
    public static final Event<Game> GAME = null;

    private ClientReceiveMessageEvents() {
    }

    public interface Game {
        void onGameMessage(Text message, boolean overlay);
    }
}
`;

// ── 运行 ────────────────────────────────────────────────────────────────────

const REQUIRE = process.argv.includes("--require");
const wanted = process.argv.slice(2).filter((a) => !a.startsWith("-"));
const FORGE_GUI_ARTIFACTS = {
  "1.17.1": "1.17.1-37.1.1_mapped_official_1.17.1",
  "1.18.2": "1.18.2-40.1.80_mapped_official_1.18.2",
  "1.19.4": "1.19.4-45.4.0_mapped_parchment_2023.06.26-1.19.4",
  "1.20.1": "1.20.1-47.4.10_mapped_official_1.20.1",
  "1.20.4": "1.20.4-49.2.0_mapped_parchment_2024.02.25-1.20.4",
};
const FORGE_MCP_GUI_ARTIFACTS = {
  "1.13.2": "1.13.2-25.0.223_mapped_snapshot_20180921-1.13",
  "1.14.4": "1.14.4-28.2.26_mapped_snapshot_20190719-1.14.3",
  "1.15.2": "1.15.2-31.2.50_mapped_official_1.15.2",
  "1.16.5": "1.16.5-36.2.34_mapped_official_1.16.5",
};
function neoRenamedJar(home, version) {
  const dir = path.join(home, "caches", "neoformruntime", "intermediate_results");
  if (!fs.existsSync(dir)) return null;
  for (const file of fs.readdirSync(dir).filter(f => /^rename_[a-f0-9]{40}\.txt$/.test(f)).sort()) {
    const metadata = fs.readFileSync(path.join(dir, file), "utf8");
    const nativeJar = path.join(dir, file.replace(/\.txt$/, "_output.jar"));
    if (metadata.includes("minecraft_" + version + "_version_manifest.json") && fs.existsSync(nativeJar)) return nativeJar;
  }
  return null;
}
const EARLY_YARN_JARS = {
  "1.14.4": "1.14.4-mapped-net.fabricmc.yarn-1.14.4+build.18-v2/minecraft-1.14.4-mapped-net.fabricmc.yarn-1.14.4+build.18-v2.jar",
  "1.16.5": "1.16.5/net.fabricmc.yarn.1_16_5.1.16.5+build.10-v2/minecraft-mapped.jar",
  "1.17.1": "1.17.1/net.fabricmc.yarn.1_17_1.1.17.1+build.65-v2/minecraft-mapped.jar",
};
function findGuiYarnJar(tier) {
  const exact = tier.platform === "fabric" ? EARLY_YARN_JARS[tier.version] : null;
  return exact
    ? GRADLE_HOMES.map(home => path.join(home, "caches", "fabric-loom", exact)).find(fs.existsSync) ?? null
    : findNamedJar(tier.platform, tier.version)?.jar ?? null;
}
function findGuiOfficialJar(tier) {
  if (tier.platform === "neoforge" && tier.version === "1.20.6" && process.env.MC_SKILL_GUI_MOJMAP_1206_JAR) {
    const input = path.resolve(process.env.MC_SKILL_GUI_MOJMAP_1206_JAR);
    if (fs.existsSync(input)) return input;
  }
  const forge = FORGE_GUI_ARTIFACTS[tier.version] ?? FORGE_MCP_GUI_ARTIFACTS[tier.version];
  for (const home of GRADLE_HOMES) {
    const c = path.join(home, "caches");
    let jar;
    if (tier.platform === "liteloader" || tier.platform === "forge" && tier.version === "1.12.2") {
      jar = path.join(c, "minecraft", "net", "minecraftforge", "forge", "1.12.2-14.23.5.2847", "stable", "39", "forgeBin-1.12.2-14.23.5.2847.jar");
    } else if (tier.platform === "rift") {
      jar = path.join(c, "minecraft", "net", "minecraft", "minecraft", "1.13", "snapshot", "20180921", "minecraftBin-1.13.jar");
    } else if (forge && (tier.platform === "forge" || tier.platform === "neoforge" && tier.version === "1.20.1")) {
      jar = path.join(c, "forge_gradle", "minecraft_user_repo", "net", "minecraftforge", "forge", forge, "forge-" + forge + ".jar");
    } else if (tier.version.startsWith("26.")) {
      jar = path.join(c, "neoformruntime", "artifacts", "minecraft_" + tier.version + "_client.jar");
    } else if (tier.platform === "neoforge") {
      jar = neoRenamedJar(home, tier.version);
    }
    if (jar && fs.existsSync(jar)) return jar;
  }
  return null;
}
const guiTiers = GUI_TRANSFER_TARGETS.map(({ platform, version }) => {
  const jdk = version.startsWith("26.") ? 25 : ["1.12.2", "1.13", "1.13.2", "1.14.4", "1.15.2", "1.16.5"].includes(version) ? 8 : version === "1.17.1" ? 16 : ["1.18.2", "1.19.4", "1.20.1", "1.20.4"].includes(version) ? 17 : 21;
  return { platform, version, jdk, release: jdk, guiTransfer: true, helperOnly: !["fabric", "quilt"].includes(platform) || version.startsWith("26.") };
});
const availableTiers = [...guiTiers, ...TIERS.filter((t) => !guiTiers.some(g => g.platform === t.platform && g.version === t.version))];
const tiers = wanted.length ? availableTiers.filter((t) => wanted.includes(t.platform + "/" + t.version)) : TIERS;
if (!tiers.length) {
  console.error("没有匹配的档；可选：" + availableTiers.map((t) => t.platform + "/" + t.version).join(", "));
  process.exit(2);
}

const env = { ...process.env, MC_SKILL_DATA: process.env.MC_SKILL_DATA || path.join(REPO, "data") };
const workRoot = path.join(process.env.MC_SKILL_CACHE || os.tmpdir(), "playtest-compile-leg");

let fail = 0;
let ran = 0;
const skipped = [];
// 定位器的可核读数：真构件到哪个 Gradle 根下找（SKIP 时看这一行就知道是「扫描面塌了」还是「本机没这个件」）。
console.log("（Gradle 根候选：" + GRADLE_HOMES.join(" | ") + "）");
if (!EXT_ROOTS.length) {
  console.log("（未设 MC_SKILL_EXT_ROOT ⇒ 不扫外部根；本机的外部 loom 缓存请用 MC_SKILL_EXT_ROOT 指过去）");
}
// 定位器的可核读数：SKIP 时看这一行就知道是「本机没这个 major」还是「扫描面塌了」。
console.log("（本机 javac: " + (JAVACS.map((j) => j.major + "@" + j.path).join(" / ") || "无") + "）");

for (const tier of tiers) {
  const tag = tier.platform + "/" + tier.version;
  const jar = tier.helperOnly
    ? findGuiOfficialJar(tier)
    : findGuiYarnJar(tier);
  const javac = pickJavac(tier.jdk, { list: JAVACS })?.path ?? null;
  if (!jar || !javac || !fs.existsSync(javac)) {
    console.log("SKIP(缺件) " + tag + " :: jar=" + (jar ?? "ABSENT") + " javac=" + (javac && fs.existsSync(javac) ? "ok" : "ABSENT"));
    skipped.push(tag);
    continue;
  }

  const work = path.join(workRoot, tier.platform + "-" + tier.version);
  fs.rmSync(work, { recursive: true, force: true });
  const src = path.join(work, "src");
  const out = path.join(work, "out");
  fs.mkdirSync(out, { recursive: true });

  const put = (rel, body) => {
    const f = path.join(src, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, body, "utf8");
    return f;
  };

  let raw;
  try {
    raw = execFileSync(
      "node",
      ["dist/cli.js", "generate_playtest_driver", "--platform", tier.platform, "--version", tier.version, "--driverMode", "temporary_client_tick_driver", "--json", ...(tier.guiTransfer ? ["--plan="+JSON.stringify(["use ticks=4", "gui_transfer slot=2 item=minecraft:stone slotDelta=-1 inventoryDelta=1 timeout=80"])] : [])],
      { cwd: MCP, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
  } catch (e) {
    console.log("FAIL " + tag + " :: 生成器失败 " + String(e).slice(0, 160));
    fail++;
    continue;
  }
  const result = JSON.parse(raw.slice(raw.indexOf("{"))).result;
  const driver = result.files["playtest/PlaytestQaDriver.java"];
  if (!driver) {
    console.log("FAIL " + tag + " :: 生成物里没有 PlaytestQaDriver.java");
    fail++;
    continue;
  }

  if (tier.guiTransfer && (!driver.includes("private static boolean guiTransferTick(")
    || !driver.includes("gui_transfer slot=2 item=minecraft:stone")
    || !result.planContract?.steps?.some((step) => step.action === "gui_transfer"))) {
    console.log("FAIL " + tag + " :: CLI did not emit runnable GUI transfer plan and adapter");
    fail++;
    continue;
  }

  const sources = [];
  let pkgDir = "";
  if (tier.helperOnly) {
    const field = driver.indexOf(" transferScreen;");
    const start = field < 0 ? -1 : driver.lastIndexOf("\n", field) + 1;
    const end = driver.indexOf("    private static void next() {", start);
    if (start < 0 || end <= start) {
      console.log("FAIL " + tag + " :: generated Mojmap adapter is missing");
      fail++;
      continue;
    }
    const helper = driver.slice(start, end);
    const [signature, clientType, playerType] = helper.match(/guiTransferFail\((\w+) client, (\w+) player/) ?? [];
    if (!signature) { fail++; continue; }
    const imports = [...driver.matchAll(/^import [\w.]+\.(\w+);$/gm)].filter((entry) => [clientType, playerType, "ItemStack"].includes(entry[1])).map((entry) => entry[0]);
    const probe = [
      ...imports,
      "public class GuiTransferCompileProbe {",
      "  private static String roundId = \"\", activeIntent = \"\";",
      "  private static int stepIdx, stepTicks;",
      "  private static void failIntent(" + clientType + " c, " + playerType + " p, String code, String detail) {}",
      "  private static void log(String text) {}",
      "  private static int optI(String opts, String name, int fallback) { return fallback; }",
      "  private static String optS(String opts, String name, String fallback) { return fallback; }",
      "  private static String firstBadNum(String opts, String... names) { return \"\"; }",
      helper, "}",
    ].join("\n");
    sources.push(put("GuiTransferCompileProbe.java", probe));
  } else {
  sources.push(put("net/fabricmc/fabric/api/event/Event.java", STUB_EVENT));
  sources.push(put("net/fabricmc/fabric/api/client/event/lifecycle/v1/ClientTickEvents.java", STUB_TICK));
  if (driver.includes("net.fabricmc.fabric.api.client.message.v1.ClientReceiveMessageEvents")) {
    sources.push(put("net/fabricmc/fabric/api/client/message/v1/ClientReceiveMessageEvents.java", STUB_MESSAGE));
  }
  pkgDir = driver.match(/^package\s+([\w.]+);/m)[1].replace(/\./g, "/");
  sources.push(put(pkgDir + "/PlaytestQaDriver.java", driver));
  }

  // 库件按该 MC 版的官方 manifest 精确取（见 collectMcLibJars）
  const libJars = collectMcLibJars(tier.version);
  const nullness = tier.helperOnly ? findModuleJar("org.jspecify", "jspecify", /^(26\.2|26\.3)$/.test(tier.version) ? "1.0.1" : "1.0.0") : null;
  if (nullness && !libJars.includes(nullness)) libJars.push(nullness);
  const fastutil = tier.helperOnly && tier.version.startsWith("26.") ? findModuleJar("it.unimi.dsi", "fastutil", "8.5.18") ?? findModuleJar("it.unimi.dsi", "fastutil", "8.5.15") : null;
  if (fastutil && !libJars.includes(fastutil)) libJars.push(fastutil);
  // -J-Duser.language=en：javac 在中文 Windows 上把错误行写成「错误:」，会让按词过滤的判读失效（实测 2026-10-14）
  const cp = [jar, ...libJars].join(path.delimiter);
  // classpath 很长（1.18.2 的官方库件就 ~50 个）⇒ 走 @argfile（Windows 命令行上限约 32k，实测会截断）。
  // -proc:none：本门只证「生成物能被真 javac 编过」，不让 classpath 上的注解处理器插手。
  const argFile = path.join(work, "javac-args.txt");
  fs.writeFileSync(
    argFile,
    [
      "-encoding",
      "UTF-8",
      "-nowarn",
      "-proc:none",
      ...(tier.jdk === 8 ? ["-source", "8", "-target", "8"] : ["--release", String(tier.release)]),
      "-cp",
      quoteArg(cp),
      "-d",
      quoteArg(out),
      ...sources.map(quoteArg),
    ].join("\n"),
    "utf8",
  );
  const r = spawnSync(javac, ["-J-Duser.language=en", "-J-Duser.country=US", "@" + argFile], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  ran++;
  if (r.status === 0) {
    const n = fs.readdirSync(path.join(out, pkgDir)).length;
    console.log(
      "OK   " + tag + " :: " + path.basename(jar) + " + " + libJars.length + " jars; " + (tier.helperOnly ? "GUI helper ABI" : "whole generated driver + FAPI stubs") + "; javac " + n + " classes",
    );
  } else {
    fail++;
    const errs = ((r.stdout || "") + (r.stderr || ""))
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 10);
    console.log("FAIL " + tag + " :: javac 退出 " + r.status);
    errs.forEach((l) => console.log("      " + l));
  }
}

console.log(
  "assert-playtest-driver-compiles: " +
    (fail ? "FAIL" : "ok") +
    "（跑 " +
    ran +
    " 档 / 编译通过 " +
    (ran - fail) +
    " / 失败 " +
    fail +
    " / 缺件跳过 " +
    skipped.length +
    (skipped.length ? " = " + skipped.join(",") : "") +
    "）",
);
if (fail) process.exit(1);
if (!ran) {
  // 本门的依赖是**本机**资产（JDK + `~/.gradle` 缓存），CI / 别的机器上必然缺。
  // 与 assert-playtest-intent-gate 同范式：**默认降级但要吼**；`--require` 走强口径（缺件即红）。
  if (REQUIRE) process.exit(2);
  console.log(
    "⚠ 0 档真跑（缺件的档：" +
      skipped.join(", ") +
      "；原因见上方 SKIP 行 —— 本机 javac 候选见开头那行）⇒ 本次**未验证**，不是通过；要强口径请加 --require",
  );
  process.exit(0);
}
process.exit(0);