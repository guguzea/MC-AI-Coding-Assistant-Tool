/**
 * 项目校验模块
 *
 * 对应已 deprecated 的 Phase 1.5 Python CLI（forge/<ver>/scaffold/cli/validate_project.py）。
 * 请改用本模块或 node mcp-server/dist/cli.js validate_project --project .
 *
 * 校验规则：
 * A. DeferredRegister 注册完整性（ERROR）
 * B. @Mod 入口类检查（ERROR）
 * C. BlockEntity 注册顺序（WARN）
 * D. BlockItem 注册完整性（WARN）
 * E. @ObjectHolder 注解检查（INFO/WARN）
 * F. Mixin 配置检查（用户提供 mixins.json 时，WARN）
 * G. 重复注册名检测（WARN）
 * H. DeferredRegister 自动检测
 */

import {
  detectProjectLoaders,
  javaBlobFromFiles,
  type CheckDependenciesExtras,
  type DetectedLoader,
  type ProjectLoaderDetection,
} from "../diagnostics/index.js";
import { analyzeCrash, type CrashResult } from "../crash/index.js";
import type { ActionEnvelope } from "../utils/actionable.js";
import { actionable, ActionCodes } from "../utils/actionable.js";
import {
  loadModProject,
  mergeJavaFiles,
  preferExplicit,
  resolveProjectDir,
} from "../utils/project-files.js";
import { detectMinecraftVersion } from "../utils/minecraft-version.js";
import { parseGradleProperties } from "../gradle/index.js";
import {
  datapackRecipeWarnings,
  validateFabricOrQuilt,
  validateNeoForge,
} from "./loaders.js";
import { resolveGradlePlaceholder } from "./placeholder.js";
import {
  expectedJavafmlVersion,
  loaderVersionMinimum,
  parseLoaderVersionRange,
} from "./javafml-versions.js";

export interface ValidateQuery {
  /** mods.toml 文件内容 */
  modsToml?: string;
  neoModsToml?: string;
  fabricModJson?: string;
  quiltModJson?: string;
  /** Java 源文件列表，建议包含所有注册相关类 */
  javaFiles?: Array<{ path: string; content: string }>;
  /** build.gradle 文件内容（用于 Gradle 配置诊断） */
  buildGradle?: string;
  /** gradle.properties 文件内容（用于版本信息校验） */
  gradleProperties?: string;
  /** mixins.json 文件内容（用于 Mixin 配置校验） */
  mixinsJson?: string;
  /** 模组项目根目录：扫盘填缺失正文（显式正文优先） */
  projectPath?: string;
  /** 是否同时分析 crash-reports 目录 */
  includeCrashAnalysis?: boolean;
}

export interface ValidationResult {
  status: "passed" | "failed" | "skipped";
  skipped?: boolean;
  passed: boolean | null;
  errors: string[];
  warnings: string[];
  checks: string[];
  ok?: boolean;
  action?: ActionEnvelope;
  crashAnalyses?: Array<{ path: string } & CrashResult>;
}

// ── 辅助函数 ────────────────────────────────────────────────────────────────

function extractModIdFromModsToml(modsToml: string): string | null {
  const match = modsToml.match(/modId\s*=\s*["']([^"']+)["']/);
  return match ? match[1] : null;
}

function extractModIdFromJava(content: string): string | null {
  const match = content.match(
    /public\s+static\s+final\s+String\s+MOD_ID\s*=\s*"([^"]+)"/,
  );
  return match ? match[1] : null;
}

function extractClassName(content: string): string | null {
  const match = content.match(
    /public\s+(?:(?:final|abstract|static|sealed|non-sealed)\s+)*class\s+(\w+)/,
  );
  return match ? match[1] : null;
}

function fileStem(path: string): string {
  const parts = path.split(/[/\\]/);
  const file = parts[parts.length - 1];
  return file.replace(/\.java$/i, "");
}

function normalizeBlockRef(raw: string): string {
  let s = raw.trim();
  // 上面的正则在**第一个** `)` 处收尾，所以 `X.get()` 会捕获成 `X.get(`；
  // 三种尾巴都得剥掉，否则 `get(` 会被当成 Block 名（实测第 6 轮 S8/T4 夹具抓到）。
  s = s.replace(/\(\s*\)\s*$/, "");
  s = s.replace(/\(\s*$/, "");
  s = s.replace(/\.get$/i, "");
  s = s.slice(s.lastIndexOf(".") + 1);
  return s.trim();
}

/**
 * 提取 `BlockEntityType.Builder.of(<工厂>, <Block 实参>)` 里引用的 **Block 实参**。
 * R66/S8-T3 附带核查（现读判定：确是同一类「假 warning」缺陷，一并修）：
 * 本函数此前取 `match[1]` —— 那是第一个实参「工厂 supplier」（如 `ModBlockEntities::new`），
 * 它在任何写法下都不可能等于 `BLOCKS.register("…")` 的注册名，于是**每一条** Builder.of
 * 都会出一句「引用了 'ModBlockEntities::new'，但未在同文件中找到对应的 BLOCKS.register()」。
 * 现取 `match[2]`（第二个实参 = Block 引用），并归一化掉 `.get()` 与 `ModBlocks.` 类名限定。
 */
function extractBlockNamesFromBlockEntity(
  content: string,
): Array<{ name: string; line: number }> {
  const results: Array<{ name: string; line: number }> = [];
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(
      /BlockEntityType\.Builder\.of\s*\(\s*([^,)]+)\s*,\s*([^)]+)\s*\)/,
    );
    if (match) {
      const name = normalizeBlockRef(match[2]);
      if (name) results.push({ name, line: i + 1 });
    }
  }
  return results;
}

function findBlockRegistryNames(
  content: string,
): Map<string, { line: number }> {
  const map = new Map<string, { line: number }>();
  const lines = content.split("\n");
  // 匹配 DeferredRegister 模式：BLOCKS.register("name", ...)
  const pattern =
    /(?:BLOCKS|BlockReg)\s*\.\s*register\s*\(\s*"([^"]+)"\s*,/g;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let match;
    pattern.lastIndex = 0;
    while ((match = pattern.exec(line)) !== null) {
      map.set(match[1], { line: i + 1 });
    }
  }
  return map;
}

function findItemRegistryNames(
  content: string,
): Map<string, { line: number }> {
  const map = new Map<string, { line: number }>();
  const lines = content.split("\n");
  const pattern =
    /(?:ITEMS|ItemReg)\s*\.\s*register\s*\(\s*"([^"]+)"\s*,/g;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let match;
    pattern.lastIndex = 0;
    while ((match = pattern.exec(line)) !== null) {
      map.set(match[1], { line: i + 1 });
    }
  }
  return map;
}

// ── 校验规则实现 ───────────────────────────────────────────────────────────

/**
 * A. DeferredRegister 注册完整性（ERROR）
 * 检测 DeferredRegister.create / createBlocks / createItems 字段是否挂到 modEventBus。
 * 条目注册 register("id", …) 不得计入 bus 次数。
 */
function extractDeferredRegisterFields(content: string): string[] {
  const names = new Set<string>();
  const fieldRe = /DeferredRegister(?:\s*<[^>]+>)?\s+(\w+)\s*=/g;
  let m: RegExpExecArray | null;
  while ((m = fieldRe.exec(content)) !== null) {
    names.add(m[1]);
  }
  const createRe = /(\w+)\s*=\s*DeferredRegister\.(?:create|createBlocks|createItems)\s*\(/g;
  while ((m = createRe.exec(content)) !== null) {
    names.add(m[1]);
  }
  return [...names];
}

function hasBusRegister(content: string, field: string): boolean {
  const re = new RegExp(String.raw`\b${field}\s*\.\s*register\s*\(\s*(?!["'])`);
  return re.test(content);
}

function checkDeferredRegisterIntegrity(
  javaFiles: Array<{ path: string; content: string }>,
  errors: string[],
  _warnings: string[],
): void {
  const allContent = javaFiles.map((f) => f.content).join("\n");
  const fields = extractDeferredRegisterFields(allContent);
  if (!fields.length) return;

  for (const field of fields) {
    if (hasBusRegister(allContent, field)) continue;
    const declared = javaFiles.find((f) => {
      const re = new RegExp(String.raw`DeferredRegister(?:\s*<[^>]+>)?\s+${field}\s*=`);
      return re.test(f.content) || new RegExp(String.raw`${field}\s*=\s*DeferredRegister\.`).test(f.content);
    });
    const path = declared?.path ?? javaFiles[0]?.path ?? "(unknown)";
    errors.push(
      `[${path}] DeferredRegister 字段 '${field}' 未调用 ${field}.register(modEventBus)` +
        "（或 FMLJavaModLoadingContext.get().getModEventBus()）。条目 register(\"id\", …) 不能代替挂 bus。",
    );
  }
}

function resolveModIdConstant(
  expr: string,
  javaFiles: Array<{ path: string; content: string }>,
  currentContent: string,
): string | null {
  const simple = expr.trim();
  const fromCurrent = currentContent.match(
    new RegExp(String.raw`public\s+static\s+final\s+String\s+${simple}\s*=\s*"([^"]+)"`),
  );
  if (!simple.includes(".") && fromCurrent) return fromCurrent[1];

  const dotted = simple.match(/^(\w+)\.(\w+)$/);
  if (dotted) {
    const [, className, field] = dotted;
    for (const f of javaFiles) {
      if (!new RegExp(String.raw`\bclass\s+${className}\b`).test(f.content)) continue;
      const m = f.content.match(
        new RegExp(String.raw`public\s+static\s+final\s+String\s+${field}\s*=\s*"([^"]+)"`),
      );
      if (m) return m[1];
    }
  }

  if (!simple.includes(".")) {
    for (const f of javaFiles) {
      const m = f.content.match(
        new RegExp(String.raw`public\s+static\s+final\s+String\s+${simple}\s*=\s*"([^"]+)"`),
      );
      if (m) return m[1];
    }
  }
  return null;
}

/**
 * B. @Mod 入口类检查（ERROR）
 * 检查 @Mod 注解的 modId 是否与 mods.toml 一致。常量引用无法解析时 WARN。
 */
function checkModAnnotation(
  javaFiles: Array<{ path: string; content: string }>,
  modsTomlModId: string | null,
  errors: string[],
  warnings: string[],
): void {
  if (!modsTomlModId) return;

  for (const { path, content } of javaFiles) {
    const stringMatches = content.matchAll(/@Mod\s*\(\s*"([^"]+)"\s*\)/g);
    for (const m of stringMatches) {
      const modIdInAnnotation = m[1];
      if (modIdInAnnotation !== modsTomlModId) {
        errors.push(
          `[${path}] @Mod 注解 modId='${modIdInAnnotation}' 与 mods.toml modId='${modsTomlModId}' 不一致`,
        );
      }
    }

    const constMatches = content.matchAll(/@Mod\s*\(\s*([A-Za-z_][\w.]*)\s*\)/g);
    for (const m of constMatches) {
      const expr = m[1];
      const resolved = resolveModIdConstant(expr, javaFiles, content);
      if (!resolved) {
        warnings.push(
          `[${path}] @Mod(${expr}) 无法解析常量，已跳过与 mods.toml 的硬比对`,
        );
        continue;
      }
      if (resolved !== modsTomlModId) {
        errors.push(
          `[${path}] @Mod(${expr}) 解析为 '${resolved}'，与 mods.toml modId='${modsTomlModId}' 不一致`,
        );
      }
    }
  }
}

/**
 * C. BlockEntity 注册顺序（WARN）
 * 检查 BlockEntityType.Builder.of(...) 中引用的 Block 是否已注册
 */
function checkBlockEntityReferences(
  javaFiles: Array<{ path: string; content: string }>,
  errors: string[],
  warnings: string[],
): void {
  // P2-R3-2：标准 Forge 工程把方块注册放 ModBlocks.java、BlockEntityType.Builder.of
  // 放 ModBlockEntities.java —— 注册集必须**跨全部 Java 文件**收集，否则标准分文件布局下
  // 每个 BE 都会假报「未在同文件中找到对应的 BLOCKS.register()」。
  const registeredBlocks = new Set<string>();
  const collectRegistered = (src: string): void => {
    for (const bm of src.matchAll(
      /(?:BLOCKS|BlockReg)\s*\.\s*register\s*\(\s*"([^"]+)"\s*,/g,
    )) {
      registeredBlocks.add(bm[1]);
    }
    // R66/S8-T3：按原始常量名入集，只剥**一次**尾部 `_BLOCK`；大小写各存一份：
    // Builder.of 引的是 Java 常量名，BLOCKS.register 的第一参是注册表 id（小写）。
    //   EXAMPLE_BLOCK -> EXAMPLE_BLOCK / example_block / EXAMPLE / example
    for (const rm of src.matchAll(
      /RegistryObject\s*<\s*Block\s*>\s+([A-Z_][A-Z0-9_]*)/g,
    )) {
      const name = rm[1];
      registeredBlocks.add(name);
      registeredBlocks.add(name.toLowerCase());
      const stripped = name.replace(/_BLOCK$/, "");
      if (stripped !== name) {
        registeredBlocks.add(stripped);
        registeredBlocks.add(stripped.toLowerCase());
      }
    }
  };
  for (const { content } of javaFiles) collectRegistered(content);

  for (const { path, content } of javaFiles) {
    const blockRefs = extractBlockNamesFromBlockEntity(content);
    for (const ref of blockRefs) {
      // 尝试多种匹配方式
      const refName = ref.name.trim();
      // camelCase -> snake_case（对 SCREAMING_SNAKE 恒等，只在用户把常量写成小驼峰时才多一条腿）
      const asRegName = refName
        .replace(/([A-Z])/g, "_$1")
        .toLowerCase()
        .replace(/^_/, "");

      const candidates = [refName, refName.toLowerCase(), asRegName];
      const found = candidates.some((c) => registeredBlocks.has(c));

      if (!found) {
        warnings.push(
          `[${path}:${ref.line}] BlockEntityType.Builder.of(...) 引用了 '${refName}'，但未在全部 Java 文件中找到对应的 BLOCKS.register()` +
            "（跨文件注册属正常布局，可忽略此提示）",
        );
      }
    }
  }
}

/**
 * D. BlockItem 注册完整性（WARN）
 * 检查每个 BLOCKS.register("name", ...) 是否有对应的 ITEMS.register("name", ...)
 */
function checkBlockItemIntegrity(
  javaFiles: Array<{ path: string; content: string }>,
  warnings: string[],
): void {
  // 2026-10-21 修正（审查 mcp-core F-7）：标准 Forge 工程把 BLOCKS.register 放 ModBlocks.java、
  // ITEMS.register 放 ModItems.java ⇒ 按**单文件**比对时，这种标准分文件布局下每个方块都会
  // 假报「未找到对应的 ITEMS.register(...)」。与兄弟判据 checkBlockEntityReferences（P2-R3-2）
  // 同形：item 名集合必须**跨全部 Java 文件**收集一次，再逐文件比对方块。
  const globalItemNames = new Set<string>();
  for (const { content } of javaFiles) {
    for (const [itemName] of findItemRegistryNames(content)) globalItemNames.add(itemName);
  }

  for (const { path, content } of javaFiles) {
    const blockNames = findBlockRegistryNames(content);

    for (const [blockName] of blockNames) {
      if (!globalItemNames.has(blockName)) {
        warnings.push(
          `[${path}] 方块 '${blockName}' 注册了 Block 但未找到对应的 ITEMS.register('${blockName}', ...)。` +
            "如该方块不需要物品形态（如技术性方块），可忽略此提示",
        );
      }
    }
  }
}

/**
 * E. @ObjectHolder 注解检查（INFO/WARN）
 * 检查 value 是否符合 namespace:name 格式
 */
function checkObjectHolder(
  javaFiles: Array<{ path: string; content: string }>,
  modsTomlModId: string | null,
  warnings: string[],
): void {
  const allModIds = new Set<string>();
  if (modsTomlModId) allModIds.add(modsTomlModId);

  for (const { path, content } of javaFiles) {
    const mid = extractModIdFromJava(content);
    if (mid) allModIds.add(mid);

    // 匹配 @ObjectHolder("value") 和 @ObjectHolder(value="...", registryName="...")
    const ohMatches = content.matchAll(
      /@ObjectHolder\s*(?:\(\s*"([^"]+)"\s*\)|\(\s*(?:value\s*=\s*"([^"]+)"|registryName\s*=\s*"([^"]+)")[^)]*\))/g,
    );

    for (const m of ohMatches) {
      const value = m[1] || m[2]; // @ObjectHolder("value") 或 value="..."
      const registryName = m[3]; // registryName="..." 单独出现

      if (value) {
        if (value.includes(":")) {
          const [ns, name] = value.split(":");
          if (ns && ns !== ns.toLowerCase()) {
            warnings.push(
              `[${path}] @ObjectHolder value='${value}' 的命名空间 '${ns}' 包含大写，应全小写`,
            );
          }
          if (!allModIds.has(ns)) {
            warnings.push(
              `[${path}] @ObjectHolder value='${value}' 的命名空间 '${ns}' 与已知的 modId 不匹配`,
            );
          }
        } else {
          // 无命名空间时，命名空间应为 mods.toml modId
          if (modsTomlModId) {
            warnings.push(
              `[${path}] @ObjectHolder value='${value}' 未指定命名空间，默认为 '${modsTomlModId}:${value}'，` +
              "建议显式写为 " +
                `\`@ObjectHolder("${modsTomlModId}:${value}")\` 以避免歧义`,
            );
          }
        }
      }

      if (registryName) {
        // registryName 属性是标准用法，给予正向提示而非错误
        if (registryName !== registryName.toLowerCase()) {
          warnings.push(
            `[${path}] @ObjectHolder registryName='${registryName}' 应全小写`,
          );
        }
      }
    }
  }
}

/**
 * F. Mixin 配置检查（WARN）
 * 检查 mixin 类是否在 src 中实际存在
 */
function checkMixinConfig(
  mixinsJson: string | undefined,
  javaFiles: Array<{ path: string; content: string }>,
  warnings: string[],
): void {
  if (!mixinsJson) return;

  try {
    const config = JSON.parse(mixinsJson);
    const mixinClasses = new Set<string>();

    // 收集所有 mixin 类
    for (const ref of [
      config.client,
      config.server,
      config.compat,
      config.refmap,
    ] as string[]) {
      if (Array.isArray(ref)) {
        for (const m of ref) {
          if (typeof m === "string") mixinClasses.add(m);
        }
      }
    }
    for (const key of Object.keys(config)) {
      if (Array.isArray(config[key])) {
        for (const m of config[key]) {
          if (typeof m === "string") mixinClasses.add(m);
        }
      }
    }

    // 收集所有 Java 文件中的类名（每文件全部 public class）
    const existingClasses = new Set<string>();
    for (const { path: p, content } of javaFiles) {
      for (const classMatch of content.matchAll(/public\s+class\s+(\w+)/g)) {
        existingClasses.add(classMatch[1]);
      }
    }

    const rawMixins = config.mixins as unknown;
    if (Array.isArray(rawMixins)) {
      for (const entry of rawMixins) {
        if (typeof entry === "object" && entry !== null && "mixin" in entry) {
          const target = (entry as { mixin: string; target: string }).target;
          if (target && target.startsWith(".")) {
            warnings.push(
              `mixins.json 中 target='${target}' 以 '.' 开头，应使用完整类名如 'net.minecraft.world.entity.Entity'`,
            );
          }
        }
      }
    }

    for (const mixin of mixinClasses) {
      // 提取类名（最后一个 . 后的部分）
      const className = mixin.includes(".")
        ? mixin.slice(mixin.lastIndexOf(".") + 1)
        : mixin;

      if (!existingClasses.has(className)) {
        warnings.push(
          `mixins.json 中引用了 mixin 类 '${mixin}'，但在提供的 Java 文件中未找到对应的类定义`,
        );
      }
    }
  } catch {
    warnings.push("mixins.json 格式解析失败，请检查 JSON 语法");
  }
}

/**
 * G. 重复注册名检测（WARN）
 * 扫描同一 Registry 类型中的所有 .register("name") 调用，检测同名注册
 */
function checkDuplicateRegistryNames(
  javaFiles: Array<{ path: string; content: string }>,
  warnings: string[],
): void {
  for (const { path, content } of javaFiles) {
    const blockRegs: Array<{ name: string; line: number }> = [];
    const itemRegs: Array<{ name: string; line: number }> = [];

    const lines = content.split("\n");
    const blockPattern =
      /(?:BLOCKS|BlockReg)\s*\.\s*register\s*\(\s*"([^"]+)"\s*,/g;
    const itemPattern =
      /(?:ITEMS|ItemReg)\s*\.\s*register\s*\(\s*"([^"]+)"\s*,/g;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      let match;
      blockPattern.lastIndex = 0;
      while ((match = blockPattern.exec(line)) !== null) {
        blockRegs.push({ name: match[1], line: i + 1 });
      }
      itemPattern.lastIndex = 0;
      while ((match = itemPattern.exec(line)) !== null) {
        itemRegs.push({ name: match[1], line: i + 1 });
      }
    }

    // 检测同名 Block 注册
    const seenBlock = new Map<string, number>();
    for (const reg of blockRegs) {
      if (seenBlock.has(reg.name)) {
        warnings.push(
          `[${path}:${reg.line}] Block 注册名 '${reg.name}' 与第 ${seenBlock.get(
            reg.name,
          )} 行重复，后注册的会覆盖前面的`,
        );
      } else {
        seenBlock.set(reg.name, reg.line);
      }
    }

    // 检测同名 Item 注册
    const seenItem = new Map<string, number>();
    for (const reg of itemRegs) {
      if (seenItem.has(reg.name)) {
        warnings.push(
          `[${path}:${reg.line}] Item 注册名 '${reg.name}' 与第 ${seenItem.get(
            reg.name,
          )} 行重复，后注册的会覆盖前面的`,
        );
      } else {
        seenItem.set(reg.name, reg.line);
      }
    }
  }
}

/**
 * T4g / 缺陷 #3：`loaderVersion` 的**下界**必须 ≤ 该档提供的 javafml 版本。
 *
 * 背景：Forge 的 `loaderVersion` 写的是 javafml（FML 语言提供者）版本，编号 = 该档
 * Forge 的**主版本号**（官方 MDK 每升一版 MC 抬一次）。写高了**构建期不报错**，而是
 * mod 预加载阶段 FATAL：
 *   `Mod File … needs language provider javafml:36 or above to load`
 * ⇒ mod 生命周期全废、HTTP 桥永不 ready。此前本模块只查「有没有声明 loaderVersion」，
 * 写错要到运行时才炸。
 *
 * 口径（fail-closed 但不误伤）：
 *   · 只对 `modLoader="javafml"` 生效（lowcodefml / minecraft 等不适用）；
 *   · `loaderVersion` 是 Gradle 占位符时按 gradle.properties 解析（与 modId 同口径）；
 *   · 目标 MC 版本取自 gradle.properties / build.gradle（`detectMinecraftVersion`）；
 *   · **MC 版本不在映射表里 / 范围形态解析不出来 / 下界取不到** ⇒ 只提示、**不判红**
 *     （不得把无法判定的工程判死）。
 *
 * ⚠ **提示落在哪儿**（2026-12-16 实测踩到）：
 *   · 「真异常」（占位符解析不出来 / 形态解析不出来 / 没有下界 / **MC 版本已知但不在表内**）
 *     ⇒ 进 `warnings`；
 *   · 「连目标 MC 版本都判不出来」（gradle.properties / build.gradle 里没有 minecraft_version）
 *     ⇒ **只进 `checks` 留痕，不进 `warnings`** —— 仓内既有门 `test-core.mjs` 要求
 *     「正确代码 0 error + 0 warning」，不得对判不出版本的工程加噪声；
 *   · 两种「判不出来」都**不判红**。
 */
function checkLoaderVersionJavafml(
  modsToml: string,
  mcVersion: string | undefined,
  gradleProperties: string | undefined,
  errors: string[],
  warnings: string[],
): string | undefined {
  const modLoader =
    modsToml.match(/modLoader\s*=\s*["']([^"']+)["']/)?.[1] ?? null;
  if (modLoader !== "javafml") return undefined; // 非 javafml 加载器不适用本判据

  const declaredRaw = modsToml.match(
    /loaderVersion\s*=\s*["']([^"']+)["']/,
  )?.[1];
  if (!declaredRaw) return undefined; // 缺声明已由既有 error 覆盖

  const declared = declaredRaw.trim();
  const ph = resolveGradlePlaceholder(declared, gradleProperties);
  if (!ph.resolved) {
    warnings.push(
      `mods.toml loaderVersion='${declared}' 是 Gradle 占位符，gradle.properties 未提供同名属性，跳过 javafml 版本匹配校验`,
    );
    return "loaderVersion ↔ javafml 版本匹配（跳过：loaderVersion 占位符未解析）";
  }

  const range = parseLoaderVersionRange(ph.value);
  if (!range) {
    warnings.push(
      `mods.toml loaderVersion='${ph.value}' 形态无法解析（不是 [x,) / [x,y) 这类版本范围），跳过 javafml 版本匹配校验`,
    );
    return "loaderVersion ↔ javafml 版本匹配（跳过：loaderVersion 形态无法解析）";
  }
  const minimum = loaderVersionMinimum(range);
  if (minimum === null) {
    warnings.push(
      `mods.toml loaderVersion='${ph.value}' 没有下界，无法判定所需 javafml 版本，跳过 javafml 版本匹配校验`,
    );
    return "loaderVersion ↔ javafml 版本匹配（跳过：loaderVersion 没有下界）";
  }

  const mc = String(mcVersion ?? "").trim();
  const expected = expectedJavafmlVersion(mc);
  if (expected === null) {
    if (mc && mc !== "unknown") {
      // 知道目标版本、但映射表里没有它 ⇒ 真缺口：提示（**不判红**）。
      warnings.push(
        `目标 MC 版本 '${mc}' 不在 javafml 版本表内，无法判定该档 javafml 版本 ⇒ 跳过 loaderVersion 匹配校验（不判红）`,
      );
      return `loaderVersion ↔ javafml 版本匹配（跳过：MC ${mc} 不在 javafml 版本表内）`;
    }
    // 连目标版本都判不出来 ⇒ 只在 checks 留痕，不给「代码正确」的工程加 warning 噪声。
    return "loaderVersion ↔ javafml 版本匹配（跳过：未能判定目标 MC 版本）";
  }

  if (minimum > expected) {
    errors.push(
      `mods.toml loaderVersion='${ph.value}'（下界 ${minimum}）高于目标 MC ${mc} 提供的 javafml ${expected} ⇒ mod 预加载阶段即 FATAL（needs language provider javafml:${minimum} or above to load）；该档（MC ${mc}）应有的 javafml 版本是 ${expected}（loaderVersion 下界应 ≤ ${expected}），现为 ${minimum}`,
    );
  }
  return `loaderVersion ↔ javafml 版本匹配（已比对：MC ${mc} → javafml ${expected}）`;
}

/**
 * 通用 mods.toml 检查（原有逻辑增强）
 */
function checkModsToml(
  modsToml: string | undefined,
  errors: string[],
  warnings: string[],
  gradleProperties?: string,
  mcVersion?: string,
): { modId: string | null; note?: string } {
  if (!modsToml) return { modId: null };

  const checks: string[] = [];

  if (!/modLoader\s*=\s*["']javafml["']/.test(modsToml)) {
    errors.push("mods.toml 必须声明 modLoader=\"javafml\"");
  }
  if (!/loaderVersion\s*=/.test(modsToml)) {
    errors.push("mods.toml 必须包含 loaderVersion 声明");
  }
  if (!/\[\[\s*mods\s*\]\]/.test(modsToml)) {
    errors.push("mods.toml 必须包含 [[mods]] 表");
  }
  if (!/\bmodId\s*=/.test(modsToml)) {
    errors.push("[[mods]] 表必须包含 modId 字段");
  }
  if (!/\bversion\s*=/.test(modsToml)) {
    errors.push("[[mods]] 表必须包含 version 字段");
  }

  // W4-3：官方 Forge MDK / 本仓 scaffold 的 mods.toml 写 modId="${mod_id}"（Gradle 占位符，
  // 构建期由 processResources 用 gradle.properties 同名属性展开）。能解析出属性值时按
  // 解析值校验（随后续 @Mod / MOD_ID 交叉核对也更准）；解析不到时降级为 warning。
  const rawModId = extractModIdFromModsToml(modsToml);
  let modId: string | null = null;
  if (rawModId) {
    const ph = resolveGradlePlaceholder(rawModId, gradleProperties);
    if (!ph.resolved) {
      warnings.push(`mods.toml modId='${rawModId}' 是 Gradle 占位符，gradle.properties 未提供同名属性，跳过 modId 规则校验`);
    } else {
      modId = ph.value;
      if (!/^[a-z][a-z0-9_]*$/.test(modId)) {
        errors.push(`mods.toml modId='${modId}' 必须全小写、只能含字母/数字/下划线`);
      }
      if (modId.includes("-")) {
        errors.push(`mods.toml modId='${modId}' 不能含横杠（-），用下划线替代`);
      }
    }
  }

  // T4g / #3：loaderVersion 的下界 vs 该档 javafml 版本（写高 ⇒ 预加载 FATAL）。
  // 返回值带一条 note（进 checks，说明这腿比了/为什么跳过）。
  const loaderNote = checkLoaderVersionJavafml(
    modsToml,
    mcVersion,
    gradleProperties,
    errors,
    warnings,
  );

  return { modId, note: loaderNote };
}

const SKIPPED_LOADERS = new Set<DetectedLoader>([
  "liteloader",
  "liteloader_forge",
  "rift",
  "modloader",
  "bedrock",
  "unknown",
]);

function warningForSkippedLoader(loader: DetectedLoader): string {
  switch (loader) {
    case "liteloader":
    case "liteloader_forge":
      return 'validate_project 不覆盖 LiteLoader。请改用 search_docs({platform:"liteloader"})。';
    case "rift":
      return 'validate_project 不覆盖 Rift。请改用 search_docs({platform:"rift"})。';
    case "modloader":
      return "validate_project 不覆盖 Risugami's ModLoader。请改用 search_docs({platform:\"modloader\"})。";
    case "bedrock":
      return "validate_project 不是基岩校验器。请改用 validate_addon_manifest / search_bedrock_docs。";
    case "unknown":
      return "未能判定加载器，validate_project 未跑检查。请指定平台后改用对应文档/校验工具，禁止当 Forge。";
    default:
      return "validate_project 不覆盖该加载器。请改用对应平台的文档/校验工具。";
  }
}

/**
 * 判断单份内容是否形态上确为基岩 add-on manifest。
 *
 * 必须同时满足：以 `{` 开头、不含 Java 源码特征（class/package/import 声明）、
 * 可 JSON 解析、`format_version` 为数字或字符串、`modules` 为数组。
 *
 * 注意：不要在拼接后的 javaBlob 上做 JSON.parse——`javaBlobFromFiles` 会把
 * `路径\n内容` 逐文件拼接，整体永远不是合法 JSON。必须逐文件判定。
 */
function isAddonManifestContent(content: unknown): boolean {
  const t = String(content ?? "").trim();
  if (!t.startsWith("{")) return false;
  if (/\b(class|package|import)\s+[\w.]+/.test(t)) return false;
  try {
    const j = JSON.parse(t) as Record<string, unknown>;
    const fv = j.format_version;
    if (typeof fv !== "number" && typeof fv !== "string") return false;
    return Array.isArray(j.modules);
  } catch {
    return false;
  }
}

/**
 * 是否存在「路径是 manifest.json 且内容形态符合基岩 manifest」的源文件。
 * 这是唯一可靠的采信依据——光凭内容里出现两个带引号的 key 会误判 Java 工程。
 */
function filesLookLikeAddonManifest(files?: Array<{ path: string; content: string }>): boolean {
  for (const f of files ?? []) {
    const p = String(f?.path ?? "").replace(/\\/g, "/");
    if (!/(^|\/)manifest\.json$/i.test(p)) continue;
    if (isAddonManifestContent(f?.content)) return true;
  }
  return false;
}

/** 用已有输入调 detectProjectLoaders（含 Java 补强），与 detect_mod_project 共用判定。 */
function detectValidateProject(query: ValidateQuery): ProjectLoaderDetection {
  const gradle = query.buildGradle ?? "";
  const extras: CheckDependenciesExtras = {};
  if (query.quiltModJson) extras.quiltModJson = query.quiltModJson;
  const javaBlob = javaBlobFromFiles(query.javaFiles);
  if (/"format_version"/.test(javaBlob) && /"modules"/.test(javaBlob)) {
    // 与 F-E204（quilt_loader）同款陷阱：Java 源码里的 `"format_version"` / `"modules"`
    // 字符串常量或注释不得劫持平台判定。仅当某个源文件本身就是 manifest.json
    // 且内容形态确为基岩 manifest 时才采信（逐文件判定，见 looksLikeAddonManifest）。
    if (filesLookLikeAddonManifest(query.javaFiles)) {
      extras.addonManifest = javaBlob;
    }
  }
  if (/quilt_loader/.test(javaBlob)) {
    // F-E204：Java 源里的 "quilt_loader" 字符串（跨平台兼容探测、注释）不得劫持 loader 判定——
    // 仅当内容像 quilt.mod.json 元数据（JSON + schema_version）或文件路径就是 quilt.mod.json 时才采信
    const looksLikeQuiltJson = /^\s*\{/.test(javaBlob.trim()) && /"schema_version"/.test(javaBlob);
    const fromQuiltModJsonFile = (query.javaFiles ?? []).some((f) =>
      String(f.path ?? "").replace(/\\/g, "/").endsWith("quilt.mod.json"),
    );
    if (looksLikeQuiltJson || fromQuiltModJsonFile) {
      extras.quiltModJson = extras.quiltModJson ?? javaBlob;
    }
  }
  if (/\bLiteMod\b|litemod\.json/i.test(javaBlob)) {
    extras.litemodJson = javaBlob;
  }
  if (/RiftLoader|riftmod\.json|rift\.mod\.json/i.test(javaBlob)) {
    extras.riftmodJson = javaBlob;
  }
  const extraText = `${query.modsToml ?? ""}\n${query.gradleProperties ?? ""}`;
  if (/"format_version"/.test(extraText) && /"modules"/.test(extraText)) {
    extras.addonManifest = extras.addonManifest ?? extraText;
  }
  return detectProjectLoaders({
    buildGradle: gradle,
    modsToml: query.modsToml,
    fabricModJson: query.fabricModJson,
    neoModsToml: query.neoModsToml,
    extras,
    javaBlob,
  });
}

export function detectValidateLoader(query: ValidateQuery): DetectedLoader {
  return detectValidateProject(query).primary;
}

// ── 主函数 ────────────────────────────────────────────────────────────────

function fillValidateQuery(
  query: ValidateQuery,
): { query: ValidateQuery; javaWarning?: string; crashReportsWarning?: string; crashReports: Array<{ path: string; content: string }> } | { error: ValidationResult } {
  if (!query.projectPath) return { query, crashReports: [] };
  const resolved = resolveProjectDir(query.projectPath);
  if (!resolved.ok) {
    return {
      error: {
        status: "failed",
        passed: false,
        ok: false,
        errors: [resolved.action.message],
        warnings: [],
        checks: [],
        action: resolved.action,
      },
    };
  }
  const loaded = loadModProject(resolved.root);
  if (loaded.javaWarning) {
    process.stderr.write(`${loaded.javaWarning}\n`);
  }
  if (loaded.crashReportsWarning) {
    process.stderr.write(`${loaded.crashReportsWarning}\n`);
  }
  return {
    query: {
      ...query,
      modsToml: preferExplicit(query.modsToml, loaded.modsToml),
      neoModsToml: preferExplicit(query.neoModsToml, loaded.neoModsToml),
      fabricModJson: preferExplicit(query.fabricModJson, loaded.fabricModJson),
      quiltModJson: preferExplicit(query.quiltModJson, loaded.quiltModJson),
      buildGradle: preferExplicit(query.buildGradle, loaded.buildGradle),
      gradleProperties: preferExplicit(query.gradleProperties, loaded.gradleProperties),
      mixinsJson: preferExplicit(query.mixinsJson, loaded.mixinsJson),
      javaFiles: mergeJavaFiles(query.javaFiles, loaded.javaFiles),
    },
    javaWarning: loaded.javaWarning,
    crashReportsWarning: loaded.crashReportsWarning,
    crashReports: loaded.crashReports,
  };
}

export function validateProject(query: ValidateQuery): ValidationResult {
  const filled = fillValidateQuery(query);
  if ("error" in filled) return filled.error;
  const javaWarning = filled.javaWarning;
  const crashReportsWarning = filled.crashReportsWarning;
  const crashReports = filled.crashReports;
  const {
    modsToml,
    javaFiles = [],
    gradleProperties,
    buildGradle,
    mixinsJson,
    includeCrashAnalysis,
  } = filled.query;
  query = filled.query;

  const detectedLoaders = detectValidateProject(query);
  const loader = detectedLoaders.primary;
  const recipeWarnings = datapackRecipeWarnings(query.projectPath);
  const hybridLiteForge =
    detectedLoaders.loaders.includes("liteloader") &&
    detectedLoaders.loaders.includes("forge") &&
    loader !== "liteloader_forge";
  if (hybridLiteForge) {
    const warnings = [
      "同时存在 LiteLoader 与 Forge 元数据，但未检测到 apply plugin: 'net.minecraftforge.gradle.liteloader'。validate_project 未跑 Forge 检查；请向用户确认平台（PICK_PLATFORM）。",
    ];
    if (javaWarning) warnings.push(javaWarning);
    if (crashReportsWarning) warnings.push(crashReportsWarning);
    return {
      status: "skipped",
      skipped: true,
      passed: null,
      ok: true,
      errors: [],
      warnings,
      checks: ["loader 识别（混合工程，未跑校验）"],
      action: actionable(
        ActionCodes.PICK_PLATFORM,
        "请先看 status/skipped，不要只看 passed；这不是项目损坏，而是本工具未跑检查。" + warnings[0],
        [
          "向用户列出 loaders[] 并询问 platform",
          '混合工程需 apply plugin: \'net.minecraftforge.gradle.liteloader\'',
        ],
        ["search_docs", "detect_mod_project"],
      ),
    };
  }
  if (loader === "fabric" || loader === "quilt") {
    const r = validateFabricOrQuilt(query, loader);
    if (crashReportsWarning) r.warnings.unshift(crashReportsWarning);
    if (javaWarning) r.warnings.unshift(javaWarning);
    r.warnings.push(...recipeWarnings);
    return r;
  }
  if (loader === "neoforge") {
    const r = validateNeoForge(query);
    // C14：@Mod-id 与元数据一致性对 NeoForge 同样成立 —— 下方 `loader === "forge"` 的增强校验门
    // 对 neo 路径永远不可达（这里已 early return），此前该不变量在 neo 工程上完全没有校验。
    // W4-3：toml 里 modId="${mod_id}" 时先用 gradle.properties 解析再交叉核对；
    // 解析不到则传 null 跳过注解核对（validateNeoForge 内部已就同一 id 报过占位符 warning）。
    const neoRawModId = extractModIdFromModsToml(query.neoModsToml ?? query.modsToml ?? "");
    const neoResolution = neoRawModId ? resolveGradlePlaceholder(neoRawModId, query.gradleProperties) : null;
    const neoTomlModId = neoResolution?.resolved ? neoResolution.value : null;
    checkModAnnotation(javaFiles, neoTomlModId, r.errors, r.warnings);
    if (r.errors.length > 0) {
      // 复刻 loaders.ts finish() 的判定：push 过 error 后 status/passed/ok 必须同步，否则会「有错却 passed」。
      r.passed = false;
      r.ok = false;
      r.status = "failed";
    }
    if (crashReportsWarning) r.warnings.unshift(crashReportsWarning);
    if (javaWarning) r.warnings.unshift(javaWarning);
    r.warnings.push(...recipeWarnings);
    return r;
  }
  if (SKIPPED_LOADERS.has(loader)) {
    const warnings = [warningForSkippedLoader(loader)];
    if (javaWarning) warnings.push(javaWarning);
    if (crashReportsWarning) warnings.push(crashReportsWarning);
    return {
      status: "skipped",
      skipped: true,
      passed: null,
      ok: true,
      errors: [],
      warnings,
      checks: ["loader 识别（未跑校验）"],
      action: actionable(
        ActionCodes.WRONG_TOOL,
        "请先看 status/skipped，不要只看 passed；这不是项目损坏，而是本工具未跑检查。" +
          warningForSkippedLoader(loader),
        [
          "改用对应平台文档或校验工具（search_docs / validate_addon_manifest）",
        ],
        ["search_docs", "validate_addon_manifest"],
      ),
    };
  }

  const errors: string[] = [];
  const warnings: string[] = [];
  if (javaWarning) warnings.push(javaWarning);
  if (crashReportsWarning) warnings.push(crashReportsWarning);
  const checks: string[] = [
    "mods.toml 语法",
    "mod ID 一致性",
    "Registry 命名",
    "DeferredRegister 注册完整性",
    "@Mod 注解",
    "BlockEntity 注册顺序",
    "BlockItem 注册完整性",
    "@ObjectHolder 注解",
    "Mixin 配置",
    "重复注册名检测",
  ];

  // 1. mods.toml 基础检查，提取 modId（W4-3：占位符经 gradle.properties 解析）
  // T4g / #3：目标 MC 版本（gradle.properties / build.gradle）——loaderVersion 与该档
  // javafml 版本的匹配校验要用它；判不出来时该校验只提示、不判红。
  const targetMcVersion = detectMinecraftVersion({ gradleProperties, buildGradle });
  const tomlCheck = checkModsToml(
    modsToml,
    errors,
    warnings,
    gradleProperties,
    targetMcVersion,
  );
  const modsTomlModId = tomlCheck.modId;
  if (tomlCheck.note) checks.push(tomlCheck.note);
  // F-E203：Forge 工程缺 META-INF/mods.toml 是必然加载失败的坏工程，不得静默 passed。
  // 仅在 projectPath 加载路径（真工程）下报 error；纯内联 javaFiles 查询（无 projectPath 且未传 modsToml）
  // 保持无告警以兼容片段校验。
  if (!modsToml && loader === "forge" && query.projectPath) {
    errors.push(
      "Forge 工程缺少 src/main/resources/META-INF/mods.toml（游戏加载必然失败；@Mod 一致性等检查已跳过）",
    );
  }

  // 2. gradle.properties modId 提取（优先级低于 mods.toml）
  let gradleModId: string | null = null;
  if (gradleProperties) {
    gradleModId = parseGradleProperties(gradleProperties).mod_id || null;
    if (gradleModId && modsTomlModId && gradleModId !== modsTomlModId) {
      warnings.push(
        `gradle.properties 中 mod_id='${gradleModId}' 与 mods.toml modId='${modsTomlModId}' 不一致，以 mods.toml 为准`,
      );
    }
  }

  // 3. Java 文件基础检查（原有逻辑）
  for (const { path, content } of javaFiles) {
    // 多个 MOD_ID 声明
    const modIdMatches = content.match(
      /public\s+static\s+final\s+String\s+MOD_ID\s*=\s*"([^"]+)"/g,
    );
    if (modIdMatches && modIdMatches.length > 1) {
      errors.push(`[${path}] 发现多个 MOD_ID 声明`);
    }

    // RegistryObject 命名（全大写检查）
    // P3-R3-S1：捕获组此前已强制 `[A-Z][A-Z0-9_]+`，下面的 `!/^[A-Z][A-Z0-9_]+$/.test(m[1])` 恒假、
    // 「应使用全大写下划线命名」warning 永不可达。放宽捕获为 `\w+`，让体内大小写检查真正生效。
    const registryMatches = content.matchAll(
      /RegistryObject<[^>]+>\s+(\w+)\s*=/g,
    );
    for (const m of registryMatches) {
      if (!/^[A-Z][A-Z0-9_]+$/.test(m[1])) {
        warnings.push(
          `[${path}] RegistryObject '${m[1]}' 应使用全大写下划线命名（如 EXAMPLE_ITEM）`,
        );
      }
    }

    // RegistryObject 缺少 static/final
    // 两阶段方案：1. 提取包含 RegistryObject 的声明行；2. 分析修饰符和变量名
    // 支持嵌套泛型：<Supplier<Block>>，通过 [^<>]+(?:<[^<>]+>)* 匹配
    // S8/T4 夹具抓到同族假 warning（2026-09-22 第 6 轮）：修饰符那组此前写成
    // `((?:static|final)\s+)*` —— 捕获组只保留**最后一次**迭代，所以标准写法
    // `public static final RegistryObject<Block> X` 里 modifiers 只剩 "final "，
    // `/\bstatic\b/` 恒假 ⇒ 每一条正确的 `static final` 声明都被判「缺少 static 修饰符」。
    // 改成把整段修饰符序列一次捕获进组 2（`(?:static\s+|final\s+)*`），两条腿才同时成立。
    const roDeclPattern =
      /((?:private|public|protected)\s+)?((?:static\s+|final\s+)*)(RegistryObject\s*<[^<>]+(?:<[^<>]+>)*>\s+([A-Z_][A-Z0-9_]*))/gm;
    let rm;
    let roCount = 0;
    while ((rm = roDeclPattern.exec(content)) !== null) {
      if (++roCount > 5000) break; // 防呆上限（审计 B21 二次复杂度在超大输入下的停顿缓解）
      const [full, visibility, modifiers, , name] = rm;
      const hasStatic = /\bstatic\b/.test(modifiers ?? "");
      const hasFinal = /\bfinal\b/.test(modifiers ?? "");
      // 接口中的字段默认 static，不警告
      const isInterfaceField = /\binterface\b/.test(
        content.substring(Math.max(0, rm.index - 200), rm.index)
      );
      if (!hasStatic && !isInterfaceField) {
        warnings.push(
          `[${path}] RegistryObject '${name}' 缺少 static 修饰符`,
        );
      }
      if (!hasFinal) {
        warnings.push(
          `[${path}] RegistryObject '${name}' 缺少 final 修饰符`,
        );
      }
    }

    // Registry 名称检查（全小写）
    const regNamePattern =
      /(?:BLOCKS|ITEMS|ENTITIES|BlockReg|ItemReg|EntityReg)\s*\.\s*register\s*\(\s*"([^"]+)"\s*,/g;
    let rnm;
    while ((rnm = regNamePattern.exec(content)) !== null) {
      const name = rnm[1];
      if (!/^[a-z][a-z0-9_]*$/.test(name)) {
        errors.push(
          `[${path}] Registry 名称 '${name}' 必须全小写、下划线分隔`,
        );
      }
      if (name.includes("-")) {
        errors.push(
          `[${path}] Registry 名称 '${name}' 包含横杠（-），改为下划线（_）`,
        );
      }
    }

    // 类名与文件名一致性
    const declaredClass = extractClassName(content);
    const expectedClass = fileStem(path);
    if (declaredClass && declaredClass !== expectedClass) {
      errors.push(
        `[${path}] 文件名 '${expectedClass}.java' 与类名 '${declaredClass}' 不匹配`,
      );
    }

    // MOD_ID 与 mods.toml 不一致
    const javaModId = extractModIdFromJava(content);
    if (javaModId && modsTomlModId && javaModId !== modsTomlModId) {
      warnings.push(
        `[${path}] MOD_ID='${javaModId}' 与 mods.toml modId='${modsTomlModId}' 不一致`,
      );
    }
  }

  // 4. 增强校验规则（仅 Forge 路径；Fabric/Quilt/Neo 已在上方 early return）
  if (loader === "forge") {
    checkDeferredRegisterIntegrity(javaFiles, errors, warnings);
    checkModAnnotation(javaFiles, modsTomlModId, errors, warnings);
    checkBlockEntityReferences(javaFiles, errors, warnings);
    checkBlockItemIntegrity(javaFiles, warnings);
    checkObjectHolder(javaFiles, modsTomlModId, warnings);
    checkMixinConfig(mixinsJson, javaFiles, warnings);
    checkDuplicateRegistryNames(javaFiles, warnings);
  }
  warnings.push(...recipeWarnings);

  let crashAnalyses: ValidationResult["crashAnalyses"];
  if (includeCrashAnalysis && crashReports.length > 0) {
    const crashVersion = detectMinecraftVersion({
      gradleProperties: query.gradleProperties,
      buildGradle: query.buildGradle,
    });
    crashAnalyses = crashReports.map((c) => ({
      path: c.path,
      ...analyzeCrash({
        crashReport: c.content,
        ...(crashVersion !== "unknown" ? { version: crashVersion } : {}),
      }),
    }));
  }

  const passed = errors.length === 0;
  return {
    status: passed ? "passed" : "failed",
    passed,
    ok: passed,
    errors,
    warnings,
    checks,
    ...(crashAnalyses ? { crashAnalyses } : {}),
  };
}
