/**
 * 「MC 版本 → javafml 版本」映射（T4g / 缺陷 #3）。
 *
 * ## 为什么要有这张表
 *
 * Forge 的 `mods.toml` 里 `loaderVersion` 写的是 **javafml（FML 语言提供者）版本**，
 * 它的编号 = 该 MC 版本对应 **Forge 的主版本号**（官方 MDK 每升一版 MC 就抬一次）。
 * 写高了不会在构建期报错，而是等到 **mod 预加载阶段**才 FATAL：
 *
 *   `[Render thread/FATAL] Mod File … needs language provider javafml:36 or above to load`
 *
 * ⇒ mod 生命周期全废、HTTP 桥永不 ready，驱动只能干等。
 * 本模块只提供「表 + 取值 + 版本范围解析」，判定与文案在 `validate/index.ts`。
 *
 * ## 取值出处（**逐条可核**，不是按记忆写的）
 *
 * · 本仓 `mcp-server/data/mdk-checksums.json` 的**官方 MDK 坐标**（该文件对每个 MDK zip
 *   逐字节核过 sha256，notes 里记着「recommended/latest N from promotions_slim.json」）：
 *     1.13.2-25.0.223 / 1.14.4-28.2.26 / 1.15.2-31.2.57 / 1.16.5-36.2.34 /
 *     1.17.1-37.1.1 / 1.18.2-40.3.0 / 1.19.4-45.4.0 / 1.20.1-47.4.10 / 1.20.4-49.2.0
 *   ⇒ javafml 版本 = 这些坐标的主版本号（25 / 28 / 31 / 36 / 37 / 40 / 45 / 47 / 49）。
 * · 本机 Gradle 缓存里的 `net.minecraftforge:javafmllanguage` 坐标（javafml 语言提供者
 *   本体的版本号就是 Forge 主版本）：
 *     1.20.1-47.4.10、1.20.4-49.2.0
 *   ⇒ 1.20.1 ⇒ 47、1.20.4 ⇒ 49。
 * · 本仓各档 scaffold 的 `gradle.properties`（`loader_version_range`，与官方 MDK 同值）：
 *     1.13.2→[25,) 1.14.4→[28,) 1.15.2→[31,) 1.16.5→[36,) 1.17.1→[37,)
 *     1.18.2→[40,) 1.19.4→[45,) 1.20.1→[47,) 1.20.4→[49,)
 *
 * ⚠ **核不到就不写**：表里没有的 MC 版本一律「不判红、只提示」
 *   （见 `validate/index.ts` 的调用点），宁可少写也不猜。
 * ⚠ **1.12.2 及更早故意不收**：那一代 Forge 还没有 javafml / mods.toml 体系。
 */

/** MC 版本 → 该档提供的 javafml 版本（= Forge 主版本号）。 */
export const JAVAFML_VERSIONS: Readonly<Record<string, number>> = Object.freeze({
  "1.13.2": 25,
  "1.14.4": 28,
  "1.15.2": 31,
  "1.16.5": 36,
  "1.17.1": 37,
  "1.18.2": 40,
  "1.19.4": 45,
  "1.20.1": 47,
  "1.20.4": 49,
});

/**
 * 该 MC 版本应提供的 javafml 版本。
 * 返回 null = **判定不了**（未知版本 / 不在表内）⇒ 调用方只提示、不判红。
 */
export function expectedJavafmlVersion(mcVersion: string | undefined | null): number | null {
  const v = String(mcVersion ?? "").trim();
  if (!v || v === "unknown") return null;
  const hit = JAVAFML_VERSIONS[v];
  return typeof hit === "number" ? hit : null;
}

export interface LoaderVersionRange {
  /** 声明的原始串（去空白后）。 */
  raw: string;
  /** 下界（不含开闭信息）；无下界 = null。 */
  lower: number | null;
  /** 下界是否**开区间**（`(` ⇒ 实际最小可用值 = lower + 1）。 */
  lowerExclusive: boolean;
  /** 上界；无上界 = null。 */
  upper: number | null;
}

/** 版本范围里的版本 token：`31` / `31.2` / `47.4.10`（取主版本号 = Forge 主版本口径）。 */
const VERSION_TOKEN = /\d+(?:\.\d+)*/;

function majorOf(token: string): number | null {
  const t = token.trim();
  if (!VERSION_TOKEN.test(t)) return null;
  const m = /^\d+/.exec(t);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

/**
 * 解析 `loaderVersion` 的版本范围形态。
 *
 * 支持（Maven / Forge `Range` 口径）：
 *   `"[31,)"`、`"[31]"`、`"[31,42)"`、`"(31,42)"`、`"(31,)"`、`"[,42]"`、裸 `"31"`。
 * 无法解析（如 `"latest"`、`"${loader_version_range}"` 未展开、`"31-SNAPSHOT"`）⇒ 返回 null
 * ⇒ 调用方只提示、不判红。
 */
export function parseLoaderVersionRange(raw: string): LoaderVersionRange | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;

  // 裸版本号（无括号）：等价于「恰好这一版」⇒ 下界 = 该版本。
  if (!/^[[(]/.test(s)) {
    const lower = majorOf(s);
    if (lower === null) return null;
    return { raw: s, lower, lowerExclusive: false, upper: lower };
  }

  const m = /^([\[\(])\s*([^,\]\)]*)\s*(?:,\s*([^,\]\)]*)\s*)?([\]\)])$/.exec(s);
  if (!m) return null;
  const open = m[1];
  const lowerRaw = (m[2] ?? "").trim();
  const upperRaw = (m[3] ?? "").trim();
  const close = m[4];

  const lower = lowerRaw ? majorOf(lowerRaw) : null;
  if (lowerRaw && lower === null) return null;
  const upper = upperRaw ? majorOf(upperRaw) : null;
  if (upperRaw && upper === null) return null;
  // 开区间必须配闭区间：`[31,` / `(31]` 这类畸形写法一律判「解析不出来」。
  if (open === "[" && close === "(") return null;
  if (open === "(" && close === "]") return null;

  return { raw: s, lower, lowerExclusive: open === "(", upper };
}

/**
 * 该范围**至少**要求多高的 javafml 版本。
 * 返回 null = 范围没有下界 ⇒ 无法判定最低要求（调用方只提示、不判红）。
 */
export function loaderVersionMinimum(range: LoaderVersionRange | null): number | null {
  if (!range || range.lower === null) return null;
  return range.lowerExclusive ? range.lower + 1 : range.lower;
}
