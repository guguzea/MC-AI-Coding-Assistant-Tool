#!/usr/bin/env node
/**
 * check-playtest-preflight.mjs —— 起客户端**前置体检**（台账坑位 191 · 编排侧工具）。
 *
 * 为什么要有它（本轮两起「看起来像驱动坏了、其实是环境问题」的真机事故）：
 *   ① 客户端日志 `Failed to read level playtest_demo data — IOException: 另一个程序已锁定文件的一部分`
 *      ⇒ **上一会话还持着存档锁** ⇒ level 没加载 ⇒ 人没进世界 ⇒ 位移恒 0、飞行权被服务端回滚。
 *      现象长得像「驱动不工作」，真因是**环境没清干净**。
 *   ② `playtest_demo` 存档进场时**玩家已经是死的**（GuiGameOver / health 0）⇒ 同样位移恒 0。
 *   两起都拖了好几轮排查。处方 = **起客户端之前先体检**。
 *   ③ [T4h / 坑位 193] 同一份日志里 `Failed to read level` 之后再出现 `logged in` / `joined the game` / `[QA] DONE`
 *      ⇒ 多为驱动与 build.gradle 的 quickPlay 重复开档自锁 WARN（存档其实已打开、甚至本轮已跑完）⇒ 降级说明、不计残留。
 *
 * 口径（别外推）：
 *   - 本脚本**只体检**：只读盘、只读进程表；**绝不删文件、绝不杀进程**。
 *     删除走本仓纪律（`mavis-trash`），杀进程要精确到该档 JVM ⇒ 本脚本只**打印建议命令**。
 *   - 残留客户端进程**只精确匹配该工程**：命令行里同时带「本工程路径」**且**带「本工程 run 目录」
 *     （或命中已核实的客户端主类）才算命中 ⇒ 别的档 / 别的会话的进程既不会被算成本档的问题，
 *     也不会被本脚本建议杀掉。路径匹配带边界判定（前后须是分隔符/空白/引号），
 *     `…neoforge-1.21.5-old` 不会被 `…neoforge-1.21.5` 命中。
 *   - 「缺件」只报事实，不猜：本机没装/没设 env 就是没装/没设，脚本不偷偷降级。
 *
 * 退出码：0 = 干净；1 = 有残留（BLOCKER，或未放行的注入物）；2 = 用法错误。
 *
 * 用法：
 *   node scripts/check-playtest-preflight.mjs <工程目录>
 *   node scripts/check-playtest-preflight.mjs <工程目录> --evidence=<证据目录>
 *   node scripts/check-playtest-preflight.mjs <工程目录> --json
 *   node scripts/check-playtest-preflight.mjs <工程目录> --allow-injected   # 本轮就是要带驱动跑时
 *   node scripts/check-playtest-preflight.mjs --selftest
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PREFIX = "[preflight]";
/** 客户端日志里「存档被上一会话锁住」的标志串（真机原文片段）。 */
const LEVEL_LOCK_MARK = "Failed to read level";
/** 客户端日志里「玩家已死（GuiGameOver）」的标志串 —— 同样会让位移恒 0。 */
const DEATH_MARK = "GuiGameOver";
/**
 * [T4h / 坑位 193] 「Failed to read level」之后出现这些成功标记 ⇒ 视为重复开档自锁 WARN（不计残留）。
 * 顺序按日志真实时序：先登录、再加入游戏、最后本轮 DONE。
 */
const LOCK_BENIGN_AFTER_MARKS = ["logged in", "joined the game", "[QA] DONE"];
/** 已核实的客户端主类（命令行里出现即视为客户端 JVM；其余 java 进程只作参考打印）。 */
const CLIENT_MAIN_CLASSES = [
  "net.minecraft.client.main.Main",
  "net.minecraft.launchwrapper.Launch",
  "net.fabricmc.devlaunchinjector.Main",
  "cpw.mods.bootstraplauncher.BootstrapLauncher",
  "net.neoforged.devlaunch.Main",
  "net.minecraftforge.bootstrap.ForgeBootstrap",
  "net.minecraftforge.bootstrap",
];
/** 注入物判定：文件名含这些片段 ⇒ 判为本仓驱动/桥的产物。 */
const INJECTED_NAME_RE = /(playtest|bandd)/i;
/** 注入源码判定：源码文本含这些片段 ⇒ 判为本仓注入的驱动/桥源码（含 `register()` 挂载行）。 */
const INJECTED_SRC_RE = /(PlaytestQaDriver|com\.bandd\.playtest)/;

// ── 参数 ──────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const opts = {
    project: "",
    evidence: "",
    json: false,
    allowInjected: false,
    psFile: "",
    stepContract: undefined,
    selftest: false,
  };
  for (const a of argv) {
    if (a === "--json") opts.json = true;
    else if (a === "--allow-injected") opts.allowInjected = true;
    else if (a === "--selftest") opts.selftest = true;
    else if (a.startsWith("--evidence=")) opts.evidence = a.slice("--evidence=".length);
    else if (a.startsWith("--step-contract=")) opts.stepContract = a.slice("--step-contract=".length);
    else if (a.startsWith("--ps-file=")) opts.psFile = a.slice("--ps-file=".length);
    else if (a.startsWith("-")) throw new Error("未知参数：" + a);
    else if (!opts.project) opts.project = a;
    else throw new Error("多余的位置参数：" + a);
  }
  return opts;
}

// ── 路径 / 命令行匹配 ──────────────────────────────────────────────────────

/** 绝对化 + 去尾分隔符（Windows 下统一反斜杠）。命令行不是路径，不能走这个。 */
function absPath(p) {
  let s = path.resolve(p).replace(/[\\/]+$/, "");
  if (process.platform === "win32") s = s.replace(/\//g, "\\");
  return s;
}

/** 命令行的大小写/斜杠归一（只做归一，不做路径解析）。 */
function cmdKey(s) {
  const t = process.platform === "win32" ? s.replace(/\//g, "\\") : s;
  return process.platform === "win32" ? t.toLowerCase() : t;
}

/**
 * 命令行里是否**精确**含某绝对路径。
 * 边界：命中处前后必须是「分隔符 / 空白 / 引号 / 串首串尾」⇒
 * `…\\neoforge-1.21.5-old` 不会被 `…\\neoforge-1.21.5` 命中（防跨档误判）。
 */
function cmdHasPath(cmd, abs) {
  if (!cmd || !abs) return false;
  const c = cmdKey(cmd);
  const p = cmdKey(abs);
  let i = c.indexOf(p);
  while (i !== -1) {
    const before = i === 0 ? "" : c[i - 1];
    const after = c[i + p.length] ?? "";
    const okBefore = before === "" || /[\\/: \t"]/.test(before);
    const okAfter = after === "" || /[\\/: \t"]/.test(after);
    if (okBefore && okAfter) return true;
    i = c.indexOf(p, i + 1);
  }
  return false;
}

// ── 只读盘 ────────────────────────────────────────────────────────────────

/** 递归列文件（只读）。返回 [{abs, name, size, mtime}]；读不到的目录直接跳过。 */
function walkFiles(root, { maxDepth = 12 } = {}) {
  const out = [];
  if (!root || !fs.existsSync(root)) return out;
  const stack = [{ dir: root, depth: 0 }];
  while (stack.length) {
    const { dir, depth } = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const abs = path.join(dir, e.name);
      let isDir = e.isDirectory();
      let isFile = e.isFile();
      if (e.isSymbolicLink()) {
        try {
          const st = fs.statSync(abs);
          isDir = st.isDirectory();
          isFile = st.isFile();
        } catch {
          continue;
        }
      }
      if (isDir) {
        if (depth >= maxDepth) continue;
        stack.push({ dir: abs, depth: depth + 1 });
      } else if (isFile) {
        try {
          const st = fs.statSync(abs);
          out.push({ abs, name: e.name, size: st.size, mtime: st.mtime });
        } catch {
          /* 读不到就当没有 */
        }
      }
    }
  }
  return out;
}

/**
 * 读文本文件（只读）。超过 maxBytes 就**只取尾部**，再大就不读、如实标 `truncated`。
 * ⚠ 不用 openSync 之类的写盘原语 —— 本脚本必须是**纯只读**，免得被 S20 写盘闸误判。
 */
function readTailText(abs, maxBytes = 32 * 1024 * 1024) {
  try {
    const st = fs.statSync(abs);
    if (st.size > maxBytes) return { text: "", truncated: true, size: st.size };
    const text = fs.readFileSync(abs, "utf8");
    return { text, truncated: false, size: st.size };
  } catch {
    return { text: "", truncated: false, size: 0 };
  }
}

function fmtTime(d) {
  if (!d) return "";
  const p = (n) => String(n).padStart(2, "0");
  return (
    d.getFullYear() +
    "-" +
    p(d.getMonth() + 1) +
    "-" +
    p(d.getDate()) +
    " " +
    p(d.getHours()) +
    ":" +
    p(d.getMinutes()) +
    ":" +
    p(d.getSeconds())
  );
}

// ── 只读进程表 ────────────────────────────────────────────────────────────

const PS_LIST_JAVA = [
  "$ErrorActionPreference='SilentlyContinue'",
  "$rows = Get-CimInstance Win32_Process -Filter \"Name='java.exe' OR Name='javaw.exe'\"",
  "$out = @()",
  "foreach ($r in $rows) { $st = ''; if ($r.CreationDate) { $st = $r.CreationDate.ToString('yyyy-MM-dd HH:mm:ss') }; $out += [PSCustomObject]@{ pid = [string]$r.ProcessId; startedAt = $st; cmdline = [string]$r.CommandLine } }",
  "if ($out.Count -eq 0) { Write-Output '[]' } else { ConvertTo-Json -InputObject $out -Compress }",
].join("; ");

const PS_LIST_JAVA_NOCMD = [
  "$ErrorActionPreference='SilentlyContinue'",
  "$out = @()",
  "foreach ($r in (Get-Process -Name java,javaw -ErrorAction SilentlyContinue)) { $st = ''; if ($r.StartTime) { $st = $r.StartTime.ToString('yyyy-MM-dd HH:mm:ss') }; $out += [PSCustomObject]@{ pid = [string]$r.Id; startedAt = $st; cmdline = '' } }",
  "if ($out.Count -eq 0) { Write-Output '[]' } else { ConvertTo-Json -InputObject $out -Compress }",
].join("; ");

/**
 * 列本机 java 进程（只读）。返回 {ok, source, list, error}。
 * source = `powershell/CIM`（带命令行）/ `powershell/Get-Process`（无命令行，只能给 PID）/ `ps`。
 */
function listJavaProcesses() {
  if (process.platform === "win32") {
    const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", PS_LIST_JAVA], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      timeout: 60000,
    });
    if (r.status === 0 && r.stdout) {
      const parsed = parseProcJson(r.stdout);
      if (parsed) return { ok: true, source: "powershell/CIM", list: parsed };
    }
    const r2 = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", PS_LIST_JAVA_NOCMD], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      timeout: 60000,
    });
    if (r2.status === 0 && r2.stdout) {
      const parsed = parseProcJson(r2.stdout);
      if (parsed) {
        return {
          ok: true,
          source: "powershell/Get-Process（读不到命令行 ⇒ 无法按档匹配）",
          list: parsed,
          noCmdline: true,
        };
      }
    }
    return {
      ok: false,
      source: "powershell",
      list: [],
      error: String(r.stderr || r.error?.message || "取不到进程表").slice(0, 200),
    };
  }
  const r = spawnSync("ps", ["-eo", "pid=,lstart=,args="], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) {
    return { ok: false, source: "ps", list: [], error: String(r.stderr || "ps 取不到进程表").slice(0, 200) };
  }
  const list = [];
  for (const line of String(r.stdout || "").split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/.exec(line);
    if (!m) continue;
    if (!/java/i.test(m[3])) continue;
    list.push({ pid: m[1], startedAt: m[2], cmdline: m[3] });
  }
  return { ok: true, source: "ps", list };
}

function parseProcJson(text) {
  let data;
  try {
    data = JSON.parse(String(text).trim() || "null");
  } catch {
    return null;
  }
  const arr = Array.isArray(data) ? data : data ? [data] : [];
  return arr
    .map((x) => ({ pid: String(x.pid ?? ""), startedAt: String(x.startedAt ?? ""), cmdline: String(x.cmdline ?? "") }))
    .filter((x) => x.pid);
}

/**
 * 读「注入的进程表」文件（只读，供自测/编排层喂假进程用）。
 * 每行一条：`pid|startedAt|cmdline`。
 */
function readPsFile(abs) {
  const out = [];
  for (const line of readTailText(abs, 4 * 1024 * 1024).text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const idx = t.indexOf("|");
    if (idx <= 0) continue;
    const rest = t.slice(idx + 1);
    const idx2 = rest.indexOf("|");
    out.push({
      pid: t.slice(0, idx).trim(),
      startedAt: idx2 === -1 ? rest.trim() : rest.slice(0, idx2).trim(),
      cmdline: idx2 === -1 ? "" : rest.slice(idx2 + 1).trim(),
    });
  }
  return out;
}

// ── 四条检查 ──────────────────────────────────────────────────────────────

/** 检查 1：残留 session.lock（run/saves 含子目录）。 */
function checkSessionLock(projectRoot) {
  const saves = path.join(projectRoot, "run", "saves");
  const scanRoot = fs.existsSync(saves) ? saves : path.join(projectRoot, "run");
  const hits = [];
  for (const f of walkFiles(scanRoot)) {
    if (f.name !== "session.lock") continue;
    hits.push({ kind: "session.lock", path: f.abs, size: f.size, mtime: fmtTime(f.mtime) });
  }
  hits.sort((a, b) => (a.path < b.path ? -1 : 1));
  return {
    id: "session-lock",
    title: "残留 session.lock",
    scanRoot: fs.existsSync(scanRoot) ? scanRoot : "(没有 run/saves 目录)",
    hits,
    severity: hits.length ? "blocker" : "ok",
    detail: hits.length
      ? "存档锁在位 ⇒ 上一会话可能还开着这个档，进世界会报「另一个程序已锁定文件的一部分」"
      : "没有残留存档锁",
  };
}

/**
 * 检查 2：残留客户端进程（只精确匹配本工程）。
 * 判定 = 命令行含本工程路径 **且**（含本工程 run 目录 或 命中已核实的客户端主类）。
 */
function checkClientProcesses(projectRoot, psExtra) {
  const procInfo = listJavaProcesses();
  const list = [];
  if (procInfo.ok) list.push(...procInfo.list);
  if (psExtra && psExtra.length) list.push(...psExtra.map((p) => ({ ...p, injected: true })));

  const runDir = path.join(projectRoot, "run");
  const hits = [];
  const others = [];
  for (const p of list) {
    if (!p.cmdline) continue; // 读不到命令行 ⇒ 无法按档匹配（不猜）
    const inProject = cmdHasPath(p.cmdline, projectRoot);
    if (!inProject) continue;
    const inRunDir = cmdHasPath(p.cmdline, runDir);
    const mainClass = CLIENT_MAIN_CLASSES.find((m) => p.cmdline.includes(m));
    const isClient = inRunDir || Boolean(mainClass);
    const rec = {
      pid: p.pid,
      startedAt: p.startedAt,
      cmdline: p.cmdline.length > 400 ? p.cmdline.slice(0, 400) + " …" : p.cmdline,
      reason: [inRunDir ? "命令行含本档 run 目录" : "", mainClass ? "客户端主类 " + mainClass : ""]
        .filter(Boolean)
        .join(" + "),
      injected: Boolean(p.injected),
    };
    if (isClient) hits.push(rec);
    else others.push(rec);
  }
  return {
    id: "client-proc",
    title: "残留客户端进程（本档）",
    hits,
    others,
    procSource: procInfo.ok ? procInfo.source : "读取失败：" + (procInfo.error ?? ""),
    procSourceOk: procInfo.ok,
    severity: hits.length ? "blocker" : "ok",
    detail: hits.length
      ? "本档还挂着客户端 JVM ⇒ 存档锁多半就是它持着，位移恒 0 会被误判成「驱动坏了」"
      : "本档没有残留客户端 JVM",
  };
}

/** 检查 3：残留注入物（run/mods 里的驱动/桥 jar + src 里的注入源码）。 */
function checkInjected(projectRoot) {
  const jarHits = [];
  const modsDir = path.join(projectRoot, "run", "mods");
  for (const f of walkFiles(modsDir, { maxDepth: 2 })) {
    if (!INJECTED_NAME_RE.test(f.name)) continue;
    jarHits.push({ kind: "jar", path: f.abs, size: f.size, mtime: fmtTime(f.mtime) });
  }
  const srcHits = [];
  const srcDir = path.join(projectRoot, "src");
  for (const f of walkFiles(srcDir)) {
    if (!f.name.endsWith(".java")) continue;
    let text = "";
    try {
      text = fs.readFileSync(f.abs, "utf8");
    } catch {
      continue;
    }
    const byName = /PlaytestQaDriver/i.test(f.name);
    const byText = INJECTED_SRC_RE.test(text);
    if (!byName && !byText) continue;
    srcHits.push({
      kind: "源码",
      path: f.abs,
      size: f.size,
      mtime: fmtTime(f.mtime),
      hit: byName ? "文件名含 PlaytestQaDriver" : "源码含 PlaytestQaDriver / com.bandd.playtest",
    });
  }
  const hits = [...jarHits, ...srcHits].sort((a, b) => (a.path < b.path ? -1 : 1));
  return {
    id: "injected",
    title: "残留注入物（驱动/桥 jar、注入源码）",
    hits,
    severity: hits.length ? "residue" : "ok",
    detail: hits.length
      ? "上一轮的驱动/桥还在位 ⇒ 换档或换轮前先撤除（撤除后要复编译验一遍）"
      : "没有残留注入物",
  };
}

/**
 * [T4h / 坑位 193] 判断一段日志里的「Failed to read level」是**真遗留锁**还是**重复开档自锁 WARN**。
 *
 * 判据：同一份日志里该标记**之后**出现成功进档/完成标记（joined the game / logged in / [QA] DONE）
 * ⇒ 存档其实已正常打开、甚至本轮已跑完 ⇒ 不计残留（只降级说明）。
 * 没有后续成功标记 ⇒ 仍按上一会话持锁 / world 没加载的残留信号处理（fail-closed）。
 */
export function judgeLevelLockText(text) {
  if (!text.includes(LEVEL_LOCK_MARK)) return { lock: false, hit: false, successMark: "" };
  const after = text.slice(text.indexOf(LEVEL_LOCK_MARK) + LEVEL_LOCK_MARK.length);
  const successMark = LOCK_BENIGN_AFTER_MARKS.find((m) => after.includes(m)) || "";
  return { lock: true, hit: successMark === "", successMark };
}

/** 检查 4：存档锁的补充信号（证据目录 qa.log + 客户端日志 latest.log）。 */
function checkLockSignals(projectRoot, evidenceDirs) {
  const hits = [];
  const downgraded = [];
  const scanned = [];
  const tooBig = [];
  for (const dir of evidenceDirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    const qa = path.join(dir, "qa.log");
    if (fs.existsSync(qa)) {
      scanned.push(qa);
      const read = readTailText(qa);
      if (read.truncated) tooBig.push(qa);
      const text = read.text;
      const lockJudge = judgeLevelLockText(text);
      if (lockJudge.lock && lockJudge.hit) {
        hits.push({
          kind: "qa.log",
          path: qa,
          mark: LEVEL_LOCK_MARK,
          detail: "证据日志里出现「Failed to read level」⇒ 上一会话持锁/world 没加载",
        });
      } else if (lockJudge.lock) {
        downgraded.push({
          kind: "qa.log",
          path: qa,
          mark: LEVEL_LOCK_MARK,
          successMark: lockJudge.successMark,
          detail:
            "证据日志里有「Failed to read level」，但后文出现成功标记「" +
            lockJudge.successMark +
            "」⇒ 多为重复开档自锁 WARN，不是上一会话持锁（不计残留）",
        });
      }
      if (text.includes(DEATH_MARK)) {
        hits.push({
          kind: "qa.log",
          path: qa,
          mark: DEATH_MARK,
          detail: "证据日志里出现「GuiGameOver」⇒ 玩家进场时已经是死的 ⇒ 位移恒 0 不是驱动坏了",
        });
      }
    }
  }
  const latest = path.join(projectRoot, "run", "logs", "latest.log");
  if (fs.existsSync(latest)) {
    scanned.push(latest);
    const read = readTailText(latest);
    if (read.truncated) tooBig.push(latest);
    const text = read.text;
    const lockJudge = judgeLevelLockText(text);
    if (lockJudge.lock && lockJudge.hit) {
      hits.push({
        kind: "客户端日志",
        path: latest,
        mark: LEVEL_LOCK_MARK,
        detail: "客户端日志里出现「Failed to read level」⇒ 存档被上一会话锁住",
      });
    } else if (lockJudge.lock) {
      downgraded.push({
        kind: "客户端日志",
        path: latest,
        mark: LEVEL_LOCK_MARK,
        successMark: lockJudge.successMark,
        detail:
          "客户端日志里有「Failed to read level」，但同一日志后文有「" +
          lockJudge.successMark +
          "」⇒ 多为驱动与 quickPlay 重复开档的自锁 WARN，不是上一会话持锁（不计残留）",
      });
    }
    if (text.includes(DEATH_MARK)) {
      hits.push({
        kind: "客户端日志",
        path: latest,
        mark: DEATH_MARK,
        detail: "客户端日志里出现「GuiGameOver」⇒ 玩家进场时已经是死的",
      });
    }
  }
  return {
    id: "lock-signal",
    title: "存档锁 / 玩家已死 的补充信号",
    hits,
    downgraded,
    scanned,
    tooBig,
    // 日志信号是**上一轮留下的现场**（历史痕迹），不是此刻还活着的阻塞 ⇒ 记「残留」而不是「阻塞」：
    // 活的阻塞只有两件（存档锁在位、客户端 JVM 还在跑）。但它仍是残留 ⇒ 仍参与退出码。
    severity: hits.length ? "residue" : "ok",
    detail:
      (hits.length
        ? "日志里有上一轮留下的失败信号 ⇒ 这类失败长得像驱动坏了，其实是环境问题；先核因再起"
        : "日志里没有上一轮留下的失败信号") +
      (downgraded.length
        ? "；另有 " + downgraded.length + " 条 Failed to read level 已按同日志成功标记降级（不计残留）"
        : "") +
      (tooBig.length ? " ⚠ 有日志太大没扫（" + tooBig.join(" | ") + "）⇒ 「没有信号」只覆盖扫过的那部分" : ""),
  };
}

// ── 汇总 ──────────────────────────────────────────────────────────────────

/** 跑完四条检查并汇总（本函数是纯逻辑，测试可直接调）。 */
export function checkProject({ projectRoot, evidenceDir = "", allowInjected = false, psExtra = [] }) {
  const project = absPath(projectRoot);
  const evidenceDirs = [];
  if (evidenceDir) evidenceDirs.push(absPath(evidenceDir));
  const auto = path.join(project, "run", "bandd-playtest-evidence");
  if (fs.existsSync(auto) && !evidenceDirs.includes(auto)) evidenceDirs.push(auto);

  const checks = [
    checkSessionLock(project),
    checkClientProcesses(project, psExtra),
    checkInjected(project),
    checkLockSignals(project, evidenceDirs),
  ];
  if (allowInjected) {
    const inj = checks.find((c) => c.id === "injected");
    if (inj && inj.hits.length) {
      inj.severity = "ok";
      inj.detail += "（--allow-injected：本轮有意带驱动跑 ⇒ 不判红）";
    }
  }
  const blockers = checks.filter((c) => c.severity === "blocker").length;
  const residues = checks.filter((c) => c.severity === "residue").length;
  const hitCount = checks.reduce((n, c) => n + c.hits.length, 0);
  return {
    project,
    evidenceDirs,
    checks,
    summary: {
      blockers,
      residues,
      hitCount,
      verdict: blockers || residues ? "脏环境" : "干净",
      exitCode: blockers || residues ? 1 : 0,
    },
  };
}

/** 人话打印（逐条可 grep：每行都以 [preflight] 开头，行内带固定标签）。 */
export function printResult(res, { json = false } = {}) {
  if (json) {
    process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    return;
  }
  const L = (s) => console.log(PREFIX + " " + s);
  L("工程目录: " + res.project);
  L("证据目录: " + (res.evidenceDirs.length ? res.evidenceDirs.join(" | ") : "(未发现 run/bandd-playtest-evidence)"));
  const total = res.checks.length;
  res.checks.forEach((c, i) => {
    const tag = c.severity === "blocker" ? "BLOCKER" : c.severity === "residue" ? "RESIDUE" : "ok";
    L(
      "检查 " +
        (i + 1) +
        "/" +
        total +
        " " +
        c.id +
        " " +
        c.title +
        " ⇒ 命中 " +
        c.hits.length +
        " [" +
        tag +
        "]",
    );
    for (const h of c.hits) {
      if (c.id === "session-lock") {
        L("  HIT session.lock 路径=" + h.path + " 大小=" + h.size + " B mtime=" + h.mtime);
      } else if (c.id === "client-proc") {
        L("  HIT 客户端进程 PID=" + h.pid + " 启动时间=" + h.startedAt + " 依据=" + h.reason);
        L("      命令行=" + h.cmdline);
      } else if (c.id === "injected") {
        L("  HIT " + h.kind + " 路径=" + h.path + " 大小=" + h.size + " B mtime=" + h.mtime + (h.hit ? " 命中=" + h.hit : ""));
      } else {
        L("  HIT " + h.kind + " 标记=" + h.mark + " 路径=" + h.path + " ⇒ " + h.detail);
      }
    }
    if (c.id === "client-proc") {
      L("  进程表来源: " + c.procSource);
      if (c.others.length) {
        L("  参考（本档但未确认是客户端，不判红、不建议杀）: " + c.others.length + " 个");
        for (const o of c.others) L("      PID=" + o.pid + " 启动时间=" + o.startedAt + " 命令行=" + o.cmdline);
      }
    }
    if (c.id === "lock-signal" && c.scanned.length) {
      L("  扫过的日志: " + c.scanned.join(" | "));
      for (const d of c.downgraded || []) {
        L(
          "  降级（不计残留） " + d.kind + " 标记=" + d.mark + " 后续成功标记=" + d.successMark +
            " 路径=" + d.path + " ⇒ " + d.detail,
        );
      }
      if (c.tooBig && c.tooBig.length) L("  ⚠ 太大没扫: " + c.tooBig.join(" | "));
    }
    L("  判读: " + c.detail);
  });

  const s = res.summary;
  if (s.verdict === "干净") {
    L("结论: 干净（0 项残留）⇒ 可以起客户端");
  } else {
    L(
      "结论: 脏环境（阻塞 " +
        s.blockers +
        " 项 / 残留 " +
        s.residues +
        " 项 / 命中 " +
        s.hitCount +
        " 条）⇒ 先清理 + 核因再起客户端",
    );
    const lockHits = res.checks.find((c) => c.id === "session-lock").hits;
    const procHits = res.checks.find((c) => c.id === "client-proc").hits;
    const injHits = res.checks.find((c) => c.id === "injected").hits;
    let n = 0;
    if (lockHits.length) {
      n++;
      L("建议 " + n + ": 删残留存档锁（本仓删除走 mavis-trash，脚本不替你删）:");
      for (const h of lockHits) L('      mavis-trash "' + h.path + '"');
    }
    if (procHits.length) {
      n++;
      L("建议 " + n + ": 精确杀本档客户端 JVM（只杀命令行带本工程路径的那些，别档别会话的进程不许动）:");
      for (const h of procHits) L("      taskkill /PID " + h.pid + " /F");
    }
    if (injHits.length) {
      n++;
      L("建议 " + n + ": 撤除残留注入物（驱动/桥 jar 与注入源码；撤除后复编译一遍再起客户端）:");
      for (const h of injHits) L("      " + h.path);
    }
    const sig = res.checks.find((c) => c.id === "lock-signal").hits;
    if (sig.length) {
      n++;
      L(
        "建议 " +
          n +
          ": 读上一轮日志核因（" +
          sig.map((h) => h.mark).join(" / ") +
          "）⇒ 这类失败长得像驱动坏了，其实是环境问题；这是上一轮留下的痕迹，不一定是此刻还挡着",
      );
      for (const h of sig) L("      " + h.path);
    }
  }
}

// ── 自测（读仓库内只读夹具；脚本自身不写盘） ──────────────────────────────

function selftest() {
  const dirty = path.join(HERE, "fixtures", "playtest-preflight-dirty");
  const clean = path.join(HERE, "fixtures", "playtest-preflight-clean");
  const cases = [];
  let fails = 0;

  const dirtyRes = checkProject({ projectRoot: dirty });
  const dLock = dirtyRes.checks.find((c) => c.id === "session-lock");
  const dProc = dirtyRes.checks.find((c) => c.id === "client-proc");
  const dInj = dirtyRes.checks.find((c) => c.id === "injected");
  const dSig = dirtyRes.checks.find((c) => c.id === "lock-signal");
  cases.push(["脏夹具：session.lock 命中 1", dLock.hits.length === 1]);
  cases.push([
    "脏夹具：注入物命中 3（1 个 jar + 驱动源码 + 挂载行所在源码）",
    dInj.hits.length === 3 && dInj.hits.filter((h) => h.kind === "jar").length === 1,
  ]);
  cases.push(["脏夹具：qa.log 含 Failed to read level ⇒ 命中", dSig.hits.length >= 1]);
  cases.push(["脏夹具：BLOCKER ≥ 1", dirtyRes.summary.blockers >= 1]);
  cases.push(["脏夹具：退出码 1", dirtyRes.summary.exitCode === 1]);

  // 存档锁信号消歧（坑位 193）：同日志后文有成功标记 ⇒ 降级不计命中；没有则仍命中
  const benignLock = judgeLevelLockText(
    "[QA] Failed to read level playtest_demo data\n" +
      "Dev[local:E:abc] logged in with entity id 1 at (0, 64, 0)\n" +
      "Dev joined the game\n" +
      "[QA] DONE :: [round 2]",
  );
  cases.push([
    "消歧：Failed to read level 后文有 joined the game ⇒ 不算命中",
    benignLock.lock && !benignLock.hit && benignLock.successMark === "logged in",
  ]);
  const realLock = judgeLevelLockText("[QA] Failed to read level playtest_demo data\nIOException: locked\nstate present:false");
  cases.push(["消歧：无后续成功标记 ⇒ 仍算命中", realLock.lock && realLock.hit]);
  cases.push(["消歧：日志里没该标记 ⇒ lock=false", !judgeLevelLockText("all good").lock]);

  const cleanRes = checkProject({ projectRoot: clean });
  cases.push(["净夹具：无 session.lock", cleanRes.checks.find((c) => c.id === "session-lock").hits.length === 0]);
  cases.push(["净夹具：无注入物", cleanRes.checks.find((c) => c.id === "injected").hits.length === 0]);
  cases.push(["净夹具：结论干净", cleanRes.summary.verdict === "干净"]);
  cases.push(["净夹具：退出码 0", cleanRes.summary.exitCode === 0]);

  // 进程匹配的边界口径（不依赖真进程，纯字符串口径）
  const proj = absPath("F:/x/dev/neoforge-1.21.5");
  cases.push(["路径匹配：同档 run 目录命中", cmdHasPath("java -cp " + proj + "/run/libraries net.minecraft.client.main.Main", proj + "/run")]);
  cases.push(["路径匹配：邻近档不命中", !cmdHasPath("java -cp F:/x/dev/neoforge-1.21.5-old/run/a.jar Main", proj)]);
  cases.push(["路径匹配：别的档不命中", !cmdHasPath("java -cp F:/x/dev/fabric-1.20.1/run/a.jar Main", proj)]);

  for (const [name, ok] of cases) {
    if (!ok) fails++;
    console.log((ok ? "PASS  " : "FAIL  ") + name);
  }
  console.log(fails ? "selftest FAILED（" + fails + "/" + cases.length + "）" : "selftest OK（" + cases.length + "/" + cases.length + "）");
  process.exit(fails ? 1 : 0);
}

// ── 入口 ──────────────────────────────────────────────────────────────────

async function checkStepContract(project, file) {
  let result;
  const limit = 1024 * 1024;
  const fail = (code, message) => ({ ok: false, code, message, stepIds: [] });
  try {
    const parts = file.split(/[\\/]/);
    if (parts.some(p => !p || p === "." || p === ".." || /[:\x00-\x1f]|[. ]$/.test(p))) {
      throw new Error("Expected a project-relative file without traversal");
    }
    const root = fs.realpathSync.native(project);
    let current = root;
    for (let i = 0; i < parts.length; ++i) {
      current = path.join(current, parts[i]);
      const st = fs.lstatSync(current);
      if (st.isSymbolicLink() || (i === parts.length - 1 ? !st.isFile() || st.nlink !== 1 : !st.isDirectory())) {
        throw new Error("Expected a regular file without links");
      }
    }
    const inside = () => {
      const rel = path.relative(root, fs.realpathSync.native(current));
      return rel && rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel);
    };
    if (!inside()) throw new Error("Step contract escapes the project");
    const before = fs.lstatSync(current);
    if (before.size > limit) throw new Error("Step contract exceeds 1 MiB");
    const fd = fs.openSync(current, fs.constants.O_RDONLY | (process.platform === "win32" ? 0 : (fs.constants.O_NOFOLLOW ?? 0)));
    let bytes;
    try {
      const opened = fs.fstatSync(fd);
      if (!opened.isFile() || opened.nlink !== 1 || opened.size > limit || !inside() ||
          opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size) {
        throw new Error("Step contract changed before reading");
      }
      bytes = Buffer.alloc(opened.size + 1);
      let n = 0;
      while (n < bytes.length) {
        const count = fs.readSync(fd, bytes, n, bytes.length - n, n);
        if (!count) break;
        n += count;
      }
      const after = fs.fstatSync(fd);
      if (n !== opened.size || after.mtimeMs !== opened.mtimeMs || after.ctimeMs !== opened.ctimeMs) {
        throw new Error("Step contract changed while reading");
      }
      bytes = bytes.subarray(0, n);
    } finally {
      fs.closeSync(fd);
    }
    let parsed;
    try {
      parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch {
      result = fail("STEP_CONTRACT_JSON", "Invalid UTF-8 JSON step contract");
    }
    if (!result) {
      try {
        const { verifyPlaytestStepContract } = await import("../dist/playtest-steps/index.js");
        result = verifyPlaytestStepContract(parsed);
      } catch {
        result = fail("STEP_CONTRACT_VERIFIER_UNAVAILABLE", "Build the MCP server before checking a step contract");
      }
    }
  } catch (err) {
    result = fail("STEP_CONTRACT_FILE", err.code === "ENOENT" ? "Step contract file does not exist" : err.message);
  }
  return { id: "step-contract", title: "Playtest step contract", hits: [], severity: result.ok ? "ok" : "blocker", detail: result.message, ...result };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.selftest) {
    selftest();
    return;
  }
  if (!opts.project) {
    console.error("用法：node scripts/check-playtest-preflight.mjs <工程目录> [--evidence=<目录>] [--json] [--allow-injected] [--step-contract=<project-relative JSON>]");
    process.exit(2);
  }
  if (!fs.existsSync(opts.project)) {
    console.error(PREFIX + " 工程目录不存在：" + opts.project);
    process.exit(2);
  }
  let psExtra = [];
  if (opts.psFile) {
    if (!fs.existsSync(opts.psFile)) {
      console.error(PREFIX + " --ps-file 指定的进程表文件不存在：" + opts.psFile);
      process.exit(2);
    }
    psExtra = readPsFile(opts.psFile);
  }
  const res = checkProject({
    projectRoot: opts.project,
    evidenceDir: opts.evidence,
    allowInjected: opts.allowInjected,
    psExtra,
  });
  if (opts.stepContract !== undefined) {
    const check = await checkStepContract(res.project, opts.stepContract);
    res.checks.push(check);
    if (!check.ok) {
      res.summary.blockers++;
      res.summary.verdict = "脏污";
      res.summary.exitCode = 1;
    }
  }
  printResult(res, { json: opts.json });
  process.exit(res.summary.exitCode);
}

await main();
