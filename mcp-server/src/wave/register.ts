/**
 * Wave B/C/D MCP tool, prompt, and resource registration.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import * as z from "zod";
import { queryRegistry } from "../registry/index.js";
import { mixinAnalyze } from "../mixin/index.js";
import { auditResources } from "../audit-resources/index.js";
import { validateDatapackJson } from "../datapack/index.js";
import {
  generateModel,
  generateLang,
  generateNetworkPacket,
  NETWORK_PACKET_PLATFORMS,
  generateNetworkPacketDescription,
  generateCapability,
  generateConfig,
  generateEntityRenderer,
  generateWorldgen,
} from "../generators/index.js";
import { maybeWriteGeneratorResult } from "../generators/write-helper.js";
import { generatePlaytestDriver } from "../generators/playtest-driver.js";
import { renderLegacyGui125Pilot } from "../generators/playtest-legacy-gui125.js";
import { compilePlaytestSteps } from "../playtest-steps/index.js";
import { getGuiCoverage } from "../playtest-steps/gui-coverage.js";
import { getLiveCoverage } from "../playtest-live/coverage.js";
import { playtestLive } from "../playtest-live/index.js";
import { analyzeBuildLog, analyzeBuildLogSchema } from "../build-log/index.js";
import { analyzeLog, getMigrationGuide, checkDependencies } from "../diagnostics/index.js";
import { resolveLibSkills, resolveLibSkillsSchema, RESOLVE_LIB_SKILLS_DESCRIPTION } from "../lib-skills/index.js";
import { getWorkflowTemplate, listKnowledgePackNames, listKnowledgeResources, readKnowledgeResource } from "../prompts/index.js";
import { WORKFLOW_TEMPLATES } from "../prompts/templates.js";
import { mcSkillUpdate } from "../update/index.js";
import { localizeMod } from "../localize/index.js";
import { lookupObfuscated } from "../mappings/index.js";
import { validateAtHandler, validateAwHandler } from "../mixin/index.js";
import { downloadOfficialMdk } from "../mdk/index.js";
import {
  getMinecraftSourceHandler,
  analyzeModJarHandler,
  decompileModJarHandler,
  searchModCodeHandler,
} from "../decompile/index.js";
import {
  queryLoaderApi,
  searchLoaderApi,
  ingestLoaderApi,
  LOADER_API_SEARCH_DEFAULT_LIMIT,
  LOADER_API_SEARCH_LIMIT_MAX,
} from "../loader-api/index.js";
import { PACK_PLATFORMS } from "../platform-pack/catalog.js";
import { detectModProject } from "../platform-pack/detect.js";
import { activatePlatformPack } from "../platform-pack/index.js";
import { checkPublishReady } from "../publish/index.js";
import { inspectRuntime } from "../runtime-inspect/index.js";
import { inspectPlaytestEvidence } from "../playtest-evidence/index.js";
import { playtestIntent } from "../playtest-intent/index.js";
import { callPlaytestBridge } from "../playtest-bridge/index.js";
import { inspectPlaytestMulti } from "../playtest-multi/index.js";
import { generatePaperPlugin } from "../generators/paper-plugin.js";
import { generatePlaytestServerDriver } from "../generators/playtest-server-driver.js";

// ── Wave 工具 inputSchema（导出供 CLI list-tools / schema 驱动解析复用）────────
export const queryRegistrySchema = z.object({
  query: z.string().describe("资源 ID 或子串，如 stone、minecraft:diamond"),
  registry: z.string().optional().describe("限定注册表名，如 blocks、items"),
  version: z.string().optional().describe("MC 版本，强烈建议传入精确版本，禁止默认 1.20.1"),
  limit: z
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .describe(
      "最多回几条（按相关性排序后取前 N），默认 25，上界 200。" +
        "**上界是面拒不是档位**：超过 200 不会被截到 200，而是整条查询被 schema 拒（`errorKind:\"validation\"` + `fieldErrors[].code=TOO_BIG`）。" +
        "想知道池有多大看响应里的 `totalMatches` 与 `truncated`，别靠抬上界一次拿全 —— 用 `registry=` 收窄更省。" +
        "此前无 int/无下界/无上界：limit=0 会把「池里有 N 条」报成 found:false（假否定），" +
        "负数走 slice(0,负) 反而比默认档多回，小数被静默截 —— 现在一律在入口拒绝。",
    ),
});
export const mixinAnalyzeSchema = z.object({
  javaFiles: z
    .array(z.object({ path: z.string(), content: z.string() }))
    .optional(),
  mixinsJson: z.string().optional(),
  version: z.string().optional().describe("MC 版本，强烈建议传入精确版本，禁止默认 1.20.1"),
  deep: z
    .boolean()
    .optional()
    .describe("true 时基于已缓存 remapped 客户端 jar 做字节码级校验（默认 false；jar 未缓存返回 CACHE_MISS 引导，不自动下载）"),
  jarPath: z
    .string()
    .optional()
    .describe("客户端 jar 绝对路径（deep:true 时优先于缓存扫描）"),
  projectPath: z.string().optional().describe("模组项目根：扫 mixin 相关 java 与 mixins.json（显式正文优先）"),
});
export const auditResourcesSchema = z.object({
  resourceRoot: z
    .string()
    .optional()
    .describe("assets 根目录，如 src/main/resources/assets/<modid>（与 projectPath 二选一）"),
  projectPath: z
    .string()
    .optional()
    .describe("模组工程根：从 fabric.mod.json / mods.toml 推 assets/<modid>"),
  modId: z.string().optional(),
});

/** generate_* 可选写盘字段（默认仍只吐文本） */
const generateWriteFields = {
  write: z.boolean().optional().describe("默认 false。true 时写入 projectPath（须 confirmed + MC_SKILL_ALLOW_WRITE=1 + MC_SKILL_PROJECT_ROOT；projectPath 不能替代后者）"),
  confirmed: z.boolean().optional().describe("write=true 时必填 true"),
  projectPath: z.string().optional().describe("写入目标工程根（须在 MC_SKILL_PROJECT_ROOT 内）"),
};
export const validateDatapackJsonSchema = z.object({
  jsonContent: z.string(),
  kind: z.enum(["recipe", "loot_table", "advancement", "tag"]),
  version: z.string().optional().describe("MC 版本，强烈建议传入精确版本，禁止默认 1.20.1"),
  packFormat: z
    .union([z.number(), z.array(z.number()).length(2)])
    .optional()
    .describe("可选 pack.mcmeta pack_format（正整数或 1.21.9+ [主,次] 数组）"),
});
export const getWorkflowTemplateSchema = z.object({
  name: z.enum([
    "mc-new-block",
    "mc-new-entity",
    "mc-new-gui",
    "mc-crash-triage",
    "mc-port-mod",
    "mc-build-mod",
    "mc-ingame-iterate",
    "mc-ingame-playtest",
    "mc-localize-mod",
    "mc-decompile-mod",
    "mc-new-item",
    "mc-new-blockentity",
    "mc-mixin",
    "mc-worldgen",
    "mc-config",
    "mc-gametest",
    "mc-publish",
    "mc-setup-env",
    "mc-networking",
    "mc-capability",
    "mc-recipe-data",
    "mc-audio-vfx",
    "mc-commands",
    "mc-dimension-structure",
    "mc-access",
    "mc-bedrock-addon",
    "mc-fluid",
    "mc-enchant-potion",
    "mc-energy",
    "mc-creative-tags",
    "mc-kotlin",
    "mc-jei",
    "mc-ci-publish-extra",
    "mc-full-mod",
    "mc-villager",
    "mc-multiblock",
    "mc-ai",
    "mc-datapack-standalone",
    "mc-resourcepack-standalone",
    "mc-rendering",
    "mc-profiling",
    "mc-save-migration",
    "mc-server-multiplayer-test",
    "mc-combat-attribute",
    "mc-multi-loader",
    "mc-modpack",
    "mc-events-forge",
    "mc-events-neoforge",
    "mc-events-fabric",
    "mc-grill",
    "mc-handoff",
    "mc-router",
    "mc-review",
    "mc-spec",
    "mc-retro",
    "mc-breakdown",
    "mc-wizard",
    "mc-research",
    "mc-glossary",
    "mc-waitwhat",
    "mc-prototype",
    "mc-new-model",
  ]),
});
// ── 游玩自测（playtest）工具面：schema + 描述常量（registerTool 与 waveToolSchemas 共用同串）──
export const generatePlaytestDriverSchema = z.object({
  liveCoverageOnly: z.boolean().optional().describe("List exact near-live movement and local-frame coverage separately; never launches a client."),
  legacyGuiPilot: z.object({
    roundId: z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/),
    slot: z.number().int().min(0).max(255),
    itemId: z.number().int().min(1).max(32767),
    damage: z.number().int().min(0).max(32767),
    slotDelta: z.number().int().min(-64).max(-1),
    inventoryDelta: z.number().int().min(1).max(64),
  }).strict().optional().describe("仅 ModLoader 1.2.5 独立编译验证的数字 ID+damage GUI 试点，只生成文本，不是已支持的普通 Playtest"),
  guiCoverageOnly: z.boolean().optional().describe("只读列出 Java 客户端 GUI 业务断言的准确版本覆盖，不运行"),
  liveSessionId: z.string().optional().describe("Dedicated local near-live client session UUID. Check liveCoverageOnly for exact source/compiled/observed capabilities, and start the isolated JVM explicitly."),
  platform: z
    .enum(["forge", "neoforge", "fabric", "quilt", "liteloader", "rift", "modloader"])
    .describe("目标加载器（必填）；须与 generators/playtest-driver.ts 的 PLAYTEST_PLATFORMS 同集"),
  version: z.string().min(1).describe("精确 Minecraft 版本，必填，禁止默认 1.20.1"),
  modId: z.string().optional().describe("被测模组 id（缺省 examplemod）"),
  driverMode: z
    .enum(["external_bridge", "in_jvm_player_agent", "temporary_client_tick_driver"])
    .optional()
    .describe(
      "默认 external_bridge（桥驱动动作序列）。`temporary_client_tick_driver` / `in_jvm_player_agent` 在 `PLAYTEST_VERIFIED_TIER` 列出的档出**真 driver / 真执行器**" +
        "（唯一真源、正文不数档：含 `fabric`/`neoforge` 的 `26.1`/`26.1.1`/`26.1.2`/`26.2`/`26.3` 等；以生成器数组现读为准），表外档才只出结构壳（`TODO(未核实)`）",
    ),
  capabilityProfile: z.enum(["strict_survival", "operator", "creative"]).optional().describe("默认 strict_survival（fail-closed）"),
  goal: z.string().optional().describe("本次游玩测试目标（一句话）"),
  expectItem: z.string().optional().describe("driverMode=temporary_client_tick_driver 且本档签名已核实时的期望物品 id（如 examplemod:playtest_token）；缺省留占位（编译前须替换）"),
  enterWorld: z.string().optional().describe("自动进世界的本地存档目录名（如 playtest_demo）；缺省不进世界（由人或桥进入）。实测：Loom 的 --quickPlaySingleplayer programArgs 不生效，故用 IntegratedServerLoader.start"),
  scenario: z.enum(["smoke", "village"]).optional().describe("内置剧本：smoke（移动/破坏/GUI/背包 冒烟，默认）| village（找村庄：定位→键盘飞过去→扫描→断言→截图）"),
  preflightOnly: z.boolean().optional().describe("只验证和编译显式 plan，不生成、不写文件、不运行游戏"),
  plan: z.array(z.string()).optional().describe("自定义动作序列（DSL，每行一步，如 \"goto parsed tol=24 fly=1\"）；给了就覆盖 scenario。语法见生成物 README / plan.json"),
  budgetTicks: z.number().int().min(200).optional().describe("硬预算（tick，20/s）；缺省 smoke=3600 / village=24000；超预算 fail-closed 判红"),
  watchPlan: z.boolean().optional().describe("默认 true = 长驻热重载：游戏起一次不关，改 <evidenceDir>/plan.txt 就在同一进程内开新一轮（轮次记 rounds.jsonl）；false = 一次性跑完即停"),
  expectSlot: z.number().int().min(0).max(40).optional().describe("期望槽位（0–40；缺省 0 = 热键栏第一格）"),
  postconditions: z
    .array(z.enum(["block_state", "entity_count", "inventory_contains", "marker_log", "screen_present"]))
    .optional()
    .describe("后置条件断言清单；缺省 inventory_contains + marker_log"),
  useGameTestSourceSet: z.boolean().optional().describe("fabric/quilt：骨架路径按 src/gametest/java 给"),
  evidenceDir: z.string().optional().describe("证据目录（相对授权根/工程根）"),
  ...generateWriteFields,
});
export const inspectPlaytestEvidenceSchema = z.object({
  evidenceDir: z.string().optional().describe("证据目录（绝对路径；须在 MC_SKILL_PLAYTEST_ROOT 内）"),
  projectPath: z.string().optional().describe("工程根；缺省取 <projectPath>/playtest-evidence"),
  authorization: z.enum(["sandbox", "dev_instance"]).optional(),
  runId: z.string().optional().describe("子目录（每次跑一个 runId）"),
  maxEntries: z.number().int().positive().optional().describe("calls.jsonl 展示上限，默认 50，硬顶 500"),
  version: z.string().optional().describe("MC 版本（委派日志面时用；缺省则不解析日志）"),
  logsDir: z.string().optional().describe("可选：委派 inspect_runtime 读日志"),
  crashReportsDir: z.string().optional(),
  screenshotsDir: z.string().optional().describe("截图根目录（默认 <evidenceDir>/screenshots；桥模式下截图在 <gameDir>/screenshots，须显式指定；仍须在授权根内）"),
});
export const inspectPlaytestMultiSchema = z.object({
  evidenceRoot: z.string().optional().describe("父目录（绝对路径）：自动把它的直接子目录当客户端；与 clients 二选一"),
  clients: z
    .array(
      z.object({
        id: z.string().optional().describe("客户端别名（联合锚的键，必须唯一）"),
        evidenceDir: z.string().describe("该客户端证据目录（绝对路径；须在授权根内）"),
      }),
    )
    .optional()
    .describe("显式客户端列表（硬顶 16 个）"),
  expectMarkers: z.array(z.string()).optional().describe("会合 marker 名（相对 <evidenceRoot>/sync/）；给了就逐个判 present|absent"),
  authorization: z.enum(["sandbox", "dev_instance"]).optional(),
});
export const generatePlaytestServerDriverSchema = z.object({
  evidenceDir: z.string().describe("证据目录（**绝对路径**，须在授权根内）；与客户端 driver 同语义"),
  packageName: z.string().optional().describe("Java 包名，默认 playtest（与客户端 driver 一致，判读器无感）"),
});
export const generatePaperPluginSchema = z.object({
  pluginName: z.string().describe("插件名（同时作 plugin.yml 的 name 与主类名），须是合法 Java 标识符"),
  packageName: z.string().describe("Java 包名，如 com.example.myplugin"),
  paperApiVersion: z
    .string()
    .optional()
    .describe("paper-api 的**已核实**版本串；不给则生成会在依赖解析期显式报错的占位符（不静默取 latest）"),
  javaToolchain: z.string().optional().describe("JDK 主版本；默认 21（占位，未核实）"),
  apiVersion: z.string().optional().describe("plugin.yml 的 api-version；不给则留 TODO-未核实"),
});
export const playtestLiveSchema = z.object({
  action: z.enum(["watch", "act", "stop", "frame"]),
  sandboxDir: z.string().min(1).max(1024),
  sessionId: z.string().min(1).max(40),
  roundId: z.string().min(1).max(40).optional(),
  confirmed: z.boolean().optional(),
  afterSeq: z.number().int().nonnegative().optional(),
  afterFrameSeq: z.number().int().nonnegative().optional(),
  timeoutMs: z.number().int().min(20).max(2000).optional(),
  id: z.string().max(80).optional(),
  actionSeq: z.number().int().positive().optional(),
  observedSeq: z.number().int().positive().optional(),
  key: z.enum(["forward", "back", "left", "right"]).optional(),
  ticks: z.number().int().min(1).max(12).optional(),
});
const PLAYTEST_LIVE_DESC = "连接专用本地 Java Minecraft 近实时 Playtest 实例。先通过 generate_playtest_driver 的 liveCoverageOnly 核对精确加载器、版本及控制/画面证据。watch 返回有序状态；act 用 1–12 tick 的可观察位移确认执行；stop 释放输入；frame 仅在适配且启用的游戏窗口请求一张本地缩略图，MCP 和普通 CLI 只返回元数据，不是视频或动作回执。需要明确授权的隔离目录、会话和本轮号；不控制桌面、正式存档、多人游戏或远程服务器。";
export const playtestBridgeSchema = z.object({
  action: z.enum(["status", "execute", "await"]).describe("status=GET /status；execute=POST /execute；await=条件轮询"),
  command: z
    .object({
      action: z.string().describe("桥动作名（如 query_player_state / screenshot / chat_command）"),
      // Keep arbitrary JSON properties; publish the canonical boolean schema to MCP clients.
      params: z.object({}).passthrough().meta({ additionalProperties: true }).optional(),
      delay: z.number().int().nonnegative().optional().describe("桥侧延迟（ticks）"),
    })
    .optional(),
  condition: z
    .enum(["ready", "inventory_contains", "health_below", "health_above", "entity_nearby", "chat_message_matches"])
    .optional(),
  params: z.object({}).passthrough().meta({ additionalProperties: true }).optional().describe("await 条件参数（itemId/slot/health/type/radius/pattern/count）"),
  timeoutMs: z.number().int().positive().optional().describe("await 超时，默认 30000，硬顶 120000"),
  pollIntervalMs: z.number().int().positive().optional().describe("轮询间隔，默认 250ms"),
  evidenceDir: z.string().optional().describe("calls.jsonl 落点（须在授权根内；不在根内则忽略）"),
  port: z
    .number()
    .int()
    .min(1)
    .max(65535)
    .optional()
    .describe(
      "不给 ⇒ 从 38081 **递减扫描**到 38071（11 个端口），第一个通过形状握手的端口胜出；显式给了就只探这一个端口、**不扫描**（向后兼容）。host 恒为 127.0.0.1",
    ),
  expectPlatform: z
    .string()
    .optional()
    .describe("连错实例防线：期望 /status 报的 platform（如 forge/rift/modloader）；不一致 ⇒ BRIDGE_INSTANCE_MISMATCH，载荷同时给两侧值"),
  expectVersion: z
    .string()
    .optional()
    .describe("连错实例防线：期望 /status 报的 version（如 1.12.2）；不一致 ⇒ BRIDGE_INSTANCE_MISMATCH，载荷同时给两侧值"),
  authorization: z.enum(["sandbox", "dev_instance"]).optional(),
  confirmed: z.boolean().optional().describe("execute/await 必填 true"),
});
export const playtestIntentSchema = z.object({
  action: z.enum(["read", "write"]).describe("read=读观测面（state.json/菜单/邮箱）；write=写意图到 <evidenceDir>/intent.json"),
  evidenceDir: z.string().describe("证据目录（绝对路径；须在 MC_SKILL_PLAYTEST_ROOT 内）。driver 的 EVIDENCE_DIR 同一路径"),
  menuPath: z.string().optional().describe("意图菜单路径；缺省按 <evidenceDir>/intent-menu.json → <evidenceDir>/../playtest/intent-menu.json 顺序找"),
  intent: z.string().optional().describe("write：意图名（必须出现在菜单 intents[] 里；禁列 kill/tnt/fill 直接拒）"),
  params: z
    // Describing one arm retains explicit anyOf in Zod 4 instead of an array-valued type.
    .union([z.record(z.string(), z.union([z.string(), z.number().finite().describe("Finite JSON number"), z.boolean()])), z.string()])
    .optional()
    .describe("write：意图参数（扁平键值；CLI 可传 JSON 字符串。只许该意图在菜单里声明的参数名，未知键拒写）"),
  overwrite: z.boolean().optional().describe("write：邮箱里已有未消费的 intent.json 时是否覆盖（默认 false = 拒写）"),
  confirmed: z.boolean().optional().describe("write 必填 true（显式确认）"),
  authorization: z.enum(["sandbox", "dev_instance"]).optional(),
});
export const PLAYTEST_INTENT_DESCRIPTION =
  "in_jvm_player_agent 的 LLM 接线面（2026-10-01 裁定 3A：独立工具，不复用桥）：action=read 读 <evidenceDir>/state.json（intentState / intents[] / lastIntent / scan.nearest / goto.arrived）+ 菜单 + 邮箱状态；action=write 把 {intent, ...params} 落到 <evidenceDir>/intent.json（driver 的 waitintent 步消费）。写前校验 fail-closed：意图名在菜单里 / 不在禁列 / 参数 ⊆ 声明 / 必填齐 / 不覆盖未消费件（除非 overwrite=true）。须 MC_SKILL_PLAYTEST_ALLOW=1 + MC_SKILL_PLAYTEST_ROOT（realpath 在根内）；不装桥、不跑游戏。";
export const GENERATE_PLAYTEST_DRIVER_DESCRIPTION =
  "显式 plan 编译为稳定步骤契约并交给照旧工作的 Java driver；preflightOnly=true 只检查，不表示游戏通过。" +
  "Generate playtest driver（只吐文本，默认不写盘）。platform 与 version 必填（精确 MC 版本）。driverMode 默认 external_bridge（桥 HTTP 动作序列 + 后置条件 + 证据约定；cmd 步带命令回执 —— 真回执覆盖 = PLAYTEST_CMD_RECEIPT_TIERS，表外档回 {success:false,errorType:\"unobserved\"}，不假装成功）——**若 (platform,version) 命中 `hasBridgeTemplate`（`playtest-bridge-mod.ts`：`forge {1.7.10,1.8.9,1.9.4,1.10.2,1.11.2,1.12.2} + rift 1.13.2 + modloader {1.6.2,1.6.4}`；`BRIDGE_MOD_TARGETS` 中另含的 `rift 1.13` 暂无独立桥模板且不借用 `1.13.2`，会 fail-closed 提示并照常出 actions.json 与二合一 mod 产物；无桥驱动/意图代理已进 PLAYTEST_VERIFIED_TIER），另附赠自建「最小桥 mod」模板** `playtest/bridge/**`（forge/rift 出 `BridgeMod.java`+元数据，rift 附 `riftmod.json`、modloader 1.6.2 出默认包真源码 / 1.6.4 出 `mod_*.java` 骨架；**⚠️ 本桥（external_bridge）的能力天花板 = 命令级**：桥发聊天包不是键位输入 ⇒ 读数/观察 + `/tp` `/setblock` 这类命令级操控可用（受实例 op 约束），**玩家物理路径（走位/跳跃/挖掘耗时/碰撞）测不了**，别当 driver 用（**对照**：`temporary_client_tick_driver` / `in_jvm_player_agent` 是**玩家级**——真按键原语 forward/jump/sneak/attack/use + move/goto/break/gui，走位/跳跃/挖掘/GUI 交互都做得到；这句「测不了」只限定本桥）；线协议逐键对齐 BlackBoxPro：/status 六键、/execute {id,status,message,data} + HTTP 恒 200、超时串 Timeout after 10000ms ⇒ playtest_bridge 工具面零改动；动作 **10 个**（`query_player_state`(含 health)/`chat_command`/`screenshot`/`block_at`/`query_inventory_slot`/`query_inventory`/`query_nearby_entities`/`query_chat_history`/`use_item`/`query_screen`，与 `playtest-bridge-mod.ts` 的 `ACTIONS` 常量逐项一致；逐档可用性不同，不可用的返回带原因的 `failure`，不是假绿）；1.12.2 已 JDK 8 javac 对真 forgeBin 编译验证，1.7.10–1.11.2 只有 javadoc 出处、未编译验证；**rift 1.13.2 逐名有 1.13.2 MCP 快照出处（但 `Minecraft.getInstance()` 的 static 性证不出、`block_at` 只回 translation key）；modloader 1.6.2 为默认包真源码，1.6.4 只出「骨架」——本仓已实证三类出处（`setInGameHook` 注册 / `onTickInGame` 回调实名 / `getMinecraftInstance` 单例），MC 侧玩家与位置、聊天语义、截图、读方块 4 项仍无来源 ⇒ `/execute` 一律 fail-closed**；**不进 PLAYTEST_VERIFIED_TIER**）；temporary_client_tick_driver 在**`PLAYTEST_VERIFIED_TIER` 列出的档**（唯一真源，随逐档 javap 取证扩面——**不要按某版正文里数的档位当权威**；生成器按该数组现算并点名清单）产出**可编译的真 driver**——**解释器引擎**：动作序列是数据（scenario=smoke|village 或自定义 plan DSL：wait/look/fly/move/cmd/goto/scan/assert/waitfor/shot/break/gui/mark/touch/waitfile；waitfor 与 assert 同一求值器但**轮询等条件**、超时判红，用来替掉「用时间当同步」的固定 wait），换场景只改剧本不改 Java；产物含 driver + plan.json + REVERT.md + README + actions.json；in_jvm_player_agent 在**同一批已验证档**上是**真执行器**（intent / waitintent 邮箱步族），表外档才退回结构壳（// TODO(未核实)）——它不是「全档结构壳」。不装桥、不跑游戏；无桥路线与坑位见社区短文 authored/ingame-playtest-automation。";
export const INSPECT_PLAYTEST_EVIDENCE_DESCRIPTION =
  "读游玩自测证据目录（exit-code.txt / state.json / [QA] 段 / rounds.jsonl / calls.jsonl / 截图），每件三态 present|absent|unreadable；保留 ok:true（只表示判读执行成功，不表示测试通过），综合结论见顶层 verdict: \"pass\" | \"fail\" | \"inconclusive\" 与 verdictReasons[]（任一失败信号或 unreadable ⇒ fail；缺件或未见 [QA] DONE / 空跑 / 未观测 ⇒ inconclusive；全部成立 ⇒ pass）。A1 命令回执：artifacts.commandReceipt（读 state.json.lastCommand）+ failures.fromCommandReceipts（parse/runtime/safety 真命令失败条数，不含 errorType=null 的条件返回 0）+ failures.fromUnobservedCommands（calls.jsonl 的 observed:false 条数）—— errorType=unobserved 表示「命令投递了但未观测」，**不得**读成通过 —— 缺件不得读成「没有失败」。须 MC_SKILL_PLAYTEST_ALLOW=1 + MC_SKILL_PLAYTEST_ROOT（目标 realpath 必须在根内）。可选 logsDir 委派 inspect_runtime；不并入 inspect_runtime 的只读禁令面。";
export const INSPECT_PLAYTEST_MULTI_DESCRIPTION =
  "多客户端**联合判读**（多会话；单客户端看 inspect_playtest_evidence）：给 clients[]（{id,evidenceDir}）或 evidenceRoot（扫它的直接子目录当客户端；**保留名 sync/ 跳过并在 autoSkipped 里留痕** —— 跳过不静默）⇒ 逐客户端三态 + 联合判绿 + 锚点 + 会合 marker。判绿三条**全要满足**：① 客户端数 ≥1（不给 = 没测，不判绿）；② 每个客户端按 inspect_playtest_evidence 判 pass（有效 DONE 或桥观测）；rounds.jsonl 末轮有轮号且 ok=true；③ 给了 expectMarkers 时每个 marker 都须关联本轮完成的客户端，等待回执也须匹配；匿名或旧轮标记不判绿。缺件一律读作 absent|unreadable，**不得**读成「没有失败」。任一客户端目录 realpath 越出授权根 ⇒ 整体拒（不逐客户端放行）。须 MC_SKILL_PLAYTEST_ALLOW=1 + MC_SKILL_PLAYTEST_ROOT。会合原语在 driver 侧：剧本写 touch <共享目录绝对路径>/<name> 与 waitfile <同路径> max=<ticks>。";
export const GENERATE_PLAYTEST_SERVER_DRIVER_DESCRIPTION =
  "生成**服务端面**（Paper/Bukkit）游玩自测驱动。与客户端 driver **证据契约逐字复用**（state.json / exit-code.txt **仅 0|1** / qa.log / rounds.jsonl / round-status.json / plan.txt，同名同目录；round-status.json 最后原子提交），但**执行面另造**：服务端没有客户端 ⇒ move/goto/break/gui/jump/look/shot/scan/fly/land/newworld/intent 等玩家级原语**一概不生成**（生成了就是死代码；传了**判红**、不静默跳过），取代它们的是**服务端观测面**。只支持 wait/mark/stop/touch/waitfile/cmd/assert（assert 仅 player_count / world_count / marker，未知 kind 判红）。注入点是**新造**的（本仓此前零实现）：JavaPlugin#onEnable + Bukkit.getScheduler().runTaskTimer（同步调度、主线程）。每个 Bukkit API 名都对着本仓签名语料核过（data/spigot_stable/spigot-javadoc/stable/processed/*.md）；其中 dispatchCommand throws CommandException，生成物里已捕获。**只吐文本**、默认 dry-run，落盘由 write=true 控制。证据等级：已在 Paper 26.3-190 + JDK 25 完成真构件编译与实机服务端验证（含正例 exit-code=0 与缺失 marker / 非法客户端原语 fail-closed 反例 exit-code=1 读数，另已在 paper-api 1.21.4 + JDK 21 完成离线编译对照；Paper 其余版本如 1.21.x 实机运行等仍以实际编译/实测为准，本生成器不代下构件）。**不声称**进入 PLAYTEST_VERIFIED_TIER —— 那条目带 mappings 字段，服务端面无 mappings，不硬塞。";
export const GENERATE_PAPER_PLUGIN_DESCRIPTION =
  "生成 Paper 插件工程骨架 —— **服务端面，独立于模组面**（载体 gradlew runServer 而非 runClient；API 是 Bukkit/Paper 抽象层而非 net.minecraft.*；生命周期 plugin.yml+onEnable 而非 @Mod+事件总线；逐档 javap 改写表对本面**零适用**）。**只返回文本**（files 映射）、默认 dry-run，落盘由 write=true 控制 —— **不写仓库、不建平台树、不进任何模组面 scaffold 门**。已核实：依赖坐标 io.papermc.paper:paper-api 在 repo.papermc.io 真实存在（maven-metadata.xml HTTP 200）。未核实：① 版本串（maven <latest>=26.3-pre-2.build.0-alpha 与 Javadoc asOfVersion=26.3.build.178-stable 形状不同）⇒ paperApiVersion 不给则生成解析期报错的占位符；② JDK 主版本；③ plugin.yml 的 api-version（默认留 TODO-未核实）。**不产出二进制**（gradle wrapper jar 须使用者自备）。证据等级 = 结构壳，未构建未运行；返回的 notes[] 逐条列出未核实项。";
export const PLAYTEST_BRIDGE_DESCRIPTION =
  "调用 BlackBoxPro 桥（HTTP 恒 200；host 恒 127.0.0.1）。**端口**：不传 port ⇒ 从 38081 **递减扫描**到 38071（11 个端口），第一个通过**形状握手**的端口胜出（38081 空闲时行为与今天一致）；显式 port ⇒ 只探这一个端口、**不扫描**（向后兼容）。**形状握手**：严格档 = status===\"success\" ∧ type===\"mc-skill-playtest-bridge\" ∧ bridgeProtocol 是数字且 ≤ 1；旧桥（/status 无 type，但有 platform/httpPort/actions）按 **legacy 档接受并显式披露**（bridge.handshake=\"legacy\" + handshakeNote，**不静默当严格档**）。**新错误码**：BRIDGE_NOT_FOUND（扫完不中，载荷带 scanned:[{port,reason}]，reason ∈ refused|timeout|wrong_shape|protocol_too_new，**不是空结果**）/ BRIDGE_PROTOCOL_TOO_NEW（bridgeProtocol > 1，不猜、不降级）/ BRIDGE_INSTANCE_MISMATCH（expectPlatform / expectVersion 与 /status 自报值不符，载荷给两侧值）。**每个响应**都带 bridge 块 {type,bridgeProtocol,platform,version,httpPort,handshake,probedPort}。**掉线自愈**：status 与 await 探针对已解析端口失败时**重新解析一次 + 重试一次**（只读）；execute **绝不自动重试**（可能重复施加副作用），失败照实报。status 看 /status.ready（已进世界）；execute 发 /execute（桥原生超时是 failure +「Timeout after Nms」⇒ 本工具映射 PLAYTEST_TIMEOUT，不塌成空结果）；await 轮询 query_* 等条件成立（桥无 wait_until）；execute 的响应带 observed/errorType —— observed:false = 动作发出去了但未观测（本仓桥模板的 chat_command 恒为 false），判绿必须另有独立观测。execute/await 须 confirmed=true + 授权（allow/root）。桥无鉴权且通配绑定 —— 只在本机使用。";
export const localizeModSchema = z.object({
  mode: z.enum(["own", "third_party"]),
  action: z.enum(["diff", "draft_zh", "extract", "pack_draft"]),
  modId: z.string().optional(),
  sourceJson: z.union([z.string(), z.record(z.string(), z.string())]).optional()
    .describe("源语言 JSON（优先于 enUsJson）"),
  enUsJson: z.union([z.string(), z.record(z.string(), z.string())]).optional()
    .describe("源语言 JSON（兼容名）"),
  zhCnJson: z.union([z.string(), z.record(z.string(), z.string())]).optional(),
  jarPath: z.string().optional().describe("third_party：本地 jar 绝对路径"),
  namespace: z.string().optional(),
  sourceLocale: z.string().optional().describe("强制源语种，如 en_gb / de_de"),
  existingZhJson: z.union([z.string(), z.record(z.string(), z.string())]).optional(),
  mcVersion: z.string().optional().describe("用于 pack_format 默认映射"),
});
export const listKnowledgeResourcesSchema = z.object({});
export const readKnowledgeResourceSchema = z.object({ uri: z.string() });
export const ANALYZE_LOG_DESCRIPTION = "Analyze game / crash log excerpt";
export const READ_KNOWLEDGE_RESOURCE_DESCRIPTION = "Read knowledge resource by URI";
export const GENERATE_CONFIG_DESCRIPTION =
  "Generate config spec skeleton。loader 与 version 必填，禁止默认 forge。neoforge 1.21+/26.1/1.20.4/1.20.6 用 ModConfigSpec；1.20.1 用 ForgeConfigSpec（Forge 兼容）。fabric/quilt 生成 Cloth Config 最小骨架并 warning 声明依赖（非官方 loader API）。" +
  "library 可选 cloth|yacl，默认 cloth：YACL 只是显式 opt-in，骨架仅结构壳（未核实处标 TODO），编译前必须先对用户自备 yacl jar 跑 ingest_loader_api 入库，再逐签名 query_loader_api 复核。返回骨架与 suggestedPath；默认不写盘。可选 write+confirmed 走沙箱。";
export const GENERATE_NETWORK_PACKET_DESCRIPTION = generateNetworkPacketDescription();
export const GENERATE_CAPABILITY_DESCRIPTION =
  "Generate Capability / DataAttachment skeleton。platform 与 version 必填。当前支持：forge 1.20.1（及 1.18.2–1.20.4）Capability；neoforge 1.20.1 同 Capability 形态，1.20.4+ Data Attachment。fabric/quilt → error 改口 CCA。返回骨架与 suggestedPath；默认不写盘。可选 write+confirmed 走沙箱。";
export const GENERATE_MODEL_DESCRIPTION =
  "Generate block model JSON templates。version 必填。kind 默认 block；kind=item 只出物品模型（无 blockstates）。返回 JSON 骨架与 suggestedPath；默认不写盘。可选 write+confirmed 走沙箱。";
export const DETECT_MOD_PROJECT_DESCRIPTION =
  "只读探测用户模组工程：Quilt 在 Fabric 前；LiteLoader 混合插件。projectPath（CLI --project）优先于 MC_SKILL_PROJECT_ROOT。" +
  "知识库根 / 某版 scaffold → KNOWLEDGE_REPO_NOT_MOD。对不上规则树 → PACK_NOT_FOUND，禁止邻档 00–10。";

// ── 工具描述常量（registerTool 与 waveToolSchemas 共用；F-C11..C13/C16）────────
export const GET_MIGRATION_GUIDE_DESCRIPTION =
  "迁移路线摘要。默认返回 Primer 章节目录（toc）；section 只返回该章；full=true 才全文。" +
  "route 如 1.21.11->26.1 / 26.2 / forge->neoforge。platform 写入返回 JSON。同轮最多 1–2 hop，不要把 26.2 四千行复述给用户。";
export const DOWNLOAD_OFFICIAL_MDK_DESCRIPTION =
  "下载官方 MDK 到 $MC_SKILL_CACHE/mdk/<platform>/<version>/<plugin>/。" +
  "GitHub 必须 pin commit SHA（见 mcp-server/data/mdk-checksums.json），不对 branch HEAD zip 做校验和。" +
  "pin 条目 sha256 为空时 fail-closed（MDK_NOT_PINNED）；显式 allowUnpinned:true 才接受未校验下载并回写 hash。" +
  "默认 dryRun。dryRun=false 且无 destPath 时仍会联网写入 cache（不是只预览），需要 confirmed=true。" +
  "26.1.1 / 26.1.2 / 26.2 均同时提供 ModDevGradle 与 NeoGradle，须传 buildPlugin。" +
  "白名单落到具体 repo：NeoForgeMDKs/MDK-*、MinecraftForge/MinecraftForge、FabricMC/fabric-example-mod、QuiltMC/quilt-template-mod。" +
  "写入用户工程另需 destPath + confirmed + MC_SKILL_ALLOW_WRITE + MC_SKILL_PROJECT_ROOT。LiteLoader 禁止再分发。";
export const VALIDATE_AT_DESCRIPTION =
  "校验 `*_at.cfg`：目标类/成员必须存在于 remapped 客户端 jar（含继承成员、record 组件、Outer$Inner 内部类）；" +
  "SRG/混淆名与 jar 映射层不匹配时给出 convert_mapping 建议；多文件冲突告警。\n" +
  "jar 来源：jarPath 参数 > $MC_SKILL_CACHE 缓存扫描；未缓存返回 CACHE_MISS 引导（先调 get_minecraft_source，不自动下载）。";
export const VALIDATE_AW_DESCRIPTION =
  "校验 `.accesswidener`：header/namespace、accessible/extendable/mutable/transitive 条目（含 transitive-xxx 连字形式）、目标类/成员存在性" +
  "（含继承成员、record 组件、内部类）、跨文件冲突告警。\n" +
  "jar 来源：jarPath 参数 > $MC_SKILL_CACHE 缓存扫描；未缓存返回 CACHE_MISS 引导（先调 get_minecraft_source，不自动下载）。";
export const ANALYZE_MOD_JAR_DESCRIPTION =
  "解析本地 mod jar 元数据：quilt.mod.json / fabric.mod.json / mods.toml / litemod.json / riftmod.json / 基岩 manifest.json、mixins、依赖、AT/AW。\n" +
  "同时有 Forge 与 litemod.json 时 loaders 含 forge+liteloader。纯 Node 解析（zip），无需 Java、零下载、不写盘。仅本地绝对路径。\n" +
  "⚠️ 仅当需要完整源码/反编译时才用本工具；仅查方法签名请用 query_api / get_method_params\n" +
  "⚠️ 只解析元数据，不反编译、不给方法体。要源码用 decompile_mod_jar。";
export const MIXIN_ANALYZE_DESCRIPTION =
  "解析 mixins.json 与 @Mixin 源码，校验 @Inject/@Redirect 等方法目标（多映射层）。高风险工具，见 supportMatrix。\n" +
  "deep:true 时基于已缓存 remapped 客户端 jar 做字节码级校验（目标类/方法选择器/@At 调用点）；jar 未缓存返回 CACHE_MISS 引导，不自动下载。";
export const ACTIVATE_PLATFORM_PACK_DESCRIPTION =
  "list / session / write / deactivate。session 不写盘、不依赖项目根：默认规则 00/01/09 + Skill 索引。" +
  "topics/task 只追加规则到底座（并集），永不替换。skillNames 与 task 建议名去重后注入 skillBodies（总条数上限 8）；topics 永不注入正文。" +
  "库 Skill 不进 nextReads；显式 skillNames 或 task 建议名命中库 Skill 时注入库正文（计入上限 8）。" +
  "includeSkills 已 deprecated，仅在未传 writeSkillStubs 时映射为 stub 开关。write 默认写 Skill stub（未传 writeSkillStubs 且未传 includeSkills 时）。includeSkillBodies 才写全文。" +
  "ok=true 且带「已加载底座规则 00/01/09」warning = 平台包可用但规则未按任务扩展（rulesMode=base，带 next 对象；不要当失败，也不要当已灌 02–10）。" +
  "包存在但缺 00/01/09 文件 → ok:false + PACK_INCOMPLETE（与 PACK_NOT_FOUND 区分）。" +
  "rulesMode：includeAllRules=true→all；否则有效 task/topics 且规则集大于底座→extended；否则 base。" +
  "write 默认 dryRun；hosts 必填；目标只能是用户模组工程（拒绝知识库整树）。不能开关 IDE 扫描器。" +
  "write/deactivate 的未确认写盘是**两态**，不是静默成功：dryRun=true（或不传）→ ok:true + 预览（planned / willDelete）；" +
  "dryRun=false 而未传 confirmed=true → ok:false + action.code=CONFIRMATION_REQUIRED，盘上 0 文件，CLI 出 rc=1" +
  "（与 mc_skill_update apply 同一合同，按退出码判断即安全）。";
export const generateModelSchema = z.object({
  modId: z.string(),
  blockName: z.string(),
  version: z.string().describe("必填 MC 版本"),
  kind: z.enum(["block", "item"]).optional().describe("默认 block；item 为物品模型"),
  ...generateWriteFields,
});
export const generateLangSchema = z.object({
  modId: z.string(),
  entries: z.record(z.string(), z.string()),
  version: z.string().describe("必填 MC 版本"),
  ...generateWriteFields,
});
export const generateNetworkPacketSchema = z.object({
  modId: z.string(),
  packetName: z.string(),
  platform: z
    .enum(NETWORK_PACKET_PLATFORMS)
    .describe("必填。须带版本后缀；禁止只传 fabric / neoforge"),
  ...generateWriteFields,
});
export const generateCapabilitySchema = z.object({
  modId: z.string(),
  name: z.string(),
  platform: z.enum(["forge", "neoforge", "fabric", "quilt"]).describe("必填。forge=Capability；neoforge=1.20.4+ Data Attachment；fabric/quilt 改口 CCA"),
  version: z.string().describe("必填。forge 1.20.1 Capability；neoforge 1.20.1 同 Capability 形态，1.20.4+ Attachment"),
  ...generateWriteFields,
});
export const generateConfigSchema = z.object({
  modId: z.string(),
  loader: z.enum(["forge", "neoforge", "fabric", "quilt"]).describe("必填，禁止默认 forge"),
  version: z.string().describe("必填。neoforge 1.20.4+/1.21+/26.1 用 ModConfigSpec；1.20.1 用 ForgeConfigSpec；fabric/quilt 为 Cloth Config 骨架"),
  library: z.enum(["cloth", "yacl"]).default("cloth")
    .describe("仅 fabric/quilt 生效；默认 cloth（现状不变）。yacl 为显式 opt-in，骨架仅结构壳：YACL 不是 loader API，传 yacl 后必须先对用户自备 yacl jar 跑 ingest_loader_api 才能编译"),
  ...generateWriteFields,
});
export const generateEntityRendererSchema = z.object({
  modId: z.string(),
  entityName: z.string(),
  platform: z.enum(["forge", "neoforge", "fabric", "quilt"]).describe("必填。forge 1.18.2/1.19.4/1.20.1/1.20.4 与 neoforge 26.1 生成代码"),
  version: z.string().describe("必填。forge 仅 1.18.2 / 1.19.4 / 1.20.1 / 1.20.4；neoforge 仅 26.1"),
  ...generateWriteFields,
});
export const generateWorldgenSchema = z.object({
  modId: z.string(),
  featureName: z.string(),
  platform: z.enum(["forge", "neoforge", "fabric", "quilt"]).describe("必填。fabric/quilt 不出 forge/biome_modifier"),
  version: z.string().describe("必填 MC 版本"),
  ...generateWriteFields,
});
export { analyzeBuildLogSchema };
export const ANALYZE_BUILD_LOG_DESCRIPTION =
  "解析用户粘贴的 Gradle/javac 构建失败日志（cannot find symbol、incompatible types、MissingPropertyException、Loom remap 等）。" +
  "不执行 gradlew、不写盘。返回符号/文件与建议工具（query_loader_api / search_*_docs）。与 analyze_log（游戏/崩溃日志）不同。";
export const analyzeLogSchema = z.object({
  logText: z.string().optional().describe("日志全文（与 logPath 二选一）"),
  logPath: z.string().optional().describe("日志文件路径（与 logText 二选一）"),
  version: z.string().optional().describe("MC 版本，强烈建议传入精确版本，禁止默认 1.20.1"),
});
export const getMigrationGuideSchema = z.object({
  route: z.string().describe("迁移路线，如 1.21.11->26.1 或 forge->neoforge"),
  full: z.boolean().optional().describe("默认 false：只返回 Primer 目录；true 才返回全文。与 section 同时传时以 section 为准"),
  section: z.string().optional().describe("只返回匹配该标题的一章（子串匹配 toc）；不要一次拉整篇 26.2"),
  platform: z.string().optional().describe("forge / neoforge / fabric，写入返回 JSON"),
});
export const checkDependenciesSchema = z.object({
  buildGradle: z.string().optional().describe("build.gradle 全文（基岩包可传空字符串或占位；与 projectPath 二选一）"),
  modsToml: z.string().optional().describe("mods.toml 全文（Forge；NeoForge 内容也可并入）"),
  fabricModJson: z.string().optional().describe("fabric.mod.json 全文（Fabric 工程；loader 冲突检测必需）"),
  neoModsToml: z.string().optional().describe("neoforge.mods.toml 全文（可选；亦可并入 modsToml）"),
  quiltModJson: z.string().optional().describe("quilt.mod.json 全文"),
  litemodJson: z.string().optional().describe("litemod.json 全文"),
  riftmodJson: z.string().optional().describe("riftmod.json 全文"),
  addonManifest: z.string().optional().describe("基岩 manifest.json 全文"),
  projectPath: z.string().optional().describe("模组项目根：扫 gradle 与元数据（显式正文优先）"),
});
export const mcSkillUpdateSchema = z.object({
  action: z.enum(["check", "apply"]).describe("check=只读探测；apply=预演或执行更新"),
  scope: z.enum(["tooling", "data", "all"]).optional().describe("默认 all"),
  dryRun: z.boolean().optional().describe("仅 apply：默认 true"),
  confirmed: z.boolean().optional().describe("apply 且 dryRun=false 时必须 true"),
  allowDirty: z.boolean().optional(),
  stashDirty: z.boolean().optional().describe("allowDirty 时可选先 stash 再 merge 再 pop"),
  channel: z.enum(["stable", "latest", "tag"]).optional().describe("默认 stable"),
  tagName: z.string().optional(),
  includePrerelease: z.boolean().optional().describe("true 时等价 channel=latest"),
});
export const downloadOfficialMdkSchema = z.object({
  platform: z.enum(["forge", "neoforge", "fabric", "quilt", "liteloader", "rift"]),
  minecraftVersion: z.string().describe("精确 MC 版本，禁止用邻版 MDK 冒充"),
  buildPlugin: z
    .enum(["moddevgradle", "neogradle", "forgegradle", "loom", "quilt-loom"])
    .optional()
    .describe("26.1.1/26.1.2/26.2 均同时提供 ModDevGradle 与 NeoGradle，必须显式选择"),
  dryRun: z.boolean().optional().default(true),
  confirmed: z.boolean().optional().describe("dryRun=false 联网写入 cache 或写入用户工程时必须 true"),
  destPath: z.string().optional().describe("可选：解压到用户工程（需 ALLOW_WRITE）"),
  allowCacheFallback: z.boolean().optional().describe("官方 URL 404 时仅允许同一 platform+version 的 cache"),
  allowUnpinned: z
    .boolean()
    .optional()
    .describe("pin 表该条目 sha256 为空时，显式接受未校验下载并回写 hash；不传则 fail-closed 返回 MDK_NOT_PINNED"),
});
export const lookupObfuscatedSchema = z.object({
  name: z.string().describe("混淆/中间名 token，如 method_6032、er、func_110143_aJ、field_100013_f"),
  version: z.string().describe("MC 版本（必填，禁止默认 1.20.1）。先 list_forge_versions / list_fabric_versions"),
});
// ── T2 反编译工具族（wave 21–24）──────────────────────────────────────────────
export const getMinecraftSourceSchema = z.object({
  version: z.string().optional().describe("MC 版本，强烈建议传入精确版本，禁止默认 1.20.1（支持 1.14–1.21.11 与 26.1+）"),
  className: z.string().describe("完整类名，如 net.minecraft.world.item.Item"),
  mapping: z
    .enum(["yarn", "mojmap", "auto"])
    .optional()
    .describe("默认 auto：1.14–1.21.11 → yarn；26.1+ → mojmap（免 remap）"),
  lines: z
    .array(z.number())
    .length(2)
    .optional()
    .describe("[start, end] 1-based 行区间，默认前 120 行"),
  force: z.boolean().optional().describe("true 时忽略缓存重新反编译"),
});
export const analyzeModJarSchema = z.object({
  jarPath: z.string().describe("本地 jar 绝对路径（v1 仅本地，不支持 URL）"),
  version: z
    .string()
    .optional()
    .describe("MC 版本；传入后与 jar 元数据声明的 MC 版本约束比对，回显 requestedVersion / mcVersionConstraints / versionMatch"),
});
export const decompileModJarSchema = z.object({
  jarPath: z.string().describe("本地 jar 绝对路径"),
  version: z.string().optional().describe("匹配的 MC 版本（可选 remap 用；26.1+ 免 remap）"),
  mapping: z.enum(["yarn", "mojmap"]).optional().describe("remap 映射层，默认 yarn（仅 1.14–1.21.11）"),
  force: z.boolean().optional().describe("true 时忽略缓存重新反编译"),
});
export const searchModCodeSchema = z.object({
  jarPath: z.string().optional().describe("本地 jar 绝对路径（须先 decompile_mod_jar）"),
  decompiledDir: z.string().optional().describe("已反编译源码目录绝对路径（优先于 jarPath）"),
  query: z.string().describe("检索词（默认子串匹配；pattern=true 时为正则）"),
  pattern: z.boolean().optional().describe("true 时 query 视为正则"),
  maxResults: z.number().optional().describe("最大命中数，默认 100，上限 500"),
});
// ── T4 字节码级校验（wave 25–26）──────────────────────────────────────────────
export const validateAtSchema = z.object({
  atContent: z
    .string()
    .optional()
    .describe("Forge/NeoForge `*_at.cfg` 内容（多个文件可用 `# ===== file: 名字 =====` 分隔以检测跨文件冲突）"),
  projectPath: z
    .string()
    .optional()
    .describe("模组项目根目录：只读扫描 `**/META-INF/*_at.cfg`（跳过 node_modules/build/.gradle 等）；可与 atContent 合并"),
  version: z.string().describe("MC 版本（必填，禁止默认 1.20.1，用于定位缓存 jar）"),
  jarPath: z
    .string()
    .optional()
    .describe("客户端 jar 绝对路径（优先于 $MC_SKILL_CACHE 缓存扫描）"),
});
export const validateAwSchema = z.object({
  awContent: z
    .string()
    .optional()
    .describe("Fabric `.accesswidener` 内容（多个文件可用 `# ===== file: 名字 =====` 分隔以检测跨文件冲突）"),
  projectPath: z
    .string()
    .optional()
    .describe("模组项目根目录：只读扫描 `**/*.accesswidener`（跳过构建/IDE 目录）；可与 awContent 合并"),
  version: z.string().describe("MC 版本（必填，禁止默认 1.20.1，用于定位缓存 jar）"),
  jarPath: z
    .string()
    .optional()
    .describe("客户端 jar 绝对路径（优先于 $MC_SKILL_CACHE 缓存扫描）"),
});

export const queryLoaderApiSchema = z.object({
  platform: z.string().describe("forge / neoforge / fabric / quilt / liteloader / rift / modloader（必填，无默认）"),
  minecraftVersion: z.string().describe("精确 MC 版本，如 1.21.1 / 26.1（必填，无默认 Forge 1.20.1）"),
  className: z.string().describe("FQCN 或 simpleName；嵌套类用 Outer$Inner"),
});
export const searchLoaderApiSchema = z.object({
  platform: z.string().optional().describe("search 与 list 均必填；缺则 INVALID_INPUT，禁止静默全量索引"),
  minecraftVersion: z.string().optional().describe("search 与 list 均必填"),
  query: z.string().optional().describe("fqcnIndex 子串（mode=search 必填）"),
  mode: z.enum(["search", "list"]).optional().describe("默认 search；list 列出已索引/skipped/overlay"),
  limit: z
    .number()
    .optional()
    .describe(
      `默认 ${LOADER_API_SEARCH_DEFAULT_LIMIT}，封顶 ${LOADER_API_SEARCH_LIMIT_MAX}（超封顶按现实现**静默截到上界**，不报错）`,
    ),
  offset: z.number().optional(),
});
const loaderApiKeyPattern = /^(?!\.)(?!.*\.\.)[A-Za-z0-9_.-]+$/;
export const ingestLoaderApiSchema = z.object({
  platform: z
    .string()
    .regex(loaderApiKeyPattern, "platform 仅允许字母数字 . _ -，禁止路径分隔符/DOTDOT 穿越"),
  minecraftVersion: z
    .string()
    .regex(loaderApiKeyPattern, "minecraftVersion 仅允许字母数字 . _ -，禁止路径分隔符/DOTDOT 穿越"),
  jarPath: z.string().describe("自备 jar 绝对路径（不要用 --file）"),
  mappingsVersion: z.string().describe("必填，禁止猜 Yarn/MCP"),
  mappingsSource: z.string().optional(),
  library: z
    .string()
    .regex(loaderApiKeyPattern, "library 仅允许字母数字 . _ -（如 fabric-api / fabric / qsl / quilt）")
    .optional()
    .describe(
      "同平台多套构件时用来选键位：值必须是该 platform 候选键的后缀（fabric ⇒ fabric-api｜fabric，quilt ⇒ qsl｜quilt；其中 <ver>-fabric / <ver>-quilt 槽位装的是**加载器本体**的摘要，不是 API 库）。缺省不传即写候选键第一个。传了候选里没有的后缀 ⇒ INVALID_INPUT，不新造键名",
    ),
  dryRun: z.boolean().optional().default(true),
  confirmed: z.boolean().optional(),
  force: z.boolean().optional().describe("CACHE_STALE 时覆盖 overlay 摘要"),
});
export const detectModProjectSchema = z.object({
  projectPath: z
    .string()
    .optional()
    .describe("模组工程绝对路径（CLI --project 注入此字段）。优先于 MC_SKILL_PROJECT_ROOT"),
});
export const activatePlatformPackSchema = z.object({
  action: z.enum(["list", "session", "write", "deactivate"]),
  platform: z
    .string()
    .regex(loaderApiKeyPattern, "platform 仅允许字母数字 . _ -，禁止路径分隔符/DOTDOT 穿越")
    .refine((s) => (PACK_PLATFORMS as readonly string[]).includes(s.toLowerCase()), {
      message: `platform 必须是 ${PACK_PLATFORMS.join("|")}`,
    })
    .optional()
    .describe("session/write 必填；枚举+regex 双重约束"),
  minecraftVersion: z
    .string()
    .regex(loaderApiKeyPattern, "minecraftVersion 仅允许字母数字 . _ -，禁止路径分隔符/DOTDOT 穿越")
    .optional(),
  hosts: z
    .array(z.string())
    .optional()
    .describe("write/deactivate 必填：cursor|claude|continue|trae|opencode|codex|zcode|pi|dsh，或 all。禁止默认 Cursor"),
  topics: z
    .array(z.string())
    .optional()
    .describe(
      "session：只追加规则号到底座 00/01/09（并集，永不替换）。永远不注入 skillBodies。mixin 只作 skill hint→nextReads。",
    ),
  includeAllRules: z.boolean().optional().describe("session：true 灌 00–10 规则全文，仍不自动灌全部 Skill 正文。"),
  task: z
    .string()
    .optional()
    .describe(
      "session：只追加其映射规则号（与 topics 并集）。建议 skill 名可进 skillBodies。未知 task 仍 ok，rulesMode=base。",
    ),
  skillNames: z
    .array(z.string())
    .optional()
    .describe(
      "session：与 task 建议名去重后注入 skillBodies（总条数上限 8）。先查平台包 skills[]，未命中再查已按版本过滤的 libSkills[]。",
    ),
  includeSkills: z.boolean().optional().describe("deprecated：仅 write。仅当未传 writeSkillStubs 时映射为 stub 开关。不要和 session 的 skillNames 混用。"),
  writeSkillStubs: z.boolean().optional().describe("write：写 Skill stub。二者都传时以本字段为准。未传 writeSkillStubs 且未传 includeSkills 时默认 true。"),
  includeSkillBodies: z.boolean().optional().describe("write：true 才写 Skill 全文；默认 false（只写 stub）。"),
  dryRun: z.boolean().optional().default(true),
  confirmed: z.boolean().optional(),
  projectPath: z.string().optional().describe("用户模组工程绝对路径（CLI --project）。write 真写只认此 allowlist"),
});
export const checkPublishReadySchema = z.object({
  projectPath: z.string().optional().describe("模组工程根：扫元数据与 build/libs"),
  modsToml: z.string().optional(),
  fabricModJson: z.string().optional(),
  quiltModJson: z.string().optional(),
  neoModsToml: z.string().optional(),
});
export const inspectRuntimeSchema = z.object({
  logsDir: z.string().optional().describe("用户确认的日志目录（优先，只读该路径）"),
  crashReportsDir: z.string().optional().describe("crash-reports 目录"),
  projectPath: z.string().optional().describe("未传 logsDir 时有界探测 run/logs 等，禁止全盘"),
  maxLines: z.number().optional().describe("日志尾部行数，默认 200，封顶 2000"),
  maxBytes: z.number().optional().describe("读取字节上限，默认 512KiB"),
  version: z.string().optional().describe("MC 版本（可选）。缺省仍读日志/crashKind，analysisComplete=false"),
  sinceOffset: z
    .number()
    .optional()
    .describe(
      "日志字节游标：上次返回的 nextOffset（只作用于日志文件）。文件变小/被换 ⇒ rotated:true + missed:true" +
        "（reason=file_shrank|file_replaced|mtime_went_backwards），读取窗口重置到尾部；绝不静默当成「没有新日志」。" +
        "不传 = 旧的尾部读语义（无缺口声明）。",
    ),
  sinceMtimeMs: z.number().optional().describe("日志字节游标：上次返回的 logStat.mtimeMs（与 sinceInode 一起识别文件被换）"),
  sinceInode: z.number().optional().describe("日志字节游标：上次返回的 logStat.inode；0 = 该文件系统不提供 inode，此时不做 inode 判定。**必须原样回灌，不要做算术** —— NTFS inode 是 64 位、可超过 2^53，手工 +1 在 double 下会退化成空操作（2026-11-04 实测事故：游标被误判为未换文件）"),
  waitForPattern: z
    .string()
    .optional()
    .describe(
      "正则源字符串（不带 flags）：轮询日志直到命中或 waitMs 超时；不传 = 不等待。" +
        "匹配窗口 = 本次读数窗口（传了 sinceOffset 就是增量，否则是尾部 maxLines/maxBytes 窗口）。",
    ),
  waitMs: z
    .number()
    .optional()
    .describe("有界等待毫秒数，默认 0（不等待），硬顶 60000；超时返回 matched:false + waitTimedOut:true，不得读成成功"),
});

function jsonResult(obj: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(obj, null, 2) }] };
}

export function registerWaveExtensions(
  server: McpServer,
  rejectToolPreflight: <T extends { ok: false }>(payload: T) => CallToolResult,
): void {
  // ── Wave B: P0 tools ─────────────────────────────────────────────────────
  server.registerTool(
    "query_registry",
    {
      title: "Query Vanilla Registry IDs",
      description:
        "查询 Vanilla 注册表资源 ID（minecraft:stone）。nameLayer=registry_id；类/方法映射请用 convert_mapping。" +
        "【边界】不是模组 DeferredRegister / Fabric Registry。",
      inputSchema: queryRegistrySchema,
    },
    async (args): Promise<CallToolResult> => jsonResult(queryRegistry(args)),
  );

  server.registerTool(
    "mixin_analyze",
    {
      title: "Deep Mixin injection analysis",
      description: MIXIN_ANALYZE_DESCRIPTION,
      inputSchema: mixinAnalyzeSchema,
    },
    async (args): Promise<CallToolResult> => jsonResult(await mixinAnalyze(args)),
  );

  server.registerTool(
    "audit_resources",
    {
      title: "Audit mod resource pack graph",
      description:
        "静态检查模型引用的纹理、孤儿纹理、modId 命名等问题。可传 resourceRoot，或 projectPath（从 fabric.mod.json / mods.toml 推 assets/<modid>）。",
      inputSchema: auditResourcesSchema,
    },
    async (args): Promise<CallToolResult> => jsonResult(auditResources(args)),
  );

  server.registerTool(
    "validate_datapack_json",
    {
      title: "Validate datapack JSON (lite schema)",
      description:
        "recipe / loot_table / advancement / tag 的精简 JSON 校验。" +
        "minecraft:crafting_special_* 与 smithing_trim 等无 result 不报错；普通 crafting_shaped 缺 result 仍报。" +
        "【边界】不是全 pack_format 官方 schema。",
      inputSchema: validateDatapackJsonSchema,
    },
    async (args): Promise<CallToolResult> => jsonResult(validateDatapackJson(args)),
  );

  server.registerTool(
    "get_workflow_template",
    {
      title: "Get workflow template (Prompt fallback)",
      description:
        "返回与 MCP Prompt 同名的工作流全文；Cursor 等仅支持 tools 时使用。" +
        "仅在用户要走**完整流程**时调用（新建方块/物品/方块实体/实体/GUI/Mixin/世界生成/配置/GameTest/崩溃分诊/移植/从零构建/环境搭建/真机循环/发布/汉化/反编译研究等 17 场景，与根 AGENTS.md 逐字对齐）；纯改代码、补方法、查文档走规则 + Skill + `search_*_docs`，不要先调工作流。" +
        "模板是人在环步骤清单：创意/兼容/API/性能/调试由用户拍板；写盘、Gradle、拷 jar、上传须确认，不是无人值守编排器。",
      inputSchema: getWorkflowTemplateSchema,
    },
    async ({ name }): Promise<CallToolResult> => jsonResult(getWorkflowTemplate(name)),
  );

  server.registerTool(
    "localize_mod",
    {
      title: "Localize mod lang (diff / draft / jar pack)",
      description:
        "自有模组 diff/draft_zh，或第三方 jar extract/pack_draft。无机器翻译；标 needsTranslation。" +
        "无 en_us 时回退其它语言文件作源。默认只返回文本/files，不写盘。",
      inputSchema: localizeModSchema,
    },
    async (args): Promise<CallToolResult> => jsonResult(localizeMod(args)),
  );

  server.registerTool(
    "list_knowledge_resources",
    {
      title: "List MCP knowledge resource URIs",
      description: "列出 mcskill:// 资源 URI；配合 read_knowledge_resource 读取正文。",
      inputSchema: listKnowledgeResourcesSchema,
    },
    async (): Promise<CallToolResult> => jsonResult({ resources: listKnowledgeResources() }),
  );

  server.registerTool(
    "read_knowledge_resource",
    {
      title: "Read knowledge resource by URI",
      description: READ_KNOWLEDGE_RESOURCE_DESCRIPTION,
      inputSchema: readKnowledgeResourceSchema,
    },
    async ({ uri }): Promise<CallToolResult> => jsonResult(readKnowledgeResource(uri)),
  );

  // ── Wave C: generators ───────────────────────────────────────────────────

  server.registerTool("generate_model", {
    title: "Generate block model JSON templates",
    description: GENERATE_MODEL_DESCRIPTION,
    inputSchema: generateModelSchema,
  }, async (a) =>
    jsonResult(
      maybeWriteGeneratorResult(generateModel(a.modId, a.blockName, a.version, a.kind), {
        write: a.write,
        confirmed: a.confirmed,
        projectPath: a.projectPath,
      }),
    ));

  server.registerTool("generate_lang", {
    title: "Generate en_us + zh_cn lang JSON",
    description: "Generate en_us + zh_cn lang JSON。version 必填。骨架不随 pack_format 变。返回 en_us/zh_cn lang JSON 骨架与 suggestedPath；默认不写盘。可选 write+confirmed 走沙箱。",
    inputSchema: generateLangSchema,
  }, async (a) =>
    jsonResult(
      maybeWriteGeneratorResult(generateLang(a.modId, a.entries, a.version), {
        write: a.write,
        confirmed: a.confirmed,
        projectPath: a.projectPath,
      }),
    ));

  server.registerTool("generate_network_packet", {
    title: "Generate network packet skeleton",
    description: GENERATE_NETWORK_PACKET_DESCRIPTION,
    inputSchema: generateNetworkPacketSchema,
  }, async (a) =>
    jsonResult(
      maybeWriteGeneratorResult(generateNetworkPacket(a.modId, a.packetName, a.platform), {
        write: a.write,
        confirmed: a.confirmed,
        projectPath: a.projectPath,
      }, { singleFileName: `${a.packetName.replace(/[^A-Za-z0-9_]/g, "")}Packet.java` }),
    ));

  server.registerTool("generate_capability", {
    title: "Generate Capability / DataAttachment skeleton",
    description: GENERATE_CAPABILITY_DESCRIPTION,
    inputSchema: generateCapabilitySchema,
  }, async (a) =>
    jsonResult(
      maybeWriteGeneratorResult(generateCapability(a.modId, a.name, a.platform, a.version), {
        write: a.write,
        confirmed: a.confirmed,
        projectPath: a.projectPath,
      }, { singleFileName: `${a.name.replace(/[^A-Za-z0-9_]/g, "")}Capability.java` }),
    ));

  server.registerTool("generate_config", {
    title: "Generate config spec skeleton",
    description: GENERATE_CONFIG_DESCRIPTION,
    inputSchema: generateConfigSchema,
  }, async (a) =>
    jsonResult(
      maybeWriteGeneratorResult(generateConfig(a.modId, a.loader, a.version, a.library), {
        write: a.write,
        confirmed: a.confirmed,
        projectPath: a.projectPath,
      }, { singleFileName: "ModConfig.java" }),
    ));

  server.registerTool("generate_entity_renderer", {
    title: "Generate entity renderer skeleton",
    description:
      "Generate entity renderer skeleton。platform 与 version 必填。当前支持 forge 1.18.2 / forge 1.19.4 / forge 1.20.1 / forge 1.20.4 / neoforge 26.1。" +
      "fabric/quilt 直接 error。返回实体渲染器骨架与 suggestedPath；默认不写盘。可选 write+confirmed 走沙箱。",
    inputSchema: generateEntityRendererSchema,
  }, async (a) =>
    jsonResult(
      maybeWriteGeneratorResult(generateEntityRenderer(a.modId, a.entityName, a.platform, a.version), {
        write: a.write,
        confirmed: a.confirmed,
        projectPath: a.projectPath,
      }, { singleFileName: `${a.entityName.replace(/[^A-Za-z0-9_]/g, "")}Renderer.java` }),
    ));

  server.registerTool("generate_worldgen", {
    title: "Generate worldgen JSON templates",
    description:
      "Generate worldgen JSON templates。platform 与 version 必填。当前支持 forge / neoforge 的 feature JSON，以及 fabric / quilt 仅 configured_feature / placed_feature（禁止 forge biome_modifier）。无模板时 errors 列出支持档。返回骨架与 suggestedPath；默认不写盘。可选 write+confirmed 走沙箱。",
    inputSchema: generateWorldgenSchema,
  }, async (a) =>
    jsonResult(
      maybeWriteGeneratorResult(generateWorldgen(a.modId, a.featureName, a.platform, a.version), {
        write: a.write,
        confirmed: a.confirmed,
        projectPath: a.projectPath,
      }),
    ));

  server.registerTool("analyze_build_log", {
    title: "Analyze Gradle / javac build log",
    description: ANALYZE_BUILD_LOG_DESCRIPTION,
    inputSchema: analyzeBuildLogSchema,
  }, async (a) => jsonResult(analyzeBuildLog(a)));

  // ── Wave C: diagnostics ──────────────────────────────────────────────────
  server.registerTool("analyze_log", {
    title: "Analyze game / crash log excerpt",
    description: ANALYZE_LOG_DESCRIPTION,
    inputSchema: analyzeLogSchema,
  }, async (a) => jsonResult(analyzeLog(a)));

  server.registerTool("get_migration_guide", {
    title: "Get built-in migration guide summary",
    description: GET_MIGRATION_GUIDE_DESCRIPTION,
    inputSchema: getMigrationGuideSchema,
  }, async (a) => jsonResult(getMigrationGuide(a.route, { full: a.full, platform: a.platform, section: a.section })));

  server.registerTool("check_dependencies", {
    title: "Check Gradle / mods.toml dependency hints",
    description:
      "根据 build.gradle / mods.toml / fabric.mod.json / quilt.mod.json / litemod.json / riftmod.json / 基岩 manifest 提示依赖问题：loader 判定、" +
      "库模组识别（library-catalog 接线）、跨加载器冲突（owo/CCA/Polymer/Trinkets 等）与陷阱。" +
      "Quilt 在 Fabric 前；LiteLoader 混合只认 net.minecraftforge.gradle.liteloader。" +
      "【边界】启发式 + catalog，不是 Gradle 依赖解析器；未收录库可能漏报。",
    inputSchema: checkDependenciesSchema,
  }, async (a) => jsonResult(checkDependencies(a.buildGradle ?? "", a.modsToml, a.fabricModJson, a.neoModsToml, {
    quiltModJson: a.quiltModJson,
    litemodJson: a.litemodJson,
    riftmodJson: a.riftmodJson,
    addonManifest: a.addonManifest,
    projectPath: a.projectPath,
  })));

  // ── 库 skill 解析（2026-09-17 提级：CLI `lib resolve` ↔ MCP 同一 core）──────────
  server.registerTool("resolve_lib_skills", {
    title: "Resolve lib skills for (platform, mcVersion)",
    description: RESOLVE_LIB_SKILLS_DESCRIPTION,
    inputSchema: resolveLibSkillsSchema,
  }, async (a) => jsonResult(resolveLibSkills({ platform: a.platform, mcVersion: a.mcVersion, version: a.version })));

  server.registerTool(
    "mc_skill_update",
    {
      title: "Check / apply MC_skill tooling+data updates",
      description:
        "检查 GitHub Release 是否有新版本；确认后可更新 tooling（git ff-only + npm build）与 data（zip+SHA256）。" +
        "默认 channel=stable（忽略预发布）。apply 默认 dryRun；真写需 confirmed=true + MC_SKILL_ALLOW_WRITE=1 + MC_SKILL_PROJECT_ROOT=仓库根。**注意：data 侧 dryRun 只保证不写 data/ —— 它仍会把整包下进 cache 并算 SHA256（枚举中央目录必须拿到 zip），steps 里会披露实际下载量。**",
      inputSchema: mcSkillUpdateSchema,
    },
    async (args): Promise<CallToolResult> => jsonResult(await mcSkillUpdate(args)),
  );

  server.registerTool(
    "download_official_mdk",
    {
      title: "Download official MDK (pinned commit, cache only)",
      description: DOWNLOAD_OFFICIAL_MDK_DESCRIPTION,
      inputSchema: downloadOfficialMdkSchema,
    },
    async (args): Promise<CallToolResult> => jsonResult(await downloadOfficialMdk(args)),
  );

  server.registerTool(
    "lookup_obfuscated",
    {
      title: "Lookup obfuscated / intermediary mapping (crash-log deobfuscation)",
      description:
        "崩溃日志反混淆：单 token 反查混淆短名（er）/ intermediary（method_6032）/ SRG（func_110143_aJ）→ yarn 可读名 + ownerClass + descriptor。\n" +
        "方法优先 → 字段 → 类；多命中返回 AMBIGUOUS。26.1+ 无混淆层，返回 UNOBFUSCATED_NO_YARN。",
      inputSchema: lookupObfuscatedSchema,
    },
    async (args): Promise<CallToolResult> => jsonResult(lookupObfuscated(args)),
  );

  // ── Wave C: decompile tools (T2) ───────────────────────────────────────────
  server.registerTool(
    "get_minecraft_source",
    {
      title: "Get decompiled Minecraft source (on-demand download + remap)",
      description:
        "按需下载/重映射/反编译真实 MC 源码并返回类源码片段（支持行区间）。默认零下载：仅显式调用才下载到 $MC_SKILL_CACHE。\n" +
        "支持矩阵：1.14–1.21.11 → yarn（两步 remap official→intermediary→named）或 mojmap；26.1+ → mojmap-only（免 remap）。\n" +
        "首次约 3–10 分钟，同版本缓存命中 <1s。需 Java 17+；缺失时返回 TOOLCHAIN_MISSING 安装指引。\n" +
        "⚠️ 仅当需要完整源码/反编译时才用本工具；仅查方法签名请用 query_api / get_method_params\n" +
        "⚠️ 下载量大。1.16.5–1.20.4 Vanilla 签名用 query_api；平台 API 用 search_*_docs；26.1+ 无 query_api 索引。",
      inputSchema: getMinecraftSourceSchema,
    },
    async (args): Promise<CallToolResult> => jsonResult(await getMinecraftSourceHandler(args)),
  );

  server.registerTool(
    "analyze_mod_jar",
    {
      title: "Analyze mod jar metadata (fabric/forge/neoforge)",
      description: ANALYZE_MOD_JAR_DESCRIPTION,
      inputSchema: analyzeModJarSchema,
    },
    async (args): Promise<CallToolResult> => jsonResult(analyzeModJarHandler(args)),
  );

  server.registerTool(
    "decompile_mod_jar",
    {
      title: "Decompile mod jar with VineFlower (on-demand)",
      description:
        "按需反编译本地 mod jar → $MC_SKILL_CACHE/decompiled-mods/<modId>/<version>-<jarSha512_12>/，返回源码树摘要。\n" +
        "可选 remap（需匹配 MC 版本；26.1+ 免 remap）。需 Java 17+（VineFlower）；默认零下载（仅显式调用时下载工具 jar）。\n" +
        "⚠️ 仅当需要完整源码/反编译时才用本工具；仅查方法签名请用 query_api / get_method_params\n" +
        "⚠️ 下载量大。不给 jar 元数据（用 analyze_mod_jar）；26.1+ Vanilla 签名不要指望 query_api。",
      inputSchema: decompileModJarSchema,
    },
    async (args): Promise<CallToolResult> => jsonResult(await decompileModJarHandler(args)),
  );

  server.registerTool(
    "search_mod_code",
    {
      title: "Search already-decompiled mod source (grep)",
      description:
        "对已反编译的模组源码做行级检索（子串或正则），返回 file:line 命中。\n" +
        "入口二选一：decompiledDir（反编译目录）或 jarPath（须先 decompile_mod_jar 并缓存）。纯 Node，无 Java 需求。\n" +
        "⚠️ 仅当需要完整源码/反编译时才用本工具；仅查方法签名请用 query_api / get_method_params\n" +
        "⚠️ 源码未反编译时返回 NOT_DECOMPILED，不会自动 decompile（jar 文件本身不存在才是 NOT_FOUND）。",
      inputSchema: searchModCodeSchema,
    },
    async (args): Promise<CallToolResult> => jsonResult(searchModCodeHandler(args)),
  );

  // ── Wave D: 字节码级校验（T4）──────────────────────────────────────────────
  server.registerTool(
    "validate_at",
    {
      title: "Validate Forge Access Transformer against client jar bytecode",
      description: VALIDATE_AT_DESCRIPTION,
      inputSchema: validateAtSchema,
    },
    async (args): Promise<CallToolResult> => jsonResult(validateAtHandler(args)),
  );

  server.registerTool(
    "validate_aw",
    {
      title: "Validate Fabric Access Widener against client jar bytecode",
      description: VALIDATE_AW_DESCRIPTION,
      inputSchema: validateAwSchema,
    },
    async (args): Promise<CallToolResult> => jsonResult(validateAwHandler(args)),
  );

  server.registerTool(
    "query_loader_api",
    {
      title: "Query loader / modding API class (not Vanilla query_api)",
      description:
        "查询 Forge/NeoForge/Fabric-API/QSL 等 loader 摘要中的类与 MethodInfo。必填 platform+minecraftVersion，无默认 1.20.1。" +
        "不是 query_api（Parchment Vanilla）。found:false 不代表游戏里没有该类。LiteLoader/Rift/ModLoader 无摘要时 PLATFORM_SKIPPED（可 ingest）。",
      inputSchema: queryLoaderApiSchema,
    },
    async (args): Promise<CallToolResult> => jsonResult(queryLoaderApi(args)),
  );
  server.registerTool(
    "search_loader_api",
    {
      title: "Search loader-api FQCN index or list indexed packs",
      description:
        "在 loader-api-summaries 的 fqcnIndex 上子串搜索（limit 默认 20 封顶 50）。mode=list 列出已索引档、skipped、cache overlay。platform 与 minecraftVersion 必填（list 也不再默默全量）。",
      inputSchema: searchLoaderApiSchema,
    },
    async (args): Promise<CallToolResult> => jsonResult(searchLoaderApi(args)),
  );
  server.registerTool(
    "ingest_loader_api",
    {
      title: "Ingest a user-provided loader jar into cache overlay",
      description:
        "把用户自备的 LiteLoader/Rift/ModLoader（等官方不代下）jar 抽成摘要，只写 $MC_SKILL_CACHE/loader-api-summaries overlay，禁止写仓库 data/。" +
        "jarPath 绝对路径 + mappingsVersion 必填。默认 dryRun。" +
        "同一平台有多套构件时用 library 选后缀（fabric 的 loader jar 传 library=fabric ⇒ 写 <ver>-fabric 槽位；不传则固定写第一个候选键 <ver>-fabric-api ⇒ 拿 loader jar 不传 library 会覆盖 API 摘要）。",
      inputSchema: ingestLoaderApiSchema,
    },
    async (args): Promise<CallToolResult> => jsonResult(await ingestLoaderApi(args)),
  );
  server.registerTool(
    "detect_mod_project",
    {
      title: "Detect mod loader / MC version / platform pack",
      description: DETECT_MOD_PROJECT_DESCRIPTION,
      inputSchema: detectModProjectSchema,
    },
    async (args): Promise<CallToolResult> => jsonResult(detectModProject(args)),
  );
  server.registerTool(
    "activate_platform_pack",
    {
      title: "Activate platform rules for session or write into a mod project",
      description: ACTIVATE_PLATFORM_PACK_DESCRIPTION,
      inputSchema: activatePlatformPackSchema,
    },
    async (args): Promise<CallToolResult> => jsonResult(activatePlatformPack(args)),
  );
  server.registerTool(
    "check_publish_ready",
    {
      title: "Check publish checklist (no upload)",
      description:
        "发布前机器检查：硬检查 license/version 字段与 build/libs 是否像正式 jar；并读 community_knowledge/authored/publishing.md 的发布前清单，缺项只给 warning。默认不写盘、不上传、不调 Curse/Modrinth 发布 API。",
      inputSchema: checkPublishReadySchema,
    },
    async (args): Promise<CallToolResult> => jsonResult(checkPublishReady(args)),
  );
  server.registerTool(
    "inspect_runtime",
    {
      title: "Inspect latest.log / crash-reports (log-based, no JVM attach)",
      description:
        "日志型 runtime inspector。优先只读用户确认的 logsDir/crashReportsDir；否则在 projectPath 下有界探测 run/logs、runs/client/logs、build/run/logs。" +
        "禁止向上走到盘符根、禁止全盘。默认只读文件尾部 N 行并设字节上限。" +
        "支持字节游标 sinceOffset：返回 nextOffset/missed/rotated/reason，文件变小或被换时显式披露缺口（rotated+missed，窗口重置到尾部），绝不静默当成「没有新日志」。" +
        "支持有界等待 waitForPattern+waitMs（默认 0 不等待，硬顶 60000ms）：超时返回 matched:false + waitTimedOut:true。" +
        "复用 analyze_log / crash_analyze。不做 JDWP attach。",
      inputSchema: inspectRuntimeSchema,
    },
    async (args): Promise<CallToolResult> => jsonResult(inspectRuntime(args)),
  );

  // ── Wave B: Prompts + Resources (protocol) ───────────────────────────────
  for (const [name, meta] of Object.entries(WORKFLOW_TEMPLATES)) {
    server.registerPrompt(
      name,
      { title: meta.title, description: `MC mod workflow: ${name}` },
      async () => ({
        messages: [
          {
            role: "user",
            content: { type: "text", text: getWorkflowTemplate(name).body ?? meta.body },
          },
        ],
      }),
    );
  }

  // ── 游玩自测（playtest）──────────────────────────────────────────────────

  server.registerTool(
    "generate_playtest_driver",
    {
      title: "Generate playtest driver skeleton (bridge-first)",
      description: GENERATE_PLAYTEST_DRIVER_DESCRIPTION,
      inputSchema: generatePlaytestDriverSchema,
    },
    async (a): Promise<CallToolResult> => {
      if (a.legacyGuiPilot) {
        const p = a.legacyGuiPilot;
        if (a.platform !== "modloader" || a.version !== "1.2.5"
          || (a.driverMode !== undefined && a.driverMode !== "external_bridge")
          || a.preflightOnly || a.guiCoverageOnly || a.liveCoverageOnly || a.liveSessionId !== undefined
          || a.plan !== undefined || !!a.enterWorld || a.watchPlan === true || a.write
          || p.slotDelta + p.inventoryDelta !== 0) {
          return { ...jsonResult({ok: false, code: "LEGACY_GUI_PILOT_UNSUPPORTED",
            message: "Use the standalone, source-only ModLoader 1.2.5 pilot: no write, plan, world auto-entry, near-live or matrix request; expect balanced slot/inventory deltas.",
          }), isError: true };
        }
        const files = Object.fromEntries(Object.entries(renderLegacyGui125Pilot(p)).map(
          ([key, contents]) => ["playtest/legacy-gui-pilot/" + key, contents],
        ));
        files["playtest/legacy-gui-pilot/contract.json"] = JSON.stringify({
          schema: "mc-skill/legacy-gui-pilot@1", target: "modloader/1.2.5", ...p,
          identity: "numeric_item_id_and_damage", mode: "standalone", runtimeVerification: "not_run",
        }, null, 2) + "\n";
        return jsonResult({ok: true, pilot: true, runtimeVerification: "not_run", files});
      }
      if (a.liveCoverageOnly) {
        const coverage = getLiveCoverage();
        const summary={
          movementSource:coverage.filter(r=>r.movement==="source_available").length,
          frameSource:coverage.filter(r=>r.localFrame==="source_available").length,
          exactCompiled:coverage.filter(r=>r.recordedOfflineEvidence==="exact_generated_compile").length,
          historicalLoaderCompiled:coverage.filter(r=>r.recordedOfflineEvidence==="generated_compile_historical_loader").length,
          nativeMovement:coverage.filter(r=>r.movementEvidence==="dedicated_client_observed").length,
          nativeFrames:coverage.filter(r=>r.frameEvidence==="dedicated_client_observed").length,
          nativeHeldStops:coverage.filter(r=>r.heldStopEvidence==="dedicated_client_observed").length,
          nativeFull:coverage.filter(r=>r.nativeRoundVerified).length,
        };
        return jsonResult({ok:true,count:coverage.length,summary,coverage,runtimeVerification:"not_run"});
      }
      if (a.guiCoverageOnly) {
        const coverage = getGuiCoverage();
        return jsonResult({ok: true, count: coverage.length, coverage, runtimeVerification: "not_run"});
      }
      const planContract = a.preflightOnly || a.plan?.length
        ? compilePlaytestSteps(a.plan ?? [], a)
        : undefined;
      if (a.preflightOnly || (planContract && !planContract.ok)) {
        const details = { preflightOnly: a.preflightOnly === true, planContract };
        return planContract?.ok === true
          ? { ...jsonResult({ ok: true, ...details }), isError: false }
          : rejectToolPreflight({ ok: false, ...details });
      }
      const generated = generatePlaytestDriver({ ...a, plan: planContract?.executablePlan ?? a.plan });
      if (planContract) {
        if (!generated.files?.["playtest/PlaytestQaDriver.java"] || generated.errors?.length) {
          return rejectToolPreflight({ ok: false, errors: generated.errors ?? ["No executable Java driver emitted."], planContract });
        }
        generated.files["playtest/step-contract.json"] = JSON.stringify(planContract, null, 2) + "\n";
      }
      return jsonResult({
        ...maybeWriteGeneratorResult(
          generated,
          { write: a.write, confirmed: a.confirmed, projectPath: a.projectPath },
          a.platform === "fabric" || a.platform === "quilt"
            ? { javaPrefix: a.useGameTestSourceSet ? "src/gametest/java" : "src/main/java" }
            : { javaPrefix: "src/main/java" },
        ),
        ...(planContract ? { planContract } : {}),
      });
    },
  );

  server.registerTool(
    "inspect_playtest_evidence",
    {
      title: "Inspect playtest evidence (three-state)",
      description: INSPECT_PLAYTEST_EVIDENCE_DESCRIPTION,
      inputSchema: inspectPlaytestEvidenceSchema,
    },
    async (a): Promise<CallToolResult> => jsonResult(inspectPlaytestEvidence(a)),
  );

  server.registerTool(
    "inspect_playtest_multi",
    {
      title: "Inspect multi-client playtest evidence (joint verdict)",
      description: INSPECT_PLAYTEST_MULTI_DESCRIPTION,
      inputSchema: inspectPlaytestMultiSchema,
    },
    async (a): Promise<CallToolResult> => jsonResult(inspectPlaytestMulti(a)),
  );

  // ── 服务端面（Paper 插件）——**独立面，不是模组平台的第 11 档** ──────────────
  // 只吐文本、由 maybeWriteGeneratorResult 统一处理落盘（与模组面生成器同范式）。
  server.registerTool(
    "generate_paper_plugin",
    {
      title: "Generate Paper plugin skeleton (server-side face)",
      description: GENERATE_PAPER_PLUGIN_DESCRIPTION,
      inputSchema: generatePaperPluginSchema,
    },
    async (a): Promise<CallToolResult> =>
      jsonResult(maybeWriteGeneratorResult(generatePaperPlugin(a))),
  );

  // 服务端面 driver —— 与客户端 driver 的关系是「证据契约复用、执行面另造」。
  server.registerTool(
    "generate_playtest_server_driver",
    {
      title: "Generate playtest driver (server-side / Paper)",
      description: GENERATE_PLAYTEST_SERVER_DRIVER_DESCRIPTION,
      inputSchema: generatePlaytestServerDriverSchema,
    },
    async (a): Promise<CallToolResult> =>
      jsonResult(maybeWriteGeneratorResult(generatePlaytestServerDriver(a))),
  );

  server.registerTool(
    "playtest_intent",
    {
      title: "Playtest intent (read observation / write intent mailbox)",
      description: PLAYTEST_INTENT_DESCRIPTION,
      inputSchema: playtestIntentSchema,
    },
    async (a): Promise<CallToolResult> => jsonResult(playtestIntent(a)),
  );

  server.registerTool(
    "playtest_live",
    {title: "Observe or control one isolated Minecraft test window", description: PLAYTEST_LIVE_DESC, inputSchema: playtestLiveSchema},
    async (args): Promise<CallToolResult> => {
      const result = await playtestLive(args);
      return {...jsonResult(result), isError: !result.ok};
    },
  );

  server.registerTool(
    "playtest_bridge",
    {
      title: "Call BlackBoxPro playtest bridge",
      description: PLAYTEST_BRIDGE_DESCRIPTION,
      inputSchema: playtestBridgeSchema,
    },
    async (a): Promise<CallToolResult> => jsonResult(await callPlaytestBridge(a)),
  );

  for (const res of listKnowledgeResources()) {
    if (res.uri.startsWith("mcskill://workflow/")) continue;
    if (res.uri.startsWith("mcskill://community/")) continue;
    server.registerResource(
      res.name,
      res.uri,
      { description: res.description, mimeType: "text/plain" },
      async (uri) => {
        const href = typeof uri === "string" ? uri : uri.href;
        const body = readKnowledgeResource(href);
        return {
          contents: [
            {
              uri: href,
              mimeType: body.mimeType,
              text: body.text,
            },
          ],
        };
      },
    );
  }

  // ── knowledge/ 面（2026-10-24）─────────────────────────────────────────────
  //
  // 为什么用 **ResourceTemplate** 而不是逐条 registerResource：
  //   knowledge/ 散布 58 档、合计 300+ 篇。逐条注册会把 resources/list 撑到几百条，
  //   客户端拿到的那份清单本身就是常驻开销，且与「按需读」的初衷相反。
  //   模板只需一条登记，正文在 resources/read 时才读盘 —— 这才是不读不占的形态。
  //
  // 两种 URI 形态（与 knowledgeRel 一一对应）：
  //   mcskill://knowledge/<平台>/<精确版本>/<类别>/<文件>   （forge|fabric|neoforge|quilt|liteloader|rift|modloader）
  //   mcskill://knowledge/bedrock/<类别>/<文件>             （bedrock 是平档，无版本段）
  // 类别白名单：antipatterns / common / porting / version-changes。
  {
    const packs = listKnowledgePackNames();
    const template = new ResourceTemplate("mcskill://knowledge/{a}/{b}/{c}/{d}", {
      // list 省略 = 本模板不参与 resources/list 枚举（避免几百条刷屏）；
      // 逐篇清单仍可由 list_knowledge_resources 工具或按模板读来拿。
      list: undefined,
    });
    server.registerResource(
      "knowledge",
      template,
      {
        description:
          `平台档 knowledge/ 面（共 ${packs.length} 档：${packs.slice(0, 6).join(", ")}${packs.length > 6 ? " …" : ""}）。` +
          "按 mcskill://knowledge/<平台>/<精确版本>/<类别>/<文件> 读；bedrock 为 mcskill://knowledge/bedrock/<类别>/<文件>。" +
          "类别限 antipatterns / common / porting / version-changes（不带 .md 后缀）。按需读取，不读不占上下文。",
        mimeType: "text/markdown",
      },
      async (uri) => {
        const href = typeof uri === "string" ? uri : uri.href;
        const body = readKnowledgeResource(href);
        return {
          contents: [
            {
              uri: href,
              mimeType: body.mimeType,
              text: body.text,
            },
          ],
        };
      },
    );
  }
}

/** Wave 工具 schema 清单（供 CLI list-tools / schema 驱动解析；与上方注册共用同一 schema 常量）。description 需与上方 registerTool 保持一致。 */
export const waveToolSchemas: Array<{ name: string; description: string; inputSchema: z.ZodTypeAny }> = [
  { name: "query_registry", description: "查询 Vanilla 注册表资源 ID（minecraft:stone）。nameLayer=registry_id；类/方法映射请用 convert_mapping。【边界】不是模组 DeferredRegister / Fabric Registry。", inputSchema: queryRegistrySchema },
  { name: "mixin_analyze", description: MIXIN_ANALYZE_DESCRIPTION, inputSchema: mixinAnalyzeSchema },
  { name: "audit_resources", description: "静态检查模型引用的纹理、孤儿纹理、modId 命名等问题。可传 resourceRoot，或 projectPath（从 fabric.mod.json / mods.toml 推 assets/<modid>）。", inputSchema: auditResourcesSchema },
  { name: "validate_datapack_json", description: "recipe / loot_table / advancement / tag 的精简 JSON 校验。minecraft:crafting_special_* 与 smithing_trim 等无 result 不报错；普通 crafting_shaped 缺 result 仍报。【边界】不是全 pack_format 官方 schema。", inputSchema: validateDatapackJsonSchema },
  { name: "get_workflow_template", description: "返回与 MCP Prompt 同名的工作流全文；Cursor 等仅支持 tools 时使用。仅在用户要走**完整流程**时调用（新建方块/物品/方块实体/实体/GUI/Mixin/世界生成/配置/GameTest/崩溃分诊/移植/从零构建/环境搭建/真机循环/发布/汉化/反编译研究等 17 场景，与根 AGENTS.md 逐字对齐）；纯改代码、补方法、查文档走规则 + Skill + `search_*_docs`，不要先调工作流。模板是人在环步骤清单：创意/兼容/API/性能/调试由用户拍板；写盘、Gradle、拷 jar、上传须确认，不是无人值守编排器。", inputSchema: getWorkflowTemplateSchema },
  { name: "localize_mod", description: "自有模组 diff/draft_zh，或第三方 jar extract/pack_draft。无机器翻译；标 needsTranslation。无 en_us 时回退其它语言文件作源。默认只返回文本/files，不写盘。", inputSchema: localizeModSchema },
  { name: "list_knowledge_resources", description: "列出 mcskill:// 资源 URI；配合 read_knowledge_resource 读取正文。", inputSchema: listKnowledgeResourcesSchema },
  { name: "read_knowledge_resource", description: READ_KNOWLEDGE_RESOURCE_DESCRIPTION, inputSchema: readKnowledgeResourceSchema },
  { name: "generate_model", description: GENERATE_MODEL_DESCRIPTION, inputSchema: generateModelSchema },
  { name: "generate_lang", description: "Generate en_us + zh_cn lang JSON。version 必填。骨架不随 pack_format 变。返回 en_us/zh_cn lang JSON 骨架与 suggestedPath；默认不写盘。可选 write+confirmed 走沙箱。", inputSchema: generateLangSchema },
  { name: "generate_network_packet", description: GENERATE_NETWORK_PACKET_DESCRIPTION, inputSchema: generateNetworkPacketSchema },
  { name: "generate_capability", description: GENERATE_CAPABILITY_DESCRIPTION, inputSchema: generateCapabilitySchema },
  { name: "generate_config", description: GENERATE_CONFIG_DESCRIPTION, inputSchema: generateConfigSchema },
  { name: "generate_entity_renderer", description: "Generate entity renderer skeleton。platform 与 version 必填。当前支持 forge 1.18.2 / forge 1.19.4 / forge 1.20.1 / forge 1.20.4 / neoforge 26.1。fabric/quilt 直接 error。返回实体渲染器骨架与 suggestedPath；默认不写盘。可选 write+confirmed 走沙箱。", inputSchema: generateEntityRendererSchema },
  { name: "generate_worldgen", description: "Generate worldgen JSON templates。platform 与 version 必填。当前支持 forge / neoforge 的 feature JSON，以及 fabric / quilt 仅 configured_feature / placed_feature（禁止 forge biome_modifier）。无模板时 errors 列出支持档。返回骨架与 suggestedPath；默认不写盘。可选 write+confirmed 走沙箱。", inputSchema: generateWorldgenSchema },
  { name: "analyze_build_log", description: ANALYZE_BUILD_LOG_DESCRIPTION, inputSchema: analyzeBuildLogSchema },
  { name: "analyze_log", description: ANALYZE_LOG_DESCRIPTION, inputSchema: analyzeLogSchema },
  { name: "get_migration_guide", description: GET_MIGRATION_GUIDE_DESCRIPTION, inputSchema: getMigrationGuideSchema },
  { name: "download_official_mdk", description: DOWNLOAD_OFFICIAL_MDK_DESCRIPTION, inputSchema: downloadOfficialMdkSchema },
  { name: "check_dependencies", description: "根据 build.gradle / mods.toml / fabric.mod.json / quilt.mod.json / litemod.json / riftmod.json / 基岩 manifest 提示依赖问题：loader 判定、库模组识别（library-catalog 接线）、跨加载器冲突（owo/CCA/Polymer/Trinkets 等）与陷阱。Quilt 在 Fabric 前；LiteLoader 混合只认 net.minecraftforge.gradle.liteloader。【边界】启发式 + catalog，不是 Gradle 依赖解析器；未收录库可能漏报。", inputSchema: checkDependenciesSchema },
  { name: "mc_skill_update", description: "检查 GitHub Release 是否有新版本；确认后可更新 tooling（git ff-only + npm build）与 data（zip+SHA256）。默认 channel=stable（忽略预发布）。apply 默认 dryRun；真写需 confirmed=true + MC_SKILL_ALLOW_WRITE=1 + MC_SKILL_PROJECT_ROOT=仓库根。**注意：data 侧 dryRun 只保证不写 data/ —— 它仍会把整包下进 cache 并算 SHA256（枚举中央目录必须拿到 zip），steps 里会披露实际下载量。**", inputSchema: mcSkillUpdateSchema },
  { name: "lookup_obfuscated", description: "崩溃日志反混淆：单 token 反查混淆短名（er）/ intermediary（method_6032）/ SRG（func_110143_aJ）→ yarn 可读名 + ownerClass + descriptor。\n方法优先 → 字段 → 类；多命中返回 AMBIGUOUS。26.1+ 无混淆层，返回 UNOBFUSCATED_NO_YARN。", inputSchema: lookupObfuscatedSchema },
  { name: "get_minecraft_source", description: "按需下载/重映射/反编译真实 MC 源码并返回类源码片段（支持行区间）。默认零下载：仅显式调用才下载到 $MC_SKILL_CACHE。\n支持矩阵：1.14–1.21.11 → yarn（两步 remap official→intermediary→named）或 mojmap；26.1+ → mojmap-only（免 remap）。\n首次约 3–10 分钟，同版本缓存命中 <1s。需 Java 17+；缺失时返回 TOOLCHAIN_MISSING 安装指引。\n⚠️ 仅当需要完整源码/反编译时才用本工具；仅查方法签名请用 query_api / get_method_params\n⚠️ 下载量大。1.16.5–1.20.4 Vanilla 签名用 query_api；平台 API 用 search_*_docs；26.1+ 无 query_api 索引。", inputSchema: getMinecraftSourceSchema },
  { name: "analyze_mod_jar", description: ANALYZE_MOD_JAR_DESCRIPTION, inputSchema: analyzeModJarSchema },
  { name: "decompile_mod_jar", description: "按需反编译本地 mod jar → $MC_SKILL_CACHE/decompiled-mods/<modId>/<version>-<jarSha512_12>/，返回源码树摘要。\n可选 remap（需匹配 MC 版本；26.1+ 免 remap）。需 Java 17+（VineFlower）；默认零下载（仅显式调用时下载工具 jar）。\n⚠️ 仅当需要完整源码/反编译时才用本工具；仅查方法签名请用 query_api / get_method_params\n⚠️ 下载量大。不给 jar 元数据（用 analyze_mod_jar）；26.1+ Vanilla 签名不要指望 query_api。", inputSchema: decompileModJarSchema },
  { name: "search_mod_code", description: "对已反编译的模组源码做行级检索（子串或正则），返回 file:line 命中。\n入口二选一：decompiledDir（反编译目录）或 jarPath（须先 decompile_mod_jar 并缓存）。纯 Node，无 Java 需求。\n⚠️ 仅当需要完整源码/反编译时才用本工具；仅查方法签名请用 query_api / get_method_params\n⚠️ 源码未反编译时返回 NOT_DECOMPILED，不会自动 decompile（jar 文件本身不存在才是 NOT_FOUND）。", inputSchema: searchModCodeSchema },
  { name: "validate_at", description: VALIDATE_AT_DESCRIPTION, inputSchema: validateAtSchema },
  { name: "validate_aw", description: VALIDATE_AW_DESCRIPTION, inputSchema: validateAwSchema },
  { name: "query_loader_api", description: "查询 Forge/NeoForge/Fabric-API/QSL 等 loader 摘要中的类与 MethodInfo。必填 platform+minecraftVersion，无默认 1.20.1。不是 query_api（Parchment Vanilla）。found:false 不代表游戏里没有该类。LiteLoader/Rift/ModLoader 无摘要时 PLATFORM_SKIPPED（可 ingest）。", inputSchema: queryLoaderApiSchema },
  { name: "search_loader_api", description: "在 loader-api-summaries 的 fqcnIndex 上子串搜索（limit 默认 20 封顶 50）。mode=list 列出已索引档、skipped、cache overlay。platform 与 minecraftVersion 必填（list 也不再默默全量）。", inputSchema: searchLoaderApiSchema },
  { name: "ingest_loader_api", description: "把用户自备的 LiteLoader/Rift/ModLoader（等官方不代下）jar 抽成摘要，只写 $MC_SKILL_CACHE/loader-api-summaries overlay，禁止写仓库 data/。jarPath 绝对路径 + mappingsVersion 必填。默认 dryRun。同一平台有多套构件时用 library 选后缀（fabric 的 loader jar 传 library=fabric ⇒ 写 <ver>-fabric 槽位；不传则固定写第一个候选键 <ver>-fabric-api ⇒ 拿 loader jar 不传 library 会覆盖 API 摘要）。", inputSchema: ingestLoaderApiSchema },
  { name: "detect_mod_project", description: DETECT_MOD_PROJECT_DESCRIPTION, inputSchema: detectModProjectSchema },
  { name: "activate_platform_pack", description: ACTIVATE_PLATFORM_PACK_DESCRIPTION, inputSchema: activatePlatformPackSchema },
  { name: "check_publish_ready", description: "发布前机器检查：硬检查 license/version 字段与 build/libs 是否像正式 jar；并读 community_knowledge/authored/publishing.md 的发布前清单，缺项只给 warning。默认不写盘、不上传、不调 Curse/Modrinth 发布 API。", inputSchema: checkPublishReadySchema },
  { name: "inspect_runtime", description: "日志型 runtime inspector。优先只读用户确认的 logsDir/crashReportsDir；否则在 projectPath 下有界探测 run/logs、runs/client/logs、build/run/logs。禁止向上走到盘符根、禁止全盘。默认只读文件尾部 N 行并设字节上限。支持字节游标 sinceOffset：返回 nextOffset/missed/rotated/reason，文件变小或被换时显式披露缺口（rotated+missed，窗口重置到尾部），绝不静默当成「没有新日志」。支持有界等待 waitForPattern+waitMs（默认 0 不等待，硬顶 60000ms）：超时返回 matched:false + waitTimedOut:true。复用 analyze_log / crash_analyze。不做 JDWP attach。", inputSchema: inspectRuntimeSchema },
  { name: "generate_playtest_driver", description: GENERATE_PLAYTEST_DRIVER_DESCRIPTION, inputSchema: generatePlaytestDriverSchema },
  { name: "inspect_playtest_evidence", description: INSPECT_PLAYTEST_EVIDENCE_DESCRIPTION, inputSchema: inspectPlaytestEvidenceSchema },
  { name: "inspect_playtest_multi", description: INSPECT_PLAYTEST_MULTI_DESCRIPTION, inputSchema: inspectPlaytestMultiSchema },
  { name: "generate_paper_plugin", description: GENERATE_PAPER_PLUGIN_DESCRIPTION, inputSchema: generatePaperPluginSchema },
  { name: "generate_playtest_server_driver", description: GENERATE_PLAYTEST_SERVER_DRIVER_DESCRIPTION, inputSchema: generatePlaytestServerDriverSchema },
  { name: "playtest_intent", description: PLAYTEST_INTENT_DESCRIPTION, inputSchema: playtestIntentSchema },
  { name: "playtest_live", description: PLAYTEST_LIVE_DESC, inputSchema: playtestLiveSchema },
  { name: "playtest_bridge", description: PLAYTEST_BRIDGE_DESCRIPTION, inputSchema: playtestBridgeSchema },
  // F-8（2026-10-20）：本工具一直在 wave 面注册，schema 条目却留在 `tool-registry.ts` 的 `indexToolSchemas` 里
  // ⇒ 「index 清单 = index 注册」读代码会数错。移进本表使两表一一对应（42→43 条，与注册次数相等）。
  { name: "resolve_lib_skills", description: RESOLVE_LIB_SKILLS_DESCRIPTION, inputSchema: resolveLibSkillsSchema },
];
