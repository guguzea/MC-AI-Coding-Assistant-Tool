/**
 * 共用 javac 定位器（2026-10-30 R2 审计 WP8）。
 *
 * 为什么单开一件：两道 playtest 编译门此前各抄了一份 JDK 发现逻辑 ——
 *   · `assert-playtest-driver-compiles.mjs` 只认死写的 `G:\…` 三条路径（换机器恒 SKIP，
 *     而 SKIP 的打印长得像「没毛病」）；
 *   · `assert-playtest-server-driver-compiles.mjs` 自己扫 `G:\` / Program Files，但**漏了
 *     `JAVA_HOME` 与 `PATH`**，且 `javacMajor` 对 JDK 8 的 `1.8.0_xxx` 只取到 `1`。
 * 合并后两条腿同源：**JAVA_HOME → PATH → 已知安装根（及 Windows 盘符顶层 JDK 白名单）**；
 * 主版本解析兼容 `1.8` 老形，并对 `javac -version` 设超时上限避免慢/损坏 JDK 卡死门禁。
 *
 * 边界：只读本机文件系统、只 spawn `javac -version`；不写盘、不联网、不装 JDK。
 * 找不到就返回空数组 —— 由调用方降级并吼（或带 `--require` 判红），本件不替调用方决定口径。
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const EXE = process.platform === "win32" ? "javac.exe" : "javac";
const DEFAULT_JAVAC_TIMEOUT_MS = 6000;
const JDK_TOP_DIR_RE = /^(?:jdk|java|zulu|graalvm|temurin|openjdk|corretto|semeru)/i;
const WINDOWS_DRIVE_ROOT_RE = /^[A-Za-z]:[\\/]?$/;
const WINDOWS_SCAN_DRIVES = ["C:\\", "D:\\", "E:\\", "F:\\", "G:\\"];
const SKIP_SUBDIRS = new Set([".git", "node_modules", ".gradle"]);

/** 已知安装根（递归找 `<root>/**\/bin/javac`）。只在盘上存在时才扫，扫不到不算错。 */
export const DEFAULT_ROOTS =
  process.platform === "win32"
    ? [
        "C:\\Program Files\\Java",
        "C:\\Program Files\\Eclipse Adoptium",
        "C:\\Program Files\\Microsoft",
        "C:\\Program Files\\Zulu",
        "C:\\Program Files\\Amazon Corretto",
        "C:\\Program Files\\BellSoft",
        "D:\\Java",
        path.join(os.homedir(), ".jdks"),
      ]
    : ["/usr/lib/jvm", "/opt/java", "/opt"];

function readEnvRoots() {
  return String(process.env.MC_SKILL_JDK_ROOTS || "")
    .split(path.delimiter)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** `javac -version` 的主版本。JDK 8 及更早印 `1.8.0_504` ⇒ 8；JDK 9+ 印 `21.0.1` ⇒ 21。 */
export function javacMajor(javac, { timeout = DEFAULT_JAVAC_TIMEOUT_MS } = {}) {
  const r = spawnSync(javac, ["-version"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    timeout,
  });
  if (r.error || r.status !== 0) return 0;
  const text = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  const m = /javac (\d+)(?:\.(\d+))?/.exec(text);
  if (!m) return 0;
  return m[1] === "1" ? Number(m[2] ?? 0) : Number(m[1]);
}

/**
 * 本机全部 javac，按主版本降序（同 major 保持发现顺序）⇒ `[{ path, major }]`。
 * 发现顺序 = JAVA_HOME → PATH → MC_SKILL_JDK_ROOTS → DEFAULT_ROOTS 递归 →
 * Windows 盘符顶层 JDK 白名单目录；同一真实路径去重（Windows 不区分大小写）。
 */
export function findJavacs({ roots, maxDepth = 4, timeout = DEFAULT_JAVAC_TIMEOUT_MS } = {}) {
  const found = [];
  const seen = new Set();
  const visitedDirs = new Set();
  const realKey = (p) => {
    let key;
    try {
      key = fs.realpathSync.native(p);
    } catch {
      key = p;
    }
    return process.platform === "win32" ? key.toLowerCase() : key;
  };
  const add = (p) => {
    const key = realKey(p);
    if (seen.has(key)) return;
    seen.add(key);
    found.push(p);
  };
  if (process.env.JAVA_HOME) {
    const p = path.join(process.env.JAVA_HOME, "bin", EXE);
    if (fs.existsSync(p)) add(p);
  }
  for (const dir of String(process.env.PATH || "").split(path.delimiter)) {
    if (!dir) continue;
    const p = path.join(dir, EXE);
    if (fs.existsSync(p)) add(p);
  }
  const hasExe = (dir, ents) =>
    ents.some((e) => {
      if (e.name.toLowerCase() !== EXE) return false;
      if (e.isFile()) return true;
      if (e.isSymbolicLink()) {
        try {
          return fs.statSync(path.join(dir, e.name)).isFile();
        } catch {
          return false;
        }
      }
      return false;
    });
  const isDirEntry = (dir, e) => {
    if (e.isDirectory()) return true;
    if (!e.isSymbolicLink()) return false;
    try {
      return fs.statSync(path.join(dir, e.name)).isDirectory();
    } catch {
      return false;
    }
  };
  const probe = (dir, depth) => {
    if (depth > maxDepth) return;
    const dirKey = realKey(dir);
    if (visitedDirs.has(dirKey)) return;
    visitedDirs.add(dirKey);
    let ents;
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (hasExe(dir, ents)) {
      add(path.join(dir, EXE));
      return; // 找 javac.exe 的目录就是 JDK 的 bin，不再往下钻
    }
    for (const e of ents) {
      if (SKIP_SUBDIRS.has(e.name)) continue;
      if (isDirEntry(dir, e)) probe(path.join(dir, e.name), depth + 1);
    }
  };
  // 盘符根目录（如 G:\）绝不整盘递归：只读顶层一层，仅进入 JDK 命名白名单目录后再浅层探测。
  const probeDriveTopLevel = (rawRoot) => {
    const driveRoot = `${rawRoot.slice(0, 2)}\\`;
    if (!fs.existsSync(driveRoot)) return;
    let ents;
    try {
      ents = fs.readdirSync(driveRoot, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      if (!JDK_TOP_DIR_RE.test(e.name)) continue;
      if (isDirEntry(driveRoot, e)) probe(path.join(driveRoot, e.name), 1);
    }
  };
  const scanRoots =
    roots !== undefined
      ? roots
      : [
          ...readEnvRoots(),
          ...DEFAULT_ROOTS,
          ...(process.platform === "win32" ? WINDOWS_SCAN_DRIVES : []),
        ];
  for (const r of scanRoots) {
    if (!r) continue;
    if (process.platform === "win32" && WINDOWS_DRIVE_ROOT_RE.test(r)) {
      probeDriveTopLevel(r);
    } else if (fs.existsSync(r)) {
      probe(r, 0);
    }
  }
  return found
    .map((p) => ({ path: p, major: javacMajor(p, { timeout }) }))
    .filter((j) => j.major > 0)
    .sort((a, b) => b.major - a.major);
}

/**
 * 为「该档运行期 JDK 主版本」挑一个 javac：优先**精确 major**；否则取满足底线的**最小** major
 * （`--release` 允许更高 JDK 交叉编译，取最小最接近目标）。无候选返回 null。
 */
export function pickJavac(major, { list } = {}) {
  const all = list ?? findJavacs();
  const exact = all.find((j) => j.major === major);
  if (exact) return exact;
  return all.filter((j) => j.major >= major).sort((a, b) => a.major - b.major)[0] ?? null;
}
