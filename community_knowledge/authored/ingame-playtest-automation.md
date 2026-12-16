---
id: authored/ingame-playtest-automation
title: 游戏内自动游玩测试（agent 驱动与观察）
tags: [testing, playtest, agent, bridge, driver, screenshot, gametest, in-game, fabric, forge, neoforge, quilt, bedrock, legacy, hitl]
summary: 补 mc-ingame-iterate 缺的"进世界→驱动→观察→回灌"段。候选仓库与许可、driver 规范与坑位、全平台降级矩阵、受控启动治理；路线已定 = 借现成桥（BlackBoxPro，MIT，HTTP 直驱）为默认、进程内 driver 为备用（as-of 2026-09-29）。
mcHint: 全平台口径；现代 Java 档（Forge 1.17.1+ / NeoForge / Fabric / Quilt）可做进程内驱动，老加载器与基岩按矩阵降级；概念部分与版本无关
sourceKind: authored
---

# 游戏内自动游玩测试（agent 驱动与观察）

自写短文（as-of 2026-09-28/29；2026-09-29 增补桥路线）。定位：`mc-ingame-iterate` 工作流（真机测试与修复循环）已覆盖「要路径 → 装 jar → 用户启动 → 读日志 → 修码 → 重测」，缺的只在 **进世界 → 驱动 → 观察 → 回灌** 一段。**路线已定：借现成桥（BlackBoxPro，MIT，预编译 jar + HTTP 直驱）为默认；进程内临时 driver 为备用**；实现清单见文末。API 名一律以该档 `search_*_docs` 为准，本文不是 API 规范。

## 缺口定位（对着现有工作流）

| 闭环段 | 现状 | 证据 |
|--------|------|------|
| 构建验证 | `mc-build-mod` 1–7 步 | `mcp-server/src/prompts/templates.ts:77-88` |
| 装 jar 到实例 | agent 只列"要拷的文件+目标路径"，不擅写 | `templates.ts:117` |
| **起游戏 / 复现** | **用户手动**（"用同一启动器启动该隔离实例；复现问题"） | `templates.ts:118` |
| **游戏内操作** | **工具面零命中**（agent 无任何 in-game 动作工具）；官方**运行**面已有 5 档核实（跑法在，执行权不在） | 全仓扫词仅本文/索引/README 命中（as-of 2026-09-29；注意 `search_content` 默认跳过 dot 目录与 gitignored 的 `data/`，判"零命中"须换命令直扫）；运行面见 `forge/1.20.4/.cursor/skills/mc-gametest/SKILL.md:23,75`、`fabric/1.21.11/.cursor/skills/mc-gametest.md:46,47` |
| **观察（证据）** | 只有日志；`inspect_runtime` 只读 `latest.log` / crash-report，文件头明写"禁 JDWP attach、禁改游戏" | `mcp-server/src/runtime-inspect/index.ts:3,181` |
| 视觉面现状 | 像素级视觉断言无官方框架（手动清单 + 截图对比）；功能面有官方 GameTest（Fabric 1.21.10/1.21.11/26.1.2 等档另有客户端 gametest） | `authored/testing-automation.md:20`（2026-09-29 已更正，见该文文末记录） |
| 修复循环 | 修码 → `mc-build-mod` → 换 jar → 再测（人工节奏） | `templates.ts:120` |

⇒ 缺的 = **启动进世界 + 游戏内驱动 + 截图/状态观察 + 失败自动回灌**四件；其余环节不动。一句话：**本仓缺的不是 GameTest 知识，是「执行权（谁跑 Gradle / 起游戏）+ 手脚（in-game 动作桥）+ 证据面（截图 / 状态）」**。

## 候选仓库（as-of 2026-09-28，GitHub API / README 实测）

### A. 驱动规范（方法论）

- **grabartley/grabartley-plugins → `minecraft-modding:automated-qa`**：MIT，0★，Java，2026-08-17 建、2026-09-17 最后推送。
  **唯一把「进程内 driver 规范 + 坑位清单」写透的公开实现**：临时 driver 挂在客户端 tick 事件上（技能文档给出的 Fabric 侧形态为 `ClientTickEvents.END_CLIENT_TICK`）、走真实 UI 路径（`client.currentScreen.mouseClicked` / `keyPressed`，产生真实 C2S 包）、`ScreenshotRecorder.saveScreenshot(...)` 取帧缓冲、单机（集成服务器）与多人（专用服务器 + 多真实客户端）双模式、QA 通过后驱动必须 revert。
  边界：终点是"证据入 PR + 人工 QA 收口"，**不做自动修复**。
- marcusgreenwood/vibecraft：MIT，28★，10 commits。RPA 路线（`java.awt.Robot` 键入 `/runalltests` → 解析日志 → `test-result.txt`），AI 闭环靠 `.cursorrules` 约定。**只作对照**：依赖窗口焦点与辅助功能权限，脆弱。

### B. 游戏内"手脚"（可被 agent 调用的动作桥）

| 仓库 | 许可 / 热度 | 能做什么 | 边界 |
|------|-------------|----------|------|
| **YsGqHY/BlackBoxPro（2026-09-29 已选为默认手脚）** | MIT（LICENSE 原文），45★，Kotlin，2026-03 后无推送；**有预编译 jar**（v2.2.4-dev：fabric/neoforge 1.21.11+1.21.1、forge 1.12.2、plugin） | 内嵌 HTTP 直驱：`POST /execute`（`CommandMessage{id,action,params,delay,target}` → `ResponseMessage{id,status,message,data}`，HTTP 恒 200）+ `GET /status`（`ready` = 已进世界探针）；截图落 `<gameDir>/screenshots/blackboxpro/<player>/<testId>/<NNN>_*.png`；动作面**现扫 116 条**（README 自报 112，以 `/status.actions` 为准） | 源码级已核：**无鉴权 + 通配绑定 0.0.0.0**（门必须做在调用侧）；**`wait_until` 未实现**（只有 `wait`/`batch`/`delay`）；超时 = `failure + "Timeout after 10000ms"`（无专用码） |
| MCNeteaseDevs/ModPC-MCP-Tool | **无 license（不可复用代码）**，17★，网易官方 | MCP 直接接管中国版 ModPC 玩家（移动/寻路/建造/战斗/UI） | 仅 ModPC；需人工先开游戏进存档 |
| cuspymd/mcp-server-mod | CC0，10★ | Fabric mod 内嵌 HTTP MCP：`execute_commands` / `get_player_info` / `get_blocks_in_area` / `take_screenshot`（客户端模式） | 命令级操作，无游玩编排；MC 26.2 / Java 25 |
| chapmanjw/minecraft-java-fabric-claude-plugin | MIT，7★ | 世界操作 MCP（8765）+ **客户端第一人称画面 MCP**（8766 `view_capture`） | 面向"在游戏里建造"，不写 mod 源码；jar 按版本钉 |
| mc-agents 组织（**5 仓**：`mcp-server`/`bot-fabric`/`bot-azalea`/`bot-mineflayer`/`operator`） | 4×Apache-2.0 + 1×MIT（`bot-mineflayer`，已归档），全 0★，2026-09-11/13 建 | 有头 Fabric bot（视觉验证）与无头 azalea bot（Rust，批量/CI）分列 + K8s 弹性供给 | 架构对口，极早期 |

### C. 自主游玩（"在游戏里自己玩"半环）

- **zoyluoblue/mc_aiplayer（AIBot）**：MIT，155★，Fabric 1.21.3 **服务端真实玩家实体**（非 Mineflayer 账号）。
  架构最值得抄：**LLM 只选意图 → 确定性 Task 状态机执行 → 类型化 Goal + 后置条件判定完成**（tool / task / 代码行数为 **README 自报**：63 / 34 / ~32K LoC，未复核）；`strict_survival` 默认、fail-closed。局限：只做通用生存任务，不认识你的 mod 功能。
- mindcraft：MIT，5,811★，Mineflayer（协议级 bot）。**测不了客户端渲染 / Mixin 注入面**。
- Voyager（MineDojo）：MIT，"写 JS 技能 → 执行 → 报错回改"的迭代范式源头（技能代码，不是 mod 代码）。

### D. 写码→真机验证的完整闭环（产品级参照）

- newstarbar/ModCrafting：20★，**license 未声明**（GitHub API `license=null`；三方页称 GPLv3，未核实）。Electron/TS，Fabric 专用桌面环境；"图形化游戏测试：多实例 + 崩溃报告一键回传 AI 修复"。**自动进世界 / 自动断言未证实**。
- player.games（闭源 SaaS）：自然语言 → 最多 4 变体 → 逐个**真机启动**（Paper/Fabric/NeoForge）→ 崩溃读日志生成修复版 → 交付 jar + 源码；98.2% 通过率为**自报数据**，无第三方审计。
- MCDxAI/minecraft-dev-mcp（MIT，41★；反编译/映射证据，**不在游戏内**）；minecraft-developing-mcp（**PolyForm 非商业**，代码不可商用，避坑）。

## 机制选型（本仓口径）

- **首选：借现成桥（2026-09-29 采用）**——BlackBoxPro（MIT，预编译 jar，HTTP `:38081` 直驱）：动作面覆盖移动/GUI/战斗/容器/截图/查询，`/status.ready` 直接给"已进世界"；代价 = 第三方依赖 + 无鉴权/0.0.0.0（门做在调用侧）+ 无 `wait_until`（`await` 由我们轮询 `query_*` 自建）。
- **备用：进程内临时 driver**（grabartley 规范，见坑位清单）——确定性最高、不装第三方 mod；代价是每轮临时改被测工程并 revert。**2026-09-29 已落地，2026-10-01 起扩到全 1.20.1+ 平台矩阵**：`generate_playtest_driver` 在 **`PLAYTEST_VERIFIED_TIER` 列出的档**产出**可编译的真 driver**（`temporary_client_tick_driver`：自动进世界 → 静置 → 观察 state.json → 截图 → 断言 `inventory_contains` → `[QA] DONE/ERROR` + 撤除清单），签名**逐档** javap 实测；**该数组是唯一真源（正文别数档）**，表外平台/版本仍为结构壳（须先取证）。
- **架构参考：`in_jvm_player_agent`（AIBot 形态）**——「LLM 选意图 + 确定性 Task + 类型化后置条件」的架构。**已实现**（2026-10-01 定稿 v2，原记「未实现，留作后续」**已作废**）：在 `PLAYTEST_VERIFIED_TIER` 档上是**真执行器**（`intent` / `waitintent` 步骤族 + 菜单校验 + 原语展开 + 类型化后置条件），表外档只发 `playtest/intent-menu.json` 契约 + 结构壳。详细口径见本文「意图空间」与 README「路线 ③」，菜单单一真源 = 生成器的 `PLAYTEST_INTENTS`。
- **不推荐** OS 级 RPA（vibecraft 路线）：焦点/权限/缩放三重脆弱。
- **协议 bot（Mineflayer / Azalea）边界**：只能覆盖服务端行为与协议面；**客户端渲染、GUI、Mixin 注入面测不到**，不能当 driver 主路。

## 坑位清单（来源：automated-qa 技能文档，MIT；**1 / 2 / 3 / 9 已于 2026-09-29 本机真机复跑确认**，10–13 为本轮实测新增）

1. **Loom `--quickPlaySingleplayer` programArgs 不被读取**（该技能实测；**2026-09-29 本机独立复现**：`loom { runs { client { programArgs(...) } } }` 下客户端日志零 `quick` 命中）；Fabric 侧改用 `client.createIntegratedServerLoader().start(<存档目录名>, onCancel)` —— 本机实测可自动进世界（`IntegratedServerLoader.start(String, Runnable)`，javap 实测签名）。Forge/Neo 侧等价入口**未核实**，按各档文档核。
2. framebuffer 里是**上一 tick** 的帧：改状态与截图之间要留 settle 步骤（设状态 → 清帧 → 等几 tick → 保存）。
3. 多客户端**不能共用 runDir**：options.txt 争抢 + 截图互相覆盖 ⇒ 证据静默变成同一客户端的重复。
4. 截图前 `client.setScreen(null)`；每 tick 清 toast；证据面板必须完全不透明（半透明会被天空/地形透出，看起来像渲染缺陷）。
5. 驱动代码 QA 通过后**必须 revert**，绝不提交；截图证据不入 PR 分支/main（放独立 orphan 分支）。
6. 用**绝对路径**：cwd 漂移会启动没有驱动的旧构建（表现为"什么都没发生"）。
7. 启动前先证明驱动**进了构建**（编译产物里能查到驱动类）再跑。
8. dev 世界是可变状态：驱动杀死玩家会写进存档并污染后续运行 ⇒ 每次运行恢复干净存档 / 幂等化。
9. 判读用"两遍法"：先看改动方向（动了 ≠ 动对了），再整帧像玩家一样读（悬浮/穿模/缝隙/接触点）；角度不足要重拍，不能假设。
10. **自动进世界相必须在 `player/world == null` 时也能跑**：把 null 检查提到相位分发之前，相位 0 永远不触发（日志里连 `open world requested` 都没有，只剩预算耗尽判红）——实测踩过。
11. **强杀 `gradlew` wrapper 不结束正在玩游戏的子 JVM**（真身命令行含 `-Dfabric.dli.config=<工程>/.gradle/loom-cache`）；残留客户端持有存档 `session.lock` ⇒ 下一次进世界报「另一个程序已锁定文件的一部分，进程无法访问」⇒ 关客户端要按命令行精确匹配清理。
12. **证据文件名必须是 `.log`**：`inspect_playtest_evidence` 的 `[QA]` 段约定 =「证据目录内任意 `.log` 尾部」；写成 `qa.txt` 会判 `qa: absent`（实测）。
13. **把路径/期望值注入 Java 字符串字面量时必须转义反斜杠**：Windows 路径直接插进 `"D:\..."` ⇒ `非法转义符` 编译失败（实测踩过；生成器已修）。
14. **长驻 + 剧本热载（2026-09-29 落地）**：driver 是**解释器**，剧本在 `<evidenceDir>/plan.txt`；文件一变即**同进程**开新一轮（`[QA] ROUND n START`）。**只有 Java 改动（driver 生成物 / 被测 mod 代码）才需要重启**——动作/断言/坐标/等待时长一律走剧本。反例代价：一轮 `gradlew runClient` 启动 ≈1.5 分钟，改一次动作就重启在多轮/多模组场景下纯烧时间（实测踩过并被用户纠正）。
15. **`/locate` 要等、且落盘**：实测 `Locating element minecraft:village_plains took 2558 ms`，结果出现在 `<gameDir>/logs/latest.log` 的 `[System] [CHAT] … is at [x, ~, z]` 行 ⇒ 命令行定位必须在剧本里等待（`goto parsed … wait=400` 内置等待）并保留**日志兜底读法**（只靠 fabric 聊天事件会赶不上 2.5s 的返回）。
16. **实体可见范围 ≈48 格**：客户端只追踪近处实体 ⇒ `scan radius` 超 48 时 entities 必 0 命中（驱动器会打 hint 防误读成"这里没有"）；**实体断言要靠近目标**，"找到村庄"这类判据用**方块证据**（铃/干草块/堆肥桶/木板）+ 截图更稳。
17. **多轮证据口径**：`qa.log` 只含**本轮**（历史在 `rounds.jsonl`），`state.json` **每轮重写**（含 `plan.done`）——否则判读器 `done/error` 计数会被历史轮次污染（实测踩过，已修）。

## 平台差异对照（driver 档，2026-09-29 javap 实测）

| 面 | fabric 1.21.11（yarn） | fabric 1.20.1 | forge 1.20.1（mojmap/parchment） |
|---|---|---|---|
| tick 挂接 | `ClientTickEvents.END_CLIENT_TICK` | 同 1.21.11 | `@SubscribeEvent TickEvent.ClientTickEvent`（`Phase.END`）+ `MinecraftForge.EVENT_BUS` |
| 聊天捕获 | `ClientReceiveMessageEvents.GAME` | 同 | `ClientChatReceivedEvent.getMessage()` |
| 键位 | `options.forwardKey` + `KeyBinding.setPressed` | 同 | `options.keyUp…` + `KeyMapping.setDown` |
| 截图 | `ScreenshotRecorder.saveScreenshot(File, Framebuffer, Consumer<Text>)` | 同 | `Screenshot.grab(File, RenderTarget, Consumer<Component>)` |
| 发命令 | `getNetworkHandler().sendChatCommand` | 同 | `getConnection().sendCommand` |
| 自动进世界 | `createIntegratedServerLoader().start(String, Runnable)` | `start(Screen, String)`（Screen 传 null） | `createWorldOpenFlows().loadLevel(Screen, String)` |
| 飞行刷新 | `sendAbilitiesUpdate()` | 同 | `onUpdateAbilities()` |
| 实体 / 方块 / 背包 | `ClientWorld.getEntities()` / `Registries.*.getId(...)` / `getInventory().getStack` | 同 1.21.11 | `level.entitiesForRendering()` / `BuiltInRegistries.*.getKey(...)` / `getItem` |
| 位置 / 朝向 | `getBlockPos().down()` / `getPitch·setPitch` | 同 | `blockPosition().below()` / `getXRot·setXRot` |
| GUI | `mouseClicked(new Click(x,y,new MouseInput(0,0)), false)` / `close()` / `getScaledWidth` | `mouseClicked(x,y,0)` / `close()` | `mouseClicked(x,y,0)` / `onClose()` / `getGuiScaledWidth` |

⇒ **跨平台只差约 10 类调用**，可用"改写表"机械派生（本仓 `rewriteForForge()` / `rewriteForFabric1201()`）；真工作量在**逐档取证（javap）+ 编译回灌**，不在重写逻辑。

### 改写表的三个硬纪律（实测踩过）
1. **`String.replace(a,b)` 只替换第一处** ⇒ 必须 `replaceAll` 或全局正则（同一调用在驱动里出现两次：解释器 + 相位机；用错一次报 **44 个编译错误**）。
2. **匹配要"词元级"**：别假设参数形状 —— `setPressed(表达式)`、跨行的 `new Click(` 都会漏。
3. **注意替换顺序与 mojmap 改名**：先把 `world.`→`level.` 会让后面的 `world.getEntities()` 匹配不到；`BlockPos.add`→`offset`、`down`→`below`、`getBlockPos`→`blockPosition`、`net.minecraft.entity.Entity` 要换成 `net.minecraft.world.entity.Entity`。

### 生成物注释的 javadoc 硬伤（实测）
注释里的泛型尖括号（`Event<EndTick>`、`Consumer<Text>`）会让 **`Task :javadoc` 报「未知标记」** 并使 `gradlew build` 整体失败；**fabric 脚手架会打 `-javadoc.jar`、forge 不打**，所以只在 fabric 档暴露 ⇒ 生成器出码前统一转义块注释内的 `<` / `>`（`javadocSafe()`）。

### 无桥档的"造世界"与跨档复用
`newworld name=<存档>` 步骤（**注意 `name=` 是具名参数**，见坑位 53a）：
- **已取证**：`forge 1.20.1`（`createWorldOpenFlows().createFreshLevel(...)`，7 参 `LevelSettings` 形态）与 **26.x 全线（fabric + neoforge 五档共用，`applyNewworld26xx`）** —— 26.x 的构造面是 `new LevelSettings(name, GameType.CREATIVE, new LevelSettings.DifficultySettings(Difficulty.NORMAL,false,false), true, WorldDataConfiguration.DEFAULT)` + `WorldOptions.defaultWithRandomSeed()` + `WorldPresets::createNormalWorldDimensions` + 末参 `Screen=null`；**必须 `client.execute(...)` 丢到渲染线程下一 tick**（`createFreshLevel` 内部走 `loadWorldDataBlocking`，同步阻塞渲染线程）。2026-10-03 真机实测：fabric 26.1 造出世界后整轮村庄剧本绿（`saves` 从空集变为含 `qa_fabric-26_1`）。
- **仍 fail-closed（未取证）**：`fabric ≤1.21.x` / `quilt` / `neoforge ≤1.21.x` 的 fabric 基表 —— 缺 `createAndStart` 的 `LevelInfo`/`GeneratorOptions`/holder 构造面。这些档请先在客户端手建一次世界再用（`--quickPlaySingleplayer <名>` 或 `enterWorld=<名>`）。

**同 MC 版本跨加载器可直接复制世界**：`<gameDir>/saves/<name>` 在 fabric 1.20.1 与 forge 1.20.1 之间互通（实测用这条把 forge 造好的世界给 fabric 档用）。⚠ **跨 MC 版本不能直接复制**：旧 `DataVersion` 的存档被新版本打开时，`WorldOpenFlows.openWorld` 会弹「Create a backup before upgrading this world?」模态屏，`--quickPlaySingleplayer` 因此被挡住（见坑位 41）——换 MC 版本请用 `newworld` 重建，别搬存档。

### 无桥 driver 跑出来的七个坑（编号 18–24，2026-09-29 forge/fabric 1.20.1 真机实测）
18. **自动进世界前必须预检 `<gameDir>/saves/<name>/level.dat`**：存档不存在时直接调 `loadLevel`/`start` 会抛 `IllegalStateException: Failed to load data pack config`（vanilla 先 warn 再**抛出**），异常会**打穿 tick 处理器**；而且失败会**在 `saves/` 留下半成品目录** ⇒ 后续 `newworld` 若只判"目录是否存在"就会误跳过 ⇒ 判据要用 `level.dat`。
19. **剧本不能等到"已进世界"才起跑**：`newworld` 这类步骤本就要先造世界 ⇒ 会自锁。正确形态：**客户端就绪（标题屏）即开跑**，把"世界无关步骤"（`wait`/`newworld`/`cmd`/`mark`/`stop`）与"需要世界的步骤"分开，后者世界未就绪时**原地等**（预算照走，超时仍 fail-closed）。同时 bootstrap 里**绝不能**解引用 `player`（标题屏为 null，实测直接 NPE 崩客户端并留 crash-report）。
20. **轮末必须复位预算计数**：否则 `ticks` 继续增长会让最后那一轮**每 tick 再判一次红**——实测旧版刷出 800+ 条 `round 0 budget exhausted` 与 82KB `rounds.jsonl`。修法：预算判定加 `roundActive &&`，且 `finish()` 里 `ticks = 0`。
21. **ForgeGradle 首次 `runClient` 的 `:downloadAssets` 不可信**：个别资源下载会**截断**（实测 `chrysopoeia.ogg` 缓存里 8,551,913 B，而 asset index 期望 15,903,050 B）⇒ 任务整体 `FAILED`（**无单件重试**）且重跑时反复重下同一件、长时间无输出。判据与修法：拿 `caches/forge_gradle/assets/indexes/<n>.json` 逐对象比 `objects/xx/<hash>` 的**大小**（全量 3598 件实测 0 缺失/0 不符），坏的用**真实例 `assets/objects`（内容寻址，同哈希同路径）**覆盖——只读真实例、不写它。

22. **无人值守必须关"失焦暂停"**：单机默认 `pauseOnLostFocus=true` ⇒ dev 窗口在后台**失焦即暂停**、世界不 tick，而驱动的 `END_CLIENT_TICK` 仍在走 ⇒ 表现为**按键位移恰好 0.00**（实测 2026-09-29 fabric 1.20.1：同剧本 round 1 有焦点 delta=3.2、round 2 失焦 delta=0.00）。修法：`<gameDir>/options.txt` 写 `pauseOnLostFocus:false`（MC 读缺失键用默认值 ⇒ 最小文件也可；但**强杀进程时 MC 不会写这份文件**，得自己造）。
23. **fabric 脚手架 `filesMatching` 漏 `*.mixins.json`（档级缺陷，2026-09-29 实测）**：`build.gradle` 的 `processResources` 只展开 `["fabric.mod.json", "pack.mcmeta"]`，而 `examplemod.mixins.json` 的 `"package"` 里正是 `${maven_group}.${mod_id}.mixin` ⇒ 产物里占位符原样进运行期 ⇒ **首跑 `runClient` 直接死在 mixin prepare**（`InvalidMixinException: The specified mixin '${maven_group}.${mod_id}.mixin.ExampleMixin' was not found`）。**实测差异**：`fabric/1.21.11`、`fabric/1.21.3` 的 `filesMatching` **含** `examplemod.mixins.json` ✓；**`1.20.1` / `1.20.4` / `1.21.1` 三档漏** ✗。临时修法（dev 工程）：把 json 里的占位符落成真值，或把该文件名加进 `filesMatching` 列表。
24. **资源缓存可跨工具链复用 + 卡 `downloadAssets` 的三段修法**：ForgeGradle（`~/.gradle/caches/forge_gradle/assets`）与 Loom（`.../fabric-loom/assets`）都是**内容寻址同布局**（`objects/<xx>/<hash>`）⇒ 一边校验完整后可整批补齐另一边（实测 Loom 侧缺 191 件、用 ForgeGradle 侧已验证的 3598 件补齐后 `downloadAssets` 立刻过）。
    **当两边都没有该版本时**（实测 2026-09-30 `fabric 1.21.1` 首跑）：`DownloadException: Failed to download` 整任务失败（29m3s），**重跑也卡住**（对象数不增长、既不报错也不启动）⇒ 按下面三段手动预置即可（实测 2 分钟内过）：
    ① 从 Mojang 官方 manifest 取该版本 JSON（`version_manifest_v2.json` → `versions[].url`）读出 **`assetIndex.id`**（1.20.1=5 / 1.21.1=**17** / 1.21.11=29）；
    ② 把官方 asset index 放到 Loom 期望的位：`<loomAssets>/indexes/<mcVersion>-<assetIndexId>.json`（index 本身就是官方的 `assetIndex.url` 那个文件）；
    ③ 按 index 逐对象比对 `<loomAssets>/objects/<xx>/<hash>` 的**大小**，缺的从 `https://resources.download.minecraft.net/<xx>/<hash>` 补（实测 1.21.1 缺 **143 件，全是 `minecraft/lang/*.json`**，补完 `missing=0 mismatch=0`）。

25. **fabric 1.21.1：驱动**不要**自己进世界（2026-09-30 实测）** —— 该档的 `enterWorld`（驱动内部调 `IntegratedServerLoader.start(levelName, onCancel)`，与 1.21.11 同形）会把**客户端冻在世界载入里**：现象是**心跳与后续步骤全停**、`run/logs/latest.log` 停在世界载入后那几行、游戏 JVM **CPU≈0**，但**桥的 `/status` 仍答 `ready=true`**（因为 player/world 已非空）⇒ 极具误导性；桥侧动作（screenshot / query_* / create_world）一律超时或回 `Player not available` **同一时刻** status 还是 ready=true（❌实测）。**修法**：把 `enterWorld` **留空**，改用桥 `join_world` / `create_world`（或人工）把客户端送进世界 —— 驱动的"需要世界"步骤会自动等世界。**同轮实测该组合 17/17 步通过**：`assert moved PASS delta=27.13` → `gui CreativeInventoryScreen clicked/closed` → `cmd locate` → **`goto x=-1280 z=-1520` → 中途 `goto unstick`（40 tick 位移 0.00 ⇒ 抬升翻越）→ `arrived dist=23.57`**（飞了 2000+ 格）→ `scan entities 9 村民 / blocks 44 命中` → `assert scan_blocks PASS` → 两张截图（459,369 B / 228,961 B）→ `[QA] DONE`，`exit-code=0`。⇒ **1.21.1 的推荐组合 = 桥负责"进世界"，driver 负责"玩 + 断言 + 取证"**（两者可同进程共存，实测通过）。

### NeoForge 1.20.1 的 MDK：兼容层替代（用户裁定 2026-09-29）
NeoForge 1.20.1 无官方 MDK pin（原返回 `MDK_NOT_PINNED`）⇒ 按**兼容层**口径借用 forge 1.20.1 的 MDK：`mcp-server/data/mdk-checksums.json` 的条目 `neoforge-1.20.1-compat-forge`（**`aliasOf=forge-1.20.1-forgegradle`**，`archiveUrl`+`sha256` 与 forge 条目同源同值），`notes` 明写**不冒充** NeoForge 官方 MDK。依据：NeoForge 1.20.1 仍用 `net.minecraftforge` 包名（`net.neoforged` 自 1.20.2 起）⇒ **按 forge 档生成的 driver 源码可直接用于 NeoForge 1.20.1**（同版本 / 同事件总线 / 同映射）。

26. **fabric 1.20.4 / 1.21.1 / 1.21.3：驱动**不要**自己进世界（2026-10-01 jstack 定因；三档同形）** —— 坑位 25 的同一现象，这次有根因与正解：`enterWorld` 会调 `IntegratedServerLoader.start(String, Runnable)`，而它是在 **`END_CLIENT_TICK` 回调里被内联执行**的 ⇒ Render thread 停在 `MinecraftClient.startIntegratedServer` 的 `Thread.sleep`（等整合服务器载入的循环；`Preparing spawn area` 打完 `latest.log` 即静默、心跳停、CPU≈0），**而桥 `/status` 仍答 `ready=true`**（坑位 25 那条误导性同理）。**`client.execute` 委托排队修不了** —— `ThreadExecutor.execute` 从渲染线程是 **inline** 执行（`shouldExecuteAsync()` 为 false ⇒ 直接 `task.run()`），实测排队后停在 `runTask → startIntegratedServer` 同一行。**正解 = vanilla quick play**：工程 `build.gradle` 里 `loom { runs { client { programArgs "--quickPlaySingleplayer", "<存档目录名>" } } }` ＋ **`enterWorld` 留空**，由游戏自己进世界（驱动的"需要世界"步骤会自动等世界）。**实测 17/17**：`fabric 1.20.4`（312,488 B + 525,194 B 两张截图）· `fabric 1.21.3`（268,684 B + 376,074 B）· `quilt 1.21.11`（330,792 B + 405,431 B），三档 `exit-code=0`、`rounds.jsonl {"ok":true,"done":17}`。（生成器对这三档的 `enterWorld` 已带告警。）

### 计划层与运行环境的新坑（编号 27–80，2026-10-02～10-04 本机实测；**79 = 撤回后已恢复，两个方向都留档**）

27. **`scan` 的方块采样是「角色脚边 −4..+8 的薄层」（默认 `stride=4`）⇒ 计划必须先 `land` 再 `scan`**：村庄在地面（y≈63），把角色悬在飞抵高度（y≈140）扫地面**必然 0 命中**——实测 `quilt 1.21.10` 计划里我一度写了「hover（`fly on=1` + `wait 600`）」当"等区块加载"的修复，连续两轮 `blocks hits=0`；改回 **`goto` 后 `land max=400`**（等 `isOnGround`）后同点 **19 hits**（`nearest=minecraft:hay_block@-1270, 63, -1498`）。正解写进计划：`goto … / land max=<n> / wait 100 / look / scan …`。`land` 超时（区块真缺、角色持续坠落）**保留判红**——那是故障信号。（各"通过"档的日志都可见 `nearest … , 63, …`：证据本来就取自落地后。）
28. **重活互斥 + 世界替换纪律（慢盘 / U 盘环境的假红根源）**：同一实例并发跑「游戏 / 构建 / 世界替换」会互相饿死，症状链 = 服务器日志 `Can't keep up! … ticks behind` → 抵达点区块未就绪 → 角色从飞抵高度**持续坠落**（实测 y 到 −25 / −1243）→ `scan=0`。**不要把这条读成驱动缺陷**。排除"区块损坏"用的是字节级复核（`mca` 头 1024 条目：offset=高 3 字节、count=低 1 字节；村庄区块按 `chunk = x>>4, z>>4 → idx = (z&31)*32+(x&31)` 定位后 zlib inflate 正常；`DataVersion` 各版本自证：1.21.3→4082 / 1.21.1→3955 / 1.21.8→4440）：实测 5 份 `r.-3.-3.mca` **bad=0**。**替换 `run/saves/<世界>`（含清 `playerdata`）必须在确认该实例无 `java` 进程时做**——在跑的游戏会拿到悬空句柄，症状与上面同款（0 hits）；本轮踩过一次，重跑即绿。判读入口一律 `rounds.jsonl`（每轮一行 JSON）；`qa.log` **每轮重写**、只含本轮，别拿它当历史。
29. **neoforge 1.20.6+ 的两项 API 迁移（javap 实测 `neoforge-20.6.139` 与 `neoforge-21.1.248` merged jar）**：① `net.neoforged.neoforge.event.TickEvent` 类**已不存在** ⇒ 客户端 tick 迁到 `net.neoforged.neoforge.client.event.ClientTickEvent$Pre/$Post`（**没有 phase 字段**，订阅 `$Post` 即可）；1.20.4 时代 `neoforge.event.TickEvent$ClientTickEvent` 还在（带 `Phase`）。② `WorldOpenFlows`：`checkForBackupAndLoad(String,Runnable)`（1.20.4 的替代入口）**也没了** ⇒ `openWorld(String,Runnable)`；`createFreshLevel(…, Screen)` 尾参 Screen 与 1.20.4 同形。注册行仍走 `@Mod` 构造器 + `FMLEnvironment.dist == Dist.CLIENT` 守（20.6 工程 build 实测编译过）。
30. **用 PowerShell 重写工程源文件会带 BOM / UTF-16 ⇒ javac 直接编译失败（2026-10-02 实测）**：`fabric-1.21.1` 的 `ExampleModClient.java` 被 `Set-Content`/`Out-File` 回写后带 **UTF-8 BOM**，`gradlew runClient` 得到 `:compileJava FAILED` + **`错误: 非法字符: '\ufeff'`**；表现是桥侧永远等不到 `ready`（游戏根本没起来），肉眼只看到 `bridge-run.log` 停在 BUILD FAILED。修法 = 剥离 BOM（读 buffer，前 3 字节 `EF BB BF` 则 `writeFileSync(p, buf.subarray(3))`；UTF-16LE（`FF FE`）另按 `utf16le` 解码后以 UTF-8 重写）。**预防：批量改工程源文件用 `node` 的 `fs`（无 BOM），别用 PowerShell 的 `Set-Content`（PS5.1 默认带 BOM）/`Out-File`（默认 UTF-16）**。
31. **桥路线「CLI 空输出」的真因 = 驱动脚本自己的 CLI 路径被写坏（U+FFFD），不是「退化窗口」（同日自我更正）**：`fabric-1.21.11` 桥首跑驱动期 **10/10** 次 CLI 调用 `rc=1` + stdout 全空，`stderr` 逐条写的是 `Cannot find module '<home>\OneDrive\????\MC_skill\mcp-server\dist\cli.js'` —— `bridge-village.mjs` 里那行 CLI 常量的「桌面」被写成了 4 个替换字符（U+FFFD），所以每次 `node <path>` 都 MODULE_NOT_FOUND；同窗口的活体探针（`node -e`，不带路径）当然 `PROBE_OK` ⇒ 曾被误判为「本进程 spawn 坏 vs CLI 装载坏的窗口」。**判据不是看「偶尔成功」，而是看 stderr 里那串路径**；修法 = 用 `String.fromCharCode(0x684c,0x9762)` 拼路径（不受文件编码影响）。⇒ 上一版「CLI 空输出退化窗口（根因未定）」的定性作废。
32. **第三方桥的许可要按「默认分支」核，别信过期分支（2026-10-02 实测）**：BlackBoxPro 仓库的 **`main` 分支是过期分支**——其 README 写"许可证：All Rights Reserved"且**没有 LICENSE 文件**；而**默认分支 `dev-2.0`** 才有 `LICENSE`（MIT License）与 README 徽章 `License: MIT`，GitHub API 的 `license.spdx_id` 也报 `MIT`，发版的 Build & Release 工作流同样出自默认线。⇒ 核第三方桥许可看**默认分支 + 发布来源**；只看 `main` 会误判成 ARR 而白白停用。本次按默认分支口径确认 **MIT**，与授权记录一致。
33. **Forge 1.20.4 首跑「mod 未找到」= FML 49 的 dev 启动不吃 `MOD_CLASSES`（2026-10-02 定因；仓内 scaffold 已修）**：症状 = `File <工程>/build/resources/main constructed 0 mods: [], but had 1 mods specified: [examplemod]` → 崩在 `has mods that were not found`。分叉点：**1.20.1（FML 47）** 的 dev 启动从环境变量 `MOD_CLASSES` 取 mod 源码目录（日志可证 `CommonLaunchHandler: Got mod coordinates … from env`）；**FML 49（1.20.4）取消该通道**，只按 classpath 上的 `META-INF/mods.toml` 定位 dev mod 文件——classes 与 resources 分居两个目录时，它把只有 `mods.toml` 的 `build/resources/main` 当 mod 文件，里面没有 `@Mod` 类 ⇒ 崩。**正解 = 官方 MDK 的合并块**（`build.gradle` 末尾）：`sourceSets.each { def dir = layout.buildDirectory.dir("sourcesSets/$it.name"); it.output.resourcesDir = dir; it.java.destinationDirectory = dir }`。本仓 `forge/1.20.4/scaffold/build.gradle` 曾漏此块（**已补**，与官方 MDK 213–221 行同形；实例侧同补后 mod 正常装载）。判据：编译产物 `build/sourcesSets/main/` **同时**含 `com/example/.../*.class` 与 `META-INF/mods.toml`。
34. **Forge 49（1.20.4）dev：世界里有会 tick 的火 → 服务器必崩（`LootModifierManager` ISE；处方 = 测试世界关 `doFireTick`）（2026-10-02 实测）**：症状 = `crash-reports/crash-…-server.txt` 的 `Description: Exception ticking world` + `IllegalStateException: Can not retrieve LootModifierManager until resources have loaded once.`，栈固定为 `FireBlock.tick → tryCatchFire → Level.removeBlock → Block.dropResources → LootTable.getRandomItems → ForgeHooks.modifyLoot → ForgeInternalHandler.getLootModifierManager`；世界加载后 ~30–50 秒（首次火 tick）必到。源码级事实（`forge-1.20.4-49.2.0-sources.jar`；**49.2.9 逐字相同，升版本修不掉**）：`ForgeInternalHandler.INSTANCE` **只在** `onResourceReload(AddReloadListenerEvent)` 里赋值，`getLootModifierManager()` 为 null 即抛；该事件由 `ReloadableServerResources` 补丁（`patches/net/minecraft/server/ReloadableServerResources.java.patch:33`）在 `loadResources(...)` 里 post。**机制未定论**（资源重载的日志证据齐全——`Loaded 7 recipes`/`Loaded 1271 advancements` 都打了——但事件是否触发未取证）。**已落地处方（确定有效）**：给测试世界 `level.dat` 写 `Data.GameRules.doFireTick = "false"`（NBT 字符串改法：gunzip → name 后 2 字节长度 `00 04`→`00 05` + 值 `true`→`false` 拼接 → re-gzip；改前备份、改后回读复核）。**两条火源都由该规则管住**（javap 实测：`FireBlock.tick` 首段 `RULE_DOFIRETICK` 为假即 `ifeq` 跳过整段、含全部 6 处 `tryCatchFire`；`LavaFluid` 也在放火前查同一规则）⇒ 火不烧、岩浆不点火、**没有掉落就不进 loot 管线**。**不要只做「删火方块 / 重置火区块」**：火会在运行期被岩浆重新点起（实测第一轮清了 `chunk(-6,9)`，第二轮火出现在 `chunk(4,13)`）。本测试的村庄流程本身不产生掉落，唯一触发点就是火——所以这条对该环境的村庄测试是**必要前置**。
35. **桥的 `/status.ready` 不可信：主菜单也报 `ready:true`（2026-10-02 实测）**：`playtest_bridge status` 返回 `result.ready:true` 的同一刻，`query_player_state` 给的是 `ok:false` + `status:"failure"` + `message:"Player not available"`（= 进游戏之前的主菜单）。⇒ 判「在不在世界」**不能看 `ready`**：只能看 `query_player_state` 的 `ok:true` + `data`（在），或它那句明确的 `ok:false` + `"Player not available"`（不在）。一次「超时」不能当「不在世界」—— 直接叫 `join_world` 会发起一次全量世界重载（本轮就这么自己把自己卡住 ~28 分钟）。
36. **CLI 对 `status` / `execute` 的 HTTP 超时写死 10s（非可配）：漫盘上 `join_world` 期间桥「必定联不上」（2026-10-02 源码级）**：`playtest-bridge/index.ts` 的 `DEFAULT_TIMEOUT_MS = 10_000` 用在 `/status` 与 `/execute` 两条路；`query.timeoutMs` 只作用于 `await`。而桥动作在**客户端主线程**执行：一旦 `join_world` 叫起整合服重载（本机慢 U 盘），主线程被压住，每一次 `execute` 都扛到 10s 超时；游戏侧逐条 `BlackBoxPro-Http/ERROR Failed to write HTTP response / 你的主机中的软件中止了一个已建立的连接。`，而 `query_player_state` 自己就要 >10s（日志里 `Dispatching action: query_player_state` 到 `Failed to write` 正好 ~10s）。⇒ 桥路线在这种环境下**要么把世界先进好再驱动，要么把等待预算按分钟计**；别把这个读成「桥坯了」。
37. **`await` 带 `type` 必不成立：CLI 把 `type` 丢了，又只认 `e.type` 一个字段（已修，源码级）**：`src/playtest-bridge/index.ts` 的 `probe()` 对 `entity_nearby` 只传 `{ radius }`（不传 `type`），而 `matched` 又是对**全量候选列表**做 `list.some(e => e.type === want)` —— 两边一起把带 `type` 的 await 钉死为 `false`：实测 `fabric-1.21.11` 得 `matched:false` 但 `lastDetail.count=20`（区内 20 个实体）。修法：① `probe()` 把 `type` 一起透传；② 实体 id 按桥版本分叉取 `e.type ?? e.entityId ?? e.id`（BlackBoxPro 2.2.4 的 `query_nearby_entities` 用 `entityId`）；③ `detail` 多回一个 `typeCount`。**实测教训**：`await` 的 `matched:false` 不能直接当「没有目标」读，先看 `lastDetail`（它才是事实）。
38. **被杀过的实例，下一轮 Gradle 会挂死在构配阶段（清 `--project-cache-dir` 即愈；2026-10-02 实测）**：`forge-1.20.4` 重跑时，`runClient` 连构配阶段都没过去 —— 清单只写了 `gradlew` wrapper 两行（`single-use Daemon` / `Daemon will be stopped`），**21 分钟零输出**；同期 java 进程只吃 **0.6% CPU**（240s 里 1562ms，两次采样）⇒ 不是慢，是**阻塞**（日志停在 `The daemon has started executing the build`）。根因 = 上一轮被杀时留下的工程缓存（`D:/mc-skill-temp/ebuild/<tag>/.gradle`）不可用。**修法：删该目录重跑**（`build/` 可保留；删完后同一条命令立刻正常跑完，`forge-1.20.4` 随即转绿）。判据 = **CPU 增量**，不是“等得够久”。
39. **桥路线进世界：用桥自己的 `create_world` / `join_world`，**不要**指望程序参数（2026-10-02 实测）**：桥的动作表逐字（`ActionCatalog.kt`）`register("create_world", "worldName", "gameMode", "difficulty", "allowCommands", "generateStructures", "bonusChest", "seed")` 与 `register("join_world", "worldName")`。neoforge 1.21.11 实测：`--quickPlaySingleplayer` **确实是带上了**（见坑位 41；当时停在主菜单的真因是首次启动引导屏，已定因），改用 `join_world{worldName:"playtest_demo"}` 立即 `{"worldId":"playtest_demo","worldName":"playtest_demo","state":"in_world"}`，`query_player_state` 回 `x=-351.5,y=100.5,z=576.5,gameMode=creative,dimension=minecraft:overworld,biome=minecraft:plains`，随后村庄整轮直接跑绿。⇒ **桥路线的进世界用桥动作**（世界已存在用 `join_world`，没有就用 `create_world`；两者都会真正载入并进入）。注意 `join_world` 会触发整合服加载 —— 配合坑位 36（10s 固定超时），慢盘上要把等待预算按分钟计。
40. **KotlinForForge 的 maven 件**不是** mod 件；真分发件只在 Modrinth 的 `-all.jar`（2026-10-02 实测定因）**：桥的 `META-INF/neoforge.mods.toml` 写 `modLoader = "kotlinforforge"` / `loaderVersion = "[5,)"`，所以必须有一个**能注册 `kotlinforforge` 语言加载器**的 KFF 件在 `run/mods`。踩坑链：① 我按 `thedarkcolour:kotlinforforge-neoforge:5.8.0` 从官方 maven 取件（**另一个坐标 `thedarkcolour:kotlinforforge:5.8.0` 与它逐字节相同**，同 `sha256 A5024435…`）——PowerShell `ZipFile` 权威核对：**12 条目**，全是 `META-INF/jarjar/*.jar`（kotlin stdlib / reflect / coroutines / serialization）+ `metadata.json`，`MANIFEST.MF` 只写 `FMLModType: LIBRARY`，**`META-INF/services` 一个都没有** ⇒ FML 拒启：`Missing language loader kotlinforforge wanted by jar(mods/BlackBoxPro-neoforge-1.21.11-2.2.4.jar)` → `Failed to start FML`。② 真件在 Modrinth，**slug = `kotlin-for-forge`**（我先按 `kotlinforforge` 查 → `available:false, total:0`，是 slug 写错），版本命名 **`kotlinforforge-<ver>-all.jar`**；`ZipFile` 核对 `kotlinforforge-6.3.0-all.jar` 共 15 条目，含 `META-INF/jarjar/thedarkcolour.kfflang-6.3.0.jar`（**这就是语言加载器**）+ `thedarkcolour.kffmod-6.3.0.jar` + `thedarkcolour.kfflib-6.3.0.jar`；下载后 `sha512` 前 24 位 `0092fc7b4db1e35e53e7ddb5` 与 Modrinth API 元数据**一致**。装它之后日志出现 `Found language provider kotlinforforge, version 6.3.0` + `Creating KotlinModContainer instance for [com.blackboxpro.neoforge.BlackBoxProNeoForge]` + 全量 action 注册，桥 `/status` = `platform=neoforge, actions=116`。**通则：判「是不是 mod jar」看包内有没有 `META-INF/services` / `META-INF/<loader>.mods.toml`，不看文件名里有没有平台词**（同轮查出 `BlackBoxPro-neoforge-1.21.1-2.2.4.jar` 连 `neoforge.mods.toml` 都没有，见坑位 44）。
41. **`--quickPlaySingleplayer` 在 26.1.2 / neoforge 1.21.11 上「看起来不触发」= 被两张模态屏挡住，参数其实被消费了（2026-10-03 定因，**推翻**本条旧结论）**：两档的启动命令行**都确实带上了**该参数——fabric 26.1.2 见 `net.fabricmc.devlaunchinjector.Main --quickPlaySingleplayer playtest_demo`（occurrences=1，且 **不要**同时再用 Gradle `--args`，否则会变成同一参数出现两次）；neoforge 1.21.11 见 `build/moddev/clientRunProgramArgs.txt` 的 `# User Supplied Program Arguments` 段。javap 实测 `net/minecraft/client/main/Main.class`：参数被 `getQuickPlayVariant` 正常解析成 `GameConfig$QuickPlaySinglePlayerData`（`quickPlaySingleplayer` / `quickPlayPath` / `quickPlayMultiplayer` / `quickPlayRealms` 四条 spec 都在），回调点在 `Minecraft.buildInitialScreens` 的 `lambda$buildInitialScreens$0`（`quickPlayData.isEnabled()` → `QuickPlay.connect`）。**真正卡住的是两张先于该回调出现的模态屏**：① **`AccessibilityOnboardingScreen`（"Welcome to Minecraft! … Narrator"）** ——`Minecraft.addInitialScreens` 先跑它，`buildInitialScreens` 要等它被关掉才轮得到 ⇒ `run/options.txt` 为 `onboardAccessibility:true`（新实例默认）或**缺这个键**时，**任何** quickPlay 参数都不会有反应（这就是当时 `--quickPlayMultiplayer` 阳性对照也零反应的原因：两张屏与参数种类无关）；置 `onboardAccessibility:false` 后 quickPlay 立即生效。② 关掉引导屏后冒出 **"Create a backup before upgrading this world?"** —— `WorldOpenFlows.openWorld` 对**旧 DataVersion 存档**发的确认框，同样**等输入**；点一次 "I know what I'm doing!" 让存档就地升级（日志 `Starting upgrade for world "…"` → `Upgrade done`）后，**之后每次都是无人干预直进世界**。⇒ 结论更正：**这两档的 quickPlay 可用**；「参数没被消费」作废。处方：跨版本复用存档时，首次进世界要么先人工点掉这两张屏（或预先把存档升到目标版本），要么仍走桥的 `join_world`（坑位 39）——**别把它读成该档不支持 quickPlay**。
42. **fabric 26.1.2 是另一套工具链：Loom 1.17.21 要 Gradle ≥9.5 + JDK 25（2026-10-02 实测通过）**：`net.fabricmc:fabric-loom:1.17.21` 的 `runtimeElements` 声明 `org.gradle.plugin.api-version=9.5.0` ⇒ 用 Gradle 9.2.1 会报 `No matching variant of net.fabricmc:fabric-loom:1.17.21 … required value '9.2.1'`（报错正文三个 variant 各说一段，只看 `api-version` 那行）。**换 Gradle 9.5.1**（本机 `~/.gradle/wrapper/dists/gradle-9.5.1-bin` 已有缓存，免下载；脚手架本身不带 wrapper，从同代工程借 `gradlew` / `gradlew.bat` / `gradle/wrapper/gradle-wrapper.jar` 再写 `distributionUrl` 即可）。**（2026-10-03 自我更正：本仓 `fabric/26.1.2/scaffold` 已补 wrapper 四件套 —— Gradle 9.7.1，取自上游 `fabric-example-mod` 分支 26.1 的 `gradle-wrapper.properties` 实读值 ⇒ 现在复制脚手架即可直接 `./gradlew build`，不必再借 wrapper；本条「脚手架本身不带 wrapper」已作废（同批 loom 钉值由 `1.17-SNAPSHOT` 刷新为上游现值 `1.18-SNAPSHOT`）。）**`java.toolchain.languageVersion = JavaLanguageVersion.of(25)` 要 **JDK 25**（本机原无 → 从 TUNA Adoptium 镜像取 Temurin `25.0.4.1+1`，`Content-Length 141 167 264` 与落盘字节相等；**别直连 `api.adoptium.net`，实测 6 KB/s，141 MB 要 6.5 小时**）。三者齐备后 `gradlew build` → **`BUILD SUCCESSFUL in 2m52s`**。另：**本档现已进 `PLAYTEST_VERIFIED_TIER`（2026-10-03）**，进程内 driver 可出真代码（见坑位 45，含它需要的 fabric-api 前置）。
43. **Windows 上写 `.bat` 启动脚本不要带中文注释（2026-10-02 踩，浪费一轮）**：`cmd.exe` 按 **GBK(936)** 解码 `.bat` 文件，而文件是 UTF-8 ⇒ 注释里的中文字节被逐字节重解释，**把行拆坏**，症状是 `'nt' 不是内部或外部命令` / `'.gradle' 不是内部或外部命令`，紧接着 `Gradle requires JVM 17 or later to run. Your build is currently configured to use JVM 8`（因为被拆坏的那行恰好是 `set "JAVA_HOME=…"`，结果回落到系统里那个 Java 8）。⇒ 启动脚本**只用 ASCII**（中文说明写进同目录的 `.md` 或 `node` 脚本的注释里）。同族教训：CMD 里 `set VAR=value && cmd` 会把**尾随空格**写进变量（`set "VAR=value"` 加引号才安全），`%VAR%` 在**解析期**展开（同一行里刚设的变量读不到）——两者本轮都实际咬过一次。
44. **`BlackBoxPro-neoforge-1.21.1-2.2.4.jar` 不是 mod jar ⇒ neoforge 1.21.1 桥路线按当前发布件不可用（2026-10-02 实测）**：460 174 B / 262 条目，`tar -tf` 过滤 `\.toml$|\.json$|MANIFEST` **只得 `META-INF/MANIFEST.MF`**（内容仅 `Manifest-Version` + `Created-By: 21.0.10 (Eclipse Adoptium)`）——**既无 `META-INF/neoforge.mods.toml`、也无 `blackboxpro.mixins.json`**。对照同批 `BlackBoxPro-neoforge-1.21.11-2.2.4.jar`（731 396 B / 437 条目，两者齐全，`loading mod file … with {blackboxpro} mods - versions {2.2.4}` 正常）。⇒ 该发布件装进 `run/mods` 不会成为可加载 mod；neoforge 1.21.1 的桥覆盖**待上游重修发布件**（已记进授权登记的 `bridge.unusable`，不据此再试）。
45. **fabric 26.1.2 进 driver：去混淆档的三个新面 + 两道本机环境门（2026-10-03 落地，javac 25 真编译通过）**：
   - **① 免 remap，但要另取 jar**：26.1 起官方客户端 jar **已是 Mojang 名**（`jar tf` 实测 30 676 条目、`net/minecraft/client/Minecraft.class` 在场、obf 短名 0 个）⇒ 不需要 yarn/intermediary。取自 `piston-meta` → `piston-data`（38 113 927 B，`sha1 4e618f09a0c649dde3fdf829df443ce0b8831e65`），落 `$MC_SKILL_CACHE/mc-jars/`（仓外）。
   - **② 字节码是 Java 25（major 69）** ⇒ **JDK 17/21 的 `javac` 读不了**，真编译要 **JDK 25**（本机 `G:\jdk25\jdk-25.0.4.1+1`）。同一份 jar 用 JDK 21 编译会报 5 条错，其中 4 条是**假错**（classpath 缺传递依赖：`com.mojang.brigadier.Message` / `org.jspecify.annotations.Nullable` / `it.unimi.dsi.fastutil.objects.Object2LongMap` / `com.mojang.serialization.Keyable`）——**按 26.1.2 的 version JSON `libraries` 全量补 75 个 jar 后消失**（107 条里 32 条按 rules 跳过）。
   - **③ vanilla 面 ≈ forge 表同名，差异 3 处**（javap 逐条）：**a)** `GuiEventListener.mouseClicked(MouseButtonEvent, boolean)`，`MouseButtonEvent(double,double,MouseButtonInfo)` / `MouseButtonInfo(int,int)` —— **不是** ≤1.21.11 的 `Click`，也**不是** forge 1.20.1 的 `(double,double,int)`；**b)** 自动进世界 = `WorldOpenFlows.openWorld(String,Runnable)`（`loadLevel` / `checkForBackupAndLoad` 都已删）；**c)** 事件挂接仍是 **Fabric API**（`ClientTickEvents.END_CLIENT_TICK` 的 `onEndTick(Minecraft)` / `ClientReceiveMessageEvents.GAME` 的 `onReceiveGameMessage(Component,boolean)`）⇒ 实现 = `rewriteForFabric26xx`（先走 forge 表换名，再把事件栈换回 Fabric API）。
   - **④ 前置：被测工程必须有 fabric-api**。本仓 `fabric/26.1.2/scaffold` **不带** fabric-api（`dependencies` 只有 minecraft + loader 两行）⇒ 复制 scaffold 后要自行加 `modImplementation "net.fabricmc.fabric-api:fabric-api:<ver>"`；该档实测可用件 = **`0.155.3+26.1.2`**（`maven.fabricmc.net` 的 `<version>+26.1.2` 线，聚合 jar 2 521 340 B，客户端事件在嵌套件 `META-INF/jars/fabric-lifecycle-events-v1-*.jar` / `fabric-message-api-v1-*.jar` 里）。
   - **⑤ 顺序敏感的编译陷阱（本批抓到的真 bug，已修）**：`scan` 的自适应地面探针原本写了 `c.add(ax, **probeAy**, az)`，而 mojmap 改写表按 `.add(ax, ay, az)` 的**字面**匹配 ⇒ 漏改 ⇒ forge/neoforge/26.x 档编译报「找不到符号: 方法 add(int,int,int)」。**循环变量必须叫 `ay`**。教训：改写表是**字面**替换，模板里任何被改写的调用**不能改形**（改了就静默漏改，只在 mojmap 档炸）。
   - **⑥ 未取证面**：`newworld`（造世界）保持 **fail-closed 桩** —— forge 表那套 `createFreshLevel(LevelSettings/WorldDataConfiguration/WorldDimensions…)` 依赖一串未核的 mojmap 构造面，本表把它换回「命中即判红」的原桩。村庄 / 冒烟剧本不走该步。
46. **26.x 全线进 driver（26.1 / 26.1.1 / 26.1.2 / 26.2 / 26.3，fabric + neoforge 共 10 档，2026-10-03 落地，javac 25 真编译 10/10 通过）**：
   - **档面**：`PLAYTEST_VERIFIED_TIER` 22 → **32**（fabric/neoforge 各加 `26.1`/`26.1.1`/`26.1.2`/`26.2`/`26.3`；quilt 26.x 本仓无语料/无规则树，**不借** fabric 表，仍结构壳）。取证 jar：`client-26.1.jar`(38 113 398 B/sha1 `19177183…`)、`client-26.1.1.jar`(38 113 231/`377031a9…`)、`client-26.1.2.jar`(38 113 927/`4e618f09…`)、`client-26.2.jar`(39 193 383/`2dc72797…`)、`client-26.3.jar`(41 483 720/`e877b6a0…`)；neoforge 侧 `neoforge-26.1.2.114-universal.jar` + `neoforge-26.2.0.88-universal.jar` + `neoforge-26.3.0.1-beta-universal.jar` + `bus-8.0.5.jar`。
   - **① 26.1 / 26.1.1 / 26.1.2 三者对 driver 用到的成员逐条同形**（patch 级差异，无 API 面变化）⇒ 共用一张表。
   - **② 26.2 **两处**面变了（26.3 沿用）**（javap 实测）：
     - **截图**：`Minecraft.getMainRenderTarget()` **已删**（26.1.x 还在）⇒ 走 `Screenshot.grab(Minecraft, boolean)`（`boolean` = panoramic，普通截图传 `false`；该两参重载 **26.1.x 不存在**）。3 参 `grab(File,RenderTarget,Consumer)` 虽仍在，但已拿不到 RenderTarget。
     - **界面状态**：`Minecraft.screen` **字段**与 `Minecraft.setScreen(Screen)` **都已删**，移到 `net.minecraft.client.gui.Gui`（经 `Minecraft.gui`）：`Gui.screen() -> Screen` / `Gui.setScreen(Screen)`（26.1.x 的 `Gui` 没有这两个成员）。**漏改的症状 = `找不到符号: 方法 setScreen(<空值>)`**（本轮 actual 报错）。
     - 两者都在 `apply26xxShared` 里由 `m26(version) >= 2` 分支处理（`client.screen`→`client.gui.screen()`、`client.setScreen(x)`→`client.gui.setScreen(x)`，`mc.` 同理）。
   - **③ 26.3 的注册表改名**：`BLOCKSTATE_PROVIDER_TYPE` → `BLOCK_STATE_PROVIDER_TYPE`、`BLOCK_TYPE` / `DECORATED_POT_PATTERN` 被删——**本驱动只用 `ENTITY_TYPE`/`BLOCK`/`ITEM`**（三者仍在），不受影响。
   - **④ NeoForge 26.x 事件栈三档互证**（26.1.2.114 / 26.2.0.88 / 26.3.0.1-beta）：`net.neoforged.neoforge.common.NeoForge.EVENT_BUS`(IEventBus) ✓、`net.neoforged.neoforge.client.event.ClientTickEvent$Post`（**无 phase**）✓、`ClientChatReceivedEvent.getMessage()->Component` ✓、`IEventBus.register(Object)` ✓、`net.neoforged.bus.api.SubscribeEvent` ✓。⚠ **NeoForge 26.3 上游只有 beta 件**（26.3.0.0-beta / 26.3.0.1-beta，无 release）。
   - **⑤ 两个改写表纪律（本批抓到的真 bug，已修）**：(a) 26.x 的 `mouseClicked(MouseButtonEvent,boolean)` 换形原先只写在 **fabric** 表里 ⇒ neoforge 26.x 漏改、报「实际参数列表和形式参数列表长度不同」；已**提到共享的 `apply26xxShared`**。(b) 该换形**必须早于** `screen`→`gui.screen()` 换形（前者的匹配字面量里带 `client.screen.`），否则改不到；neoforge 侧另需补 `MouseButtonEvent` / `MouseButtonInfo` 两条 import。
   - **⑥ 前置 / 未取证**：fabric 侧仍须工程带 fabric-api（实测坐标 `net.fabricmc.fabric-api:fabric-api:0.155.3+26.1.2`，26.1 去混淆档用 `implementation` 不用 `modImplementation`）；neoforge 26.1 工程无 mappings 配置（去混淆）。~~`newworld` 造世界面**两平台都未取证**，保持 fail-closed 桩~~ —— **本条已被 2026-10-03 推翻**：`newworld` 已实现并取证（`applyNewworld26xx`），26.x 两平台共用；见坑位 53 与「平台降级矩阵」。**真机**：fabric 26.1.2 已跑通（见坑位 47–49）。
47. **driver 路线必须在 `run/options.txt` 里关掉「失焦即暂停」，否则每个移动断言都判红（2026-10-03 实测，最容易白扔一轮）**：驱动靠 `KeyMapping.setDown` + 每 tick 重按来驱动移动，而 MC 默认 `pauseOnLostFocus:true` ⇒ 只要游戏窗口失焦（agent 侧的 IDE/终端一抢焦点就会失焦），单人世界**直接暂停**，角色纹丝不动。症状：日志 `[QA] fly on=true` / `[QA] look …` 都正常，唯独 `[QA] assert moved -> FAIL :: delta=1.20 min=5.00`（`state.json` 的 `move.delta` 甚至读作 `0.0`）——很像「按键 API 在该档不生效」，其实是世界没在跑。**判据 = 比对已经跑绿的实例的 `options.txt`**：本轮实测 `fabric-1.21.11` / `quilt-1.21.10` 都是 `pauseOnLostFocus:false`，出问题的 `fabric-26.1.2` 是 `true`。⇒ 起 dev 客户端前把这两行钉进 `run/options.txt`：`pauseOnLostFocus:false`（世界照跑）+ `onboardAccessibility:false`（跳过首次启动引导屏，见坑位 41）。
48. **`run/options.txt` 缺键 = 走默认值，别只看文件在不在（2026-10-03 实测）**：上面那两个键**不是每个新实例都有**——`onboardAccessibility` 缺失时等价于 `true`（MC 首次启动就弹引导屏），`pauseOnLostFocus` 缺失时等价于 `true`（失焦即暂停）。⇒ 读 `options.txt` 要按**键是否存在**判，不能因为「文件在」就假定环境就绪；`options.txt` 的 `version:` 行是**选项文件自身的版本号**（≠ 世界 DataVersion、≠ 游戏版本），别拿它当版本判据。
49. **`%JAVA_HOME%\bin\java.exe -version` 是 JDK 体检的第一条命令（2026-10-03 实测）**：本机 JDK 25 目录被解压坏（`lib/` 只剩一个 `modules`，没有 `jvm.cfg`）后，`gradlew` 报的是**误导性**的 `Gradle requires JVM 17 or later to run. Your build is currently configured to use JVM 8.`——看起来像 `JAVA_HOME` 没设或 `.bat` 编码坏了（坑位 43 也报同一句），实际是 `java.exe` 自己起不来（`Error: could not open '…\lib\jvm.cfg'`）。⇒ 环境报「JVM 8」时**先单独跑一次 `java -version`**：能打出 `openjdk version "25…"` 再往 Gradle 侧找；打不出就重解压 JDK（本轮从留存 zip 重解压即愈）。
50. **轮询 `latest.log` 判轮次要先把日志清空（2026-10-03 实测）**：`latest.log` **是新建客户端时才被截断重建**的 ⇒ 在「起游戏 → 轮询等 `[QA] ERROR`」的编排里，若不等它重建就读，会**读到上一轮留下的 `[QA] ERROR`** 并立刻误判成新一轮失败（本轮就白判了一轮）。⇒ 编排脚本在 `spawn` 之前先 `fs.writeFileSync(latest.log, "")`，或按 mtime/size 只在**本轮新增**的区间里匹配。
51. **`shot` 步的「等截图落盘」预算已从 60 tick 提到 200 tick（2026-10-03 实测，慢盘必踩）**：截图是**异步写盘**的（`Screenshot.grab` 之后由渲染线程落盘），解释器原实现只给 **60 tick（3 s）**；在 U 盘级 gameDir（实测 fabric-26.1.2 的 `E:`）上「请求 → 落盘」要 **4 s 以上** ⇒ 日志出现 `[QA] shot testId=… （等落盘）` 后紧跟 `screenshot_timeout :: shot：60 tick 内未见新截图落盘`，**而 PNG 其实已经写进 `run/screenshots/` 了**（这一轮的 `2026-10-03_10.23.31.png` 就是它）——典型的「文件在、判红」假红。⇒ 生成器已把该预算改为常量 **`SHOT_WAIT_TICKS = 200`（10 s）**（`src/generators/playtest-driver.ts`，两处引用同一常量）；判读时若仍见到 `screenshot_timeout`，先看 `run/screenshots/` 里有没有比请求时刻更新的 `.png`，别直接当失败。
52. **给 26.x scaffold 补 Gradle wrapper 的正确取证路径：上游 `fabric-example-mod` 的**版本化分支**（2026-10-03 实测；同时暴露两个坑）**：本仓 `fabric/1.21.4 / 1.21.8 / 1.21.10 / 26.1.2` 四档是 `mode=reference` 无 wrapper 的「空洞档」，补它的唯一合法来源是**上游模板自己钉的 Gradle 版**，路径 = `https://raw.githubusercontent.com/FabricMC/fabric-example-mod/<MC 版本分支，如 26.1>/gradle/wrapper/gradle-wrapper.properties`（分支命名**是 MC 版本号**，不是 `main`）。实测该分支给出 **Gradle 9.7.1 + loom_version 1.18-SNAPSHOT + loader 0.19.5**（旧记的 `1.17-SNAPSHOT` 已过期）。**坑 a**：`gradlew.bat` **不能直接抄上游那份** —— git 会把仓库里的 `.bat` **行尾归一化成 LF**（实测上游 2766 B / CR=0），而 Gradle wrapper 任务的产物是 **CRLF**（2848 B / CR=82），本仓 S13 门禁要求纯 CRLF ⇒ 必须用**该版本的发行包自己跑 `gradle wrapper` 任务**生成（`gradle -g <home> wrapper --gradle-version 9.7.1 --offline`，需先有 `settings.gradle`；`--no-validate-url` 会把 props 写成 `validateDistributionUrl=false`，**别加**）。**坑 b**：wrapper jar 与发行包内层条目逐字节相同（`gradle-9.7.1/lib/plugins/gradle-wrapper-main-9.7.1.jar!gradle-wrapper.jar`，47505 B / `7a9ce74c`），可作独立的第二出处。**坑 c**：补完后**必须**给该 scaffold 加同系 `.gitignore`（含 `!gradle/wrapper/gradle-wrapper.jar` 反选）——否则根 `.gitignore` 的 `*.jar` 会把新补的 wrapper jar 吃掉，门禁报「处于 gitignored 状态」，症状与「未跟踪」不同但同在 `assert-scaffold-wrappers` 一条腿上。

53. **`newworld` 是 `name=` 具名参数；且 `EVIDENCE_DIR` 与 `PLAN_FILE` 是两个独立常量（2026-10-03 真机实测，连踩两下）**：
   - **a) DSL 语法**：`newworld <目录名>`（位置参数）**不成立**——驱动报 `[QA] ERROR: [round 1] newworld：既未给 name= 且 WORLD 也为空`。正确写法 **`newworld name=qa_<tag>`**（`createWorldPlatform` 里 `optS(rest, "name", WORLD)`）。**同族通用规则**：driver 的 plan DSL 里 `wait` / `land max=` / `move key= ticks=` / `scan radius= ...` 都是**具名**参数，别凭「看起来像命令行」就写位置参数。
   - **b) 两处占位符**：生成物里有 **两个**含 `<runId>` 的常量——`EVIDENCE_DIR` 与 `PLAN_FILE`（`PLAN_FILE` **不**由 `EVIDENCE_DIR` 拼出，是各自独立写的字面量）。装机时只替一处 ⇒ 驱动能进世界、`state.json` 也落对地方，但**热载剧本读的是 `playtest-evidence/<runId>/plan.txt`**，`Path.of` 在 Windows 上直接抛 `InvalidPathException: Illegal char < at index 18`，然后**静默回落到内置 `PLAN`**（日志里表现为「你的 plan.txt 一行没跑，却看见了 `mark: village:fly-and-probe` 这种内置场景的步骤」）。⇒ 正规做法是**给 `generate_playtest_driver` 传 `evidenceDir=`**（生成器两处同源），而不是事后字符串替换；非要做替换就 `replaceAll` 并**断言占位符已清零**再落盘。
54. **NeoForge 26.x 的 `FMLEnvironment` 只有 `getDist()` 方法，没有 public `dist` 字段（2026-10-03 javap 实测，会直接编译不过）**：`net.neoforged.fancymodloader:loader:10.0.36.jar` 里 `public final class FMLEnvironment` 的全部成员就是 `public static Dist getDist()` + `public static boolean isProduction()`——写 `FMLEnvironment.dist` 编译报找不到符号。**正解**：`net.neoforged.fml.loading.FMLEnvironment.getDist().isClient()`（`net.neoforged.api.distmarker.Dist` 的常量 `CLIENT`/`DEDICATED_SERVER` 与实例方法 `isClient()`/`isDedicatedServer()` 均已核）。**顺带一条找类的经验**：`FMLEnvironment` / `Dist` / `Mod` 都**不在** `neoforge-<ver>-universal.jar` 里（universal 只有 `net.neoforged.neoforge.*`），`SubscribeEvent` / `IEventBus` 也**不在**那儿（在 `bus-<ver>.jar`）；`javap` 找不到 ≠ 版本没有该类，先换 jar 再下结论。
55. **26.x 真机矩阵：NeoForge 26.1 / 26.1.1 / 26.3 上游只有 beta 件；fabric-api 的 26.2/26.3 子模块 404 是瞬时不等于缺件（2026-10-03 实测）**：
   - **a) NeoForge 版本锚点**：`https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml` **可达**（返回 1 771 个版本；旧注释称该端点 404 是错的）。逐条按 pom 里 `net.neoforged:neoform:<MC 三段>-<n>` 依赖核出 MC→neo：`26.1.2 → 26.1.2.114`（release）、`26.2 → 26.2.0.88`（release）、**`26.1 → 26.1.0.19-beta`**、**`26.1.1 → 26.1.1.15-beta`**、**`26.3 → 26.3.0.43-beta`**（后三者上游**没有**非预发布件）。⇒ 跑这三档只能用 beta，不是本仓漏抓。
   - **b) fabric-api 的假 404**：`0.161.0+26.2` / `0.161.0+26.3` 的**聚合 pom 与其子模块**（`fabric-particles-v1` / `fabric-object-builder-api-v1` / `fabric-client-gametest-api-v1` / `fabric-sound-api-v1` …）在 `maven.fabricmc.net` 上**逐个复验都是 HTTP 200**。构建报 `Could not GET …pom` 是**瞬时网络错误**（本机实测：与正在跑的游戏客户端抢带宽时必现，重跑即过）⇒ **判「上游缺件」之前必须单独 curl 一次那个 URL**，别把瞬时失败写进结论。
   - **c) 26.1 线共用一个 fabric-api 件**：Modrinth 的 `0.155.3+26.1.2` 的 `game_versions` **同时**声明 `26.1` / `26.1.1` / `26.1.2` ⇒ 26.1.x 三档填同一个坐标；26.2 用 `0.161.0+26.2`、26.3 用 `0.161.0+26.3`。
   - **d) 真机结果（fabric 侧）**：`26.1` / `26.1.1` / `26.1.2` / `26.2` / `26.3` **五档村庄剧本首轮全绿**（`newworld` 造世界 → `locate` → 飞抵 → `forceload` → 落地 → `scan` → `assert scan_blocks` PASS → `[QA] DONE` / exit-code 0）。读数：`26.1` `entities hits=6`/`blocks hits=1574`、`26.1.1` `5`/`1970`、`26.2` `5`/`2151`、`26.3` `10`/`1939`；`26.1.2` 另有一条 20 步变体（`blocks hits=10`）。见「平台降级矩阵」。
56. **MDG（NeoForge）建实例的瓶颈是「首次拉额外构件」而不是驱动；且失败报的是**误导性**的 configuration-cache 错（2026-10-03 实测）**：
   - **形状**：`build-neoforge-26.1.1.log` 只有 4 行就 `BUILD FAILED`（18 s），第一条像是 `1 problem was found storing the configuration cache.` / `Configuration cache state could not be cached: field artifactManifestEntries of task :createMinecraftArtifacts …` —— 看着像 configuration cache 的 bug，**真因在紧接着的 `Caused by`**：`Could not resolve all artifacts for configuration ':neoFormRuntimeDependenciesCompileClasspath'` → `Could not download loader-11.0.5.jar (net.neoforged.fancymodloader:loader:11.0.5)` / `Could not download sponge-mixin-0.17.0+mixin.0.8.7.jar` / `Could not download jtracy-1.14.38.jar` → `Could not GET` / `Could not HEAD`。⇒ **判 MDG 构建失败先看 `* What went wrong:` 之后的 `Caused by:` 那几行下载项**，别停在 configuration-cache 那句上。
   - **为什么是这三档**：`26.1`（`26.1.0.19-beta`）/ `26.1.1`（`26.1.1.15-beta`）/ `26.3`（`26.3.0.43-beta`）走的是 **beta 线**，其 pom 依赖 `fancymodloader:loader:11.0.5`；而已有缓存的是 `26.1.2` 线的 `loader:10.0.36`。⇒ **beta 档要多下一批先前没碰过的 jar**，在本机这种时好时坏的网络上就容易翻车。
   - **处置 = 构建重试（不是改配置）**：同一份工程连跑 3–5 次 `gradlew build` 即可过（已下成功的件进 Gradle 缓存，重试只补缺的那些）。本轮编排加了「构建最多重试 5 次、每次间隔 8 s」；**同时要给构建脚本回传退出码**——否则编排侧永远读到 0，会把「构建失败」当成成功继续起游戏（本轮踩过：`spawn` 的子进程只 `console.log` 了 exit code 却没 `process.exitCode = code`）。
   - **附带一条判据**：MDG 的 `:createMinecraftArtifacts` 会在日志里逐条打 `*** Started working on <step>` / `DONE Completed <step> in <秒>`；**单步 800+ 秒是正常的**（实测 `downloadServer` 805 s），别据「很久没输出」就判挂——先看有没有新的 `HttpClient-1-Worker-N` 线程（`jstack` 里 worker 的 `elapsed` 比别的小很多 = 还在开新连接、还在干活）。
57. **低版本（1.16.5–1.19.4）补 driver 的正确取证路径：jar 全在 Gradle/loom 缓存里，不必下载（2026-10-03 实测，补了 fabric 4 + quilt 2 + neoforge 5 档）**：
   - **别只看 MCP 自己的 `mc-jars/`**（那里只有 26.x）；低版本件分三处：① fabric → `~/.gradle/caches/fabric-loom/<MC 版本>/net.fabricmc.yarn.<…>/minecraft-mapped.jar`（1.16.5/1.17.1）或 `minecraft-merged-named.jar`（1.18.2/1.19.4）——**是 Yarn 命名 jar，可直接 javap**；② quilt → `~/.gradle/caches/quilt-loom/<v>/`（只有 1.18.2/1.19.4，**没有** named jar ⇒ quilt 与 fabric 代码同源，编译时借 fabric 的同版 named jar）；③ forge → `~/.gradle/caches/forge_gradle/minecraft_user_repo/net/minecraftforge/forge/<v>_mapped_*/forge-*.jar`。javap 用 JDK 17+（本机 `G:\JAVA17\jdk-17.0.12_windows-x64_bin\jdk-17.0.12\bin\javap.exe`；**jdk25 那个目录是坏的、缺 `jvm.cfg`**）。
   - **一条命名层的硬分界**：**forge 1.16.5 是 MCP 命名，1.17.1/1.18.2/1.19.4 才是 mojmap**。判据 = javap 缓存的 mapped jar 找 `net.minecraft.core.Registry`（mojmap 有、1.16.5 无；1.16.5 里 `net.minecraft.client.Minecraft` 虽同名但 `net.minecraft.client.Screenshot`/`core.Registry` 均 NOT-FOUND）。⇒ 驱动代码是 mojmap 写的，**forge 1.16.5 不能直接套**。
   - **fabric/quilt 低版本的 6 处差异（javap 实测，详见 `rewriteForFabricLegacy` 注释）**：GUI 点击 `(double,double,int)`（无 `Click/MouseInput`）；注册表旧包 `net.minecraft.util.registry.Registry`（**无 `registry.Registries` 持有类**）；无 `IntegratedServerLoader`（⇒ `startIntegratedServer(String)`）；无 `ClientPlayNetworkHandler.sendChatCommand`（⇒ `ClientPlayerEntity.sendChatMessage(String)`，**靠前导 `/` 区分命令，不能沿用模板的去斜杠写法**）；1.17.1/1.16.5 `GameOptions` 键名旧形 `keyForward/…`（1.18.2 才改 `forwardKey`）；1.16.5 另：截图类 `ScreenshotUtils.saveScreenshot(File,int,int,Framebuffer,Consumer)`（**多 width/height 两参**）、无 `setScreen`（⇒ `openScreen`）、`Entity` 的 yaw/pitch 与 `player.inventory`/`player.abilities` 都是**公开字段**。
   - **neoforge 1.21.9+ 是第二道 GUI 点击分界**：1.21.3/5/8 仍是 `(double,double,int)`；**1.21.9+ 起是 `mouseClicked(MouseButtonEvent, boolean)`**——`_yarn-mojmap-pairs/yarn-mojmap-1.21.11.json` 实测 yarn `Click`→mojmap `MouseButtonEvent`、`MouseInput`→`MouseButtonInfo`（构造面 `gzc(double,double,gzd)`/`gzd(int,int)` javap 自官方 `minecraft_1.21.11_client.jar`）。NeoForge 事件栈在 20.6/21.1/21.11/26.1 逐档同形（`NeoForge.EVENT_BUS` + `client.event.ClientTickEvent$Post` 无 phase）。
   - **编译验证的两个 classpath 坑**：① **fabric-api 不能直接进 yarn 工程 classpath**——1.16–1.18 的 bundle 是**聚合无类**，1.19.4 的模块是 **intermediary 命名**（报 `找不到 class_310`）；本轮用**最小 stub**（只造驱动用到的 `ClientTickEvents`/`ClientReceiveMessageEvents` 两个类）绕开。② neoforge 1.21.x 的 merged jar 是 **class 文件版本 65.0（Java 21）**，**JDK 17 读不了**（报「类文件具有错误的版本 65.0，应为 61.0」）⇒ 需 JDK 21+（本机 `G:\graalvm-jdk-21_windows-x64_bin\graalvm-jdk-21.0.12+7.1`）。
   - **~~未做~~ 已做（2026-10-03 补，原记录作废）**：forge 1.16.5 / 1.17.1 / 1.18.2 / 1.19.4 四档**已全部实现并 javac 复验**（见坑位 59）。原「1.16.5 是 MCP 命名」的判据也**修正**：1.16.5 是**旧 mojmap**（`net.minecraft.client.gui.screen.Screen` 单数、`util.registry.Registry`、`ClientPlayerEntity`、`ClientPlayNetHandler`），不是 MCP。


58. **Minecraft 26.2 / 26.3 需要 ModDevGradle ≥ 2.0.148；2.0.144 在 NeoForm 的 `recompile` 步必失败（2026-10-03 实测，本机各重试 5 次全红）**：
   - **症状**：`gradlew build` 稳定失败（43 s–3 min），日志尾部是 `> Task :createMinecraftArtifacts FAILED` → `net.neoforged.neoform.runtime.graph.NodeExecutionException: Node action for recompile failed` → `Caused by: java.io.IOException: Compilation failed`；往上翻是**编译 MC 自身源码**时报的访问修饰符错，形如 `ERROR Line: 44, <..net.minecraft.core.HolderSet$1>..contents()....net.minecraft.core.HolderSet.Named..contents() … public in /net/minecraft/core/HolderSet.java`（匿名内部类覆写 `contents()` 的可见性弱于 `Named.contents()`）。
   - **一个会带偏的诱因**：紧邻的 `*** Started working on recompile` 之前常写着 **`REUSE Used cache of applyNeoforgePatches in 0.00s`** —— 别据此去怀疑「补丁缓存被污染」（那是 NeoForm 正常复用步骤缓存；清缓存重跑同样红）。
   - **判据/处置**：把 `net.neoforged.moddev` 换成 **2.0.148**（`https://maven.neoforged.net/releases/net/neoforged/moddev-gradle/maven-metadata.xml` 的 `<release>`，as-of 2026-10-03；该线 2.0.136…2.0.144、2.0.146、2.0.147、**2.0.148**）后**同一份工程一次通过**（`BUILD SUCCESSFUL in 5m 50s`，recompile 步 `Total runtime: 254.80s`）。⇒ **26.2 / 26.3 的 MDG 钉值要比 26.1 线高**；`26.1` / `26.1.1` / `26.1.2` 实测在 **2.0.144** 下正常（三档都已真机跑绿）。
   - **一般化**：**当 MC 版本比手里的 MDG 新时，先查 MDG 有没有更新版本** —— 「NeoForge 补丁集 + NeoForm 的 recompile」这一步与 MC 版本强耦合，MDG 落后会在这里炸，**不会**报「不支持的 MC 版本」这种直白的错。本仓 `neoforge/26.1/scaffold` 钉的 `2.0.144` 对 26.2/26.3 **不够**（该 scaffold 是 26.1 档，未改；跑 26.2/26.3 请自行升 2.0.148）。

59. **forge 1.16.5–1.19.4 四档 driver：四条互不相同的 API 面 + 一个把 `newworld` 整段关掉的注入缺陷（2026-10-03 实测，javac 4/4 + 回归面 4 档全绿）**：
   - **四档边界（javap 实测；jar 全在 `~/.gradle/caches/forge_gradle/minecraft_user_repo/net/minecraftforge/forge/<v>_mapped_*/`，免下载）**：
     - **1.16.5 = 旧 mojmap**（1.17 大批改名之前，**不是 MCP**）：`gui.screen.Screen`（单数）/ `client.entity.player.ClientPlayerEntity` / `client.network.play.ClientPlayNetHandler` / `util.registry.Registry`（`BLOCK/ITEM/ENTITY_TYPE` + `getKey(T)`）/ 截图 `util.ScreenShotHelper.grab(File,int,int,Framebuffer,Consumer)`（方法名也是 `grab`，**多 width/height 两参**；窗口尺寸是 `MainWindow.getWidth()/getHeight()`，**无** `getFramebufferWidth()`）/ `Minecraft.options` 的类型是 `net.minecraft.client.GameSettings`（键名仍 `keyUp…`，`KeyBinding.setDown` 在）/ `Entity.yRot·xRot` 与 `PlayerEntity.inventory·abilities` 是**公开字段**（无 `setYRot/getYRot()`、无 `getInventory()/getAbilities()`）/ `Entity.isOnGround()`。
     - **1.17.1 / 1.18.2**：无 `WorldOpenFlows` ⇒ 自动进世界 `Minecraft.loadLevel(String)`；无 `ClientPacketListener.sendCommand` ⇒ 命令走 `LocalPlayer.chat(String)`（`chat` 对 `/` 开头当命令，**要补回斜杠**）；注册表是 `core.Registry` 静态字段（DefaultedRegistry，1.19.3 起才叫 `BuiltInRegistries`）；`Entity.isOnGround()`。
     - **1.19.4**：与 1.20.1 **基本同形**（`createWorldOpenFlows().loadLevel(Screen,String)` / `createFreshLevel(...,Function<RegistryAccess,WorldDimensions>)` 4 参无尾 Screen / 7 参 `LevelSettings` / `BuiltInRegistries` / `sendCommand` / `Screenshot.grab` 全在）；**唯一差异** `Entity.onGround()` → `isOnGround()`（`onGround()` 是 1.20 才改的名，**1.16.5–1.19.4 一律 `isOnGround()`**）。
   - **注入缺陷（真坑，影响面超出 forge）**：`rewriteForForge()` 里 `s.replace(<fabric fail-closed 文案>, <forge createFreshLevel>)` 的**搜索串与模板逐字不符**（模板是 `本档（fabric 基表，≤1.21.x）…`，搜索串写成 `本档（fabric）…`）⇒ 注入**从未命中**，`newworld` 在 forge 1.20.x / neoforge 1.20.1–1.21.x / fabric·neoforge 26.x 上**全部退回 fail-closed 桩**。改成 `replaceAll` + 对齐文案后，26.x 那份替换块（`applyNewworld26xx`）**第一次被执行**并被真机编译证过。⇒ **教训：改写表里的「长字符串搜索替换」必须与模板逐字一致，且替换块必须被编译过**——死代码不会报错，只会静默退回桩。
   - **⚠ 形态更正（2026-10-03 二次复核，覆盖本文早先的相反记载）**：`26.x` 的 `LevelSettings` **只有 5 参一个构造** —— `LevelSettings(String,GameType,LevelSettings$DifficultySettings,boolean,WorldDataConfiguration)`（javap 实测 `E:\MC_GAME\fabric-26.1.2\.gradle\loom-cache\...\minecraft-merged-043a8b3edf-26.1.2.jar`，**该 jar 就是构建实际用的**；同一份驱动产物在该档 `gradlew build` 真机编译通过）。**本文早先写的「该构造不存在、26.1.2 是 7 参 `(String,GameType,boolean,Difficulty,boolean,gamerules.GameRules,WorldDataConfiguration)`」是错的**（当日另一路读数，未在真机编译面上核；`net.minecraft.world.level.gamerules.GameRules` 那条也一并作废）。方法见坑位 61：**形态之争看产物 + 真机编译，不看注释**。
   - **编译验证的工具链两坑**：① **26.x 客户端 jar 是 class major 69（Java 25）** ⇒ 须 JDK 25（`G:\jdk25\jdk-25.0.4.1+1` 的 **javac 可用**，坏的是那台的 Gradle 启动器——别因坑位 49 就放弃整台）；② **JDK 25 对缺失 `org.jspecify.annotations.Nullable` 的类签名更严**（同 jar 用 JDK 21 能过、JDK 25 报 `无法访问 Nullable` 并把同类的 `getX/getY/getZ` 一起判「找不到符号」）⇒ fabric 26.x 用 neoforge 26.1.2 的 merged jar（major 65）+ JDK 21 编译（vanilla 名同 mojmap，只有 FAPI 两类走 stub）。
   - **未做**：四档**真机未跑**（编译验证 ≠ 真机验证）；`newworld` 在 1.16.5–1.18.2 保持 fail-closed（`LevelSettings/WorldDimensions` 构造面不同，未取证）。

60. **`in_jvm_player_agent` 首次真机（fabric 26.1.2，2026-10-03）：五条意图链全绿 + 三条会把会话搞红的真坑**：
   - **实测链**（每条一次 `playtest_intent write`，逐条读 `state.json`）：`observe radius=64 blocks=minecraft:oak_log` → `scan_written`（`scan.nearest=oak_log@-34.5,71,-2.5`，`detail=entities=n/a blocks=hit`）→ `walk_to x=-34 z=-2 tol=3` → `distance_le_tol_and_moved_ge_min`（`detail=dist=2.75 tol=3.00 traveled=6.28 min=6.02`，玩家真从 `-26.1,-6.4` 走到 `-31.5,-3.2`）→ `screenshot testId=fabric-26.1.2-intent` → `screenshot_file_nonempty`（`file=2026-10-03_20.22.16.png bytes=351378`）→ `stop` → `driver_stops`。`exit-code=0`；`rounds.jsonl` 第 2 轮 `ok:true intents:5`；`qa.log` 只含本轮（历史在 `rounds.jsonl`）。
   - **坑①（fail-closed 不是静默）`observe` v1 必须给 `entities=` 或 `blocks=`**：只给 `radius=` 会被判红 `failure=observe_need_scan`（`detail=observe 需要 entities= 或 blocks=（v1：空扫无判据）`）——**这不是 bug，是设计**：空扫没有判据就不许算观测证据。**它是本链的第一条，正好把「后置条件真的会拒」证出来了**（`intents[]` 里 `ok:false` 的那条）。
   - **坑②（真 bug 级易用性缺口）`playtest_intent` 的菜单默认查找找不到 driver 写的菜单**：生成器把 `playtest/intent-menu.json` 落在**工程根**（`<proj>/playtest/`），而工具默认按 `<evidenceDir>/intent-menu.json` → `<evidenceDir>/../playtest/intent-menu.json` 两级找（`src/playtest-intent/index.ts:99`）；**推荐做法把 evidenceDir 放在工程之外**（`<授权根>/instances/<tag>/evidence-intent`），于是两级**同时落空** ⇒ 不显式传 `menuPath=<proj>/playtest/intent-menu.json` 就 `MENU_NOT_FOUND`。**本轮修法**：从生成器的 `files` 载荷里把 `playtest/intent-menu.json` 取出来、写进工程根，再 `write` 时显式 `--menuPath=`。
   - **坑③（判活会看错）`state.json` 的 `at` 是「最后一条意图发生的时间」，不是文件写入时间**：驱动每次刷新状态时 `at` 不一定变 ⇒ 拿 `at` 判「驱动是不是停了」会误判（本轮一度据此以为驱动卡死，实际它在正常轮询邮箱）。**判活看三件**：java 进程命令行（`-Dfabric.dli.config`）、`state.json` 的**文件 mtime**、`intent.done.json` 的更新。
   - **顺带两条口径**：`screenshot` 的 PNG 落 **`<gameDir>/screenshots/`**（`runClient` 的 gameDir 是 `run/`，即 `run/screenshots/`），**不是工程根**；判据 `screenshot_file_nonempty` 的 `ageMs` 是「文件 mtime 相对请求时刻」，**负值表示文件比请求还新**（正常，不要读成负年龄=坏）。默认剧本 `waitintent max=6000`（5 min）**可能在你发第一条意图之前就过期**（本轮第 1 轮整轮判红 `waitintent：max tick 内没等到 intent.json`）——**驱动不退出**，回到守候 `plan.txt` 的 idle 态，**重写一次 `plan.txt` 即在同一进程开新一轮**（改 `waitintent max=30000` 更稳妥）。

61. **`applyNewworld26xx` 的 `LevelSettings` 形态：以「生成器当前吐出的驱动能编译过」为准（2026-10-03 复核）**：
   - 2026-10-03 同日两次读出过**两种互斥形态**（`DifficultySettings` 5 参 vs `gamerules.GameRules` 7 参），是**并发写入/陈旧读数**所致。**判定方法（不靠记忆、不靠读源码的注释）**：跑一次 `generate_playtest_driver`（`write=false`）拿到 `files["playtest/PlaytestQaDriver.java"]`，grep 两个串——现测 `DifficultySettings` 命中 **7**、`level.gamerules.GameRules` **0** ⇒ **当前生效形态是 5 参 `LevelSettings(String,GameType,LevelSettings$DifficultySettings,boolean,WorldDataConfiguration)`**，且该驱动在 fabric 26.1.2 **真机编译通过**（同一 `applyNewworld26xx` 块也被十个 26.x 实例的构建证过）。**同时确认注入确实命中**（不是静默退回桩）：同一产物里 `WorldPresets::createNormalWorldDimensions` 命中 1、`registryOrThrow(...LEVEL_STEM)` **0** ⇒ `applyNewworld26xx` 的搜索锚**匹配**、替换已生效。
   - **一般化**：同一份文件出现两种互斥读数时，**别问「哪个注释更新」**（注释就是被争的物），跑一次生成器看**产物**、再拿「产物能否在真机编译 + 跑通」定胜负。

62. **forge 1.13.2 / 1.14.4 / 1.15.2 三档 driver：三条互不相同的命名层，外加重构自己造出来的两个缺陷（2026-10-03 实测，javac 3/3 + 回归面 6 档全绿）**：
    - **三档边界（javap 实测；jar 全在 `~/.gradle/caches/forge_gradle/minecraft_user_repo/net/minecraftforge/forge/<v>_mapped_*/`，免下载）**：
      - **1.13.2 = MCP 命名层（与 1.14+ 的 mojmap 完全不同源）**：`net.minecraft.block.state.IBlockState`（**`World.getBlockState()` 返的是接口 IBlockState，不是 `BlockState` 类** ⇒ 声明与 import 都得用 `IBlockState`）/ `net.minecraft.item.ItemStack` / `net.minecraft.client.gui.GuiScreen` / `client.gui.inventory.GuiInventory` / `client.entity.EntityPlayerSP` / `client.multiplayer.WorldClient`（**不是** `client.world.WorldClient`）；`Minecraft.world/player/currentScreen/gameSettings/gameDir/mainWindow` 全是**公开字段**（**无 `getWindow()`**）+ `getFramebuffer()` + `displayGuiScreen(GuiScreen)` + `launchIntegratedServer(String,String,WorldSettings)`；`GuiScreen` 关屏是 **`onGuiClosed()`**（也有 `close()`，但没有 `onClose()`），`mouseClicked` 声在父类 `GuiEventHandler`；`KeyBinding` **无 `setDown`** ⇒ 静态 `KeyBinding.setKeyBindState(Input,boolean)`；截图 `ScreenShotHelper.saveScreenshot(File,int,int,Framebuffer,Consumer)`；命令 `EntityPlayerSP.sendChatMessage(String)`；`WorldClient` 取实体用公开字段 **`loadedEntityList`**（无 `getAllEntities()`）；**`TickEvent` 在 `net.minecraftforge.fml.common.gameevent`**（1.14 才搬到 `net.minecraftforge.event`）；注册表 `ForgeRegistries.BLOCKS/ITEMS/ENTITIES.getKey(V)`；BlockPos `add(int,int,int)/up()/down()/toImmutable()`。
      - **1.14.4 = 旧 mojmap 但字段名整批更旧**：`world` / `currentScreen` / `gameSettings` / `gameDir` / **`mainWindow` 公开字段（无 `getWindow()`）** / `getFramebuffer()` / `displayGuiScreen` / `launchIntegratedServer(String,String,WorldSettings)`；`ClientWorld.getAllEntities()`；`PlayerInventory.getStackInSlot(int)`；`Entity.rotationYaw·rotationPitch·onGround` 公开字段 + **位置字段 `posX/posY/posZ`（无 `getX/getY/getZ`）** + `getPosition()`；`PlayerAbilities.isFlying`（1.15.2 才改 `flying`）+ `EntityPlayerSP.sendPlayerAbilities()`（**无 `onUpdateAbilities`**）+ **`sendChatMessage(String)`（无 `chat`）** + `ScreenShotHelper.saveScreenshot(...)`（**不是 grab**）；`MainWindow.getScaledWidth/Height()`（无 getGuiScaled*）；BlockPos **`up()/down()/toImmutable()/add(int,int,int)`**（1.15.2 才改 below/immutable/offset）。
      - **1.15.2 = 与 1.16.5 同族，只差三处**：`Minecraft.selectLevel(String,String,WorldSettings)`（**无 `loadLevel`**）；`Entity.onGround` 公开字段（1.16.5 才是 `isOnGround()`）；**`Entity` 既无 `blockPosition()` 也无 `getPosition()`**（javap 只有 protected `getOnPos()` 与 `Vec3d position()`）⇒ 只能现造 `new net.minecraft.util.math.BlockPos(getX(),getY(),getZ())`。其余：`yRot/xRot`、`PlayerInventory.getItem(int)`、`KeyBinding.setDown(boolean)`、`ScreenShotHelper.grab(...)`（**grab 这个名字只有 1.15.2/1.16.5 有**）、BlockPos `below()/immutable()/offset(int,int,int)`、`MainWindow.getGuiScaledWidth/Height()`、`PlayerAbilities.flying`、`WorldType.NORMAL`（**1.14.4/1.13.2 才叫 `DEFAULT`**）。⇒ **「同族」不等于「同表」**：1.14.4 与 1.15.2 的差异点至少 7 处（字段名 5 + 位置访问器 + BlockPos 名 + 能力字段名 + 命令入口 + 截图方法名），逐条都得单独判。
    - **缺陷①（重构自己造的）共用改写块重构时，被两支共享的语句要挂在「最内层公共祖先」上**：原表里 `createWorldOpenFlows().loadLevel(null,WORLD)` → `client.loadLevel(WORLD)` 与 `sendCommand` → `chat` 两条住在 `1.16.5|1.17.1|1.18.2` 的共用分支；重构时把它们跟着 `1.17.1/1.18.2` 分支走了 ⇒ 1.16.5 立刻回红（`找不到符号: createWorldOpenFlows()` ×2 + `sendCommand` ×1）。修法 = 下移进「旧 mojmap 族共享块」，1.14.4/1.15.2 再由各自的自动进世界改写接续（`loadLevel(WORLD)` → `selectLevel`/`launchIntegratedServer`）。
    - **缺陷②（朴素替换吃串）`player.getX()` → `player.posX` 会把 `bp.getX()` 一起改掉**：1.14.4/1.13.2 的 Entity 没有 `getX/getY/getZ`（只有公开字段 `posX/posY/posZ`），而 **BlockPos 仍然叫 `getX()`**。用 `replaceAll("p.getX()", "p.posX")` 这种以短标识符结尾的模式，`bp.getX()` 也会被匹配（前缀 `b` + `p.getX()`）⇒ javac 报错从「`getX()` 找不到」升级成「`posX` 找不到（**类型为 BlockPos**）」——**看到报错里的类型变了就说明吃串了**。修法 = 负向 lookbehind `(?<![\w$])`。
    - **一般化（可当检查清单用）**：给一个「命名层同源但版本相邻」的档写改写表时，**别按「只差三处」的直觉省事**——先 javap 三组：① 字段 vs 访问器（`world`/`level`、`gameDir`/`gameDirectory`、`mainWindow`/`getWindow()`）；② 位置与朝向（`getX()` vs `posX`、`yRot` vs `rotationYaw`、`getPosition()` 是否存在）；③ **集合类上的同名方法**（BlockPos 的 `below`/`immutable`/`offset` 三个名字在 1.14.4→1.15.2 之间同时换过一次，最容易漏）。三组都取到实测读数再落笔。

63. **`fabric 1.14.4`：一天内从「做不了」翻成「已实现 + 编译验证」，以及「远古档补不补」的判定口径（2026-10-03 实扫 + 复跑）**
    - **先记当天的原判定（①②③），逐条附「下场」—— 这是本条最值钱的部分：两条被推翻、一条被绕开。**
    - ① 原判定：**事件面不同源**：本档 `fabric/1.14.4/.cursor/rules/05-events.mdc:35,195` 明写 1.14.4 用 **`ClientTickCallback.EVENT` / `ServerTickCallback.EVENT`**（FQCN 见同档 skill `mc-capability.md:18` 的 `net.fabricmc.fabric.api.event.server.ServerTickCallback`），并把「❌ 把 1.16+ 的 `ClientTickEvents` 抄到 1.14.4」列为反模式 ⇒ **模板里 `ClientTickEvents.END_CLIENT_TICK.register(...)` 那行在 1.14.4 是错的**，整块注册要换写法。
      ⇒ **下场：被推翻（javap 反证）。** `fabric-lifecycle-events-v1` **1.2.1**（FAPI `0.28.5+1.14` 的**真依赖模块**）里 `net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents` **存在**，带 `END_CLIENT_TICK : Event<EndTick>`，`EndTick.onEndTick(MinecraftClient)` 与 1.16.5 **同形**；`fabric-events-lifecycle-v0` 的 `ClientTickCallback` **也在**（两者并存，v0 是旧面）。⇒ **规则树那条反模式属过严/失准**（**未改**，见文末「没改的东西」）。
    - ② 原判定：**无聊天回包钩子**：driver 的 `cmd` 类断言（如 `/locate` 取结果）靠 `ClientReceiveMessageEvents.GAME` 抓回包；1.14.4 的 Fabric API **没有**对应事件，本档 05/06 两页规则也**没有任何 chat 钩子** ⇒ 这条功能只能靠 Mixin 自己实现，或整条 fail-closed。
      ⇒ **下场：半推翻 —— 真实情况比「1.14.4 特例」大一圈：整个 fabric legacy 族（1.14.4–1.18.2）都注册了一个不存在的类。** `ClientReceiveMessageEvents` 属 `fabric-message-api-v1`，而该模块在 `fabric-api` 的 **`0.28.5+1.14` / `0.42.0+1.16` / `0.46.1+1.17` / `0.77.0+1.18.2` 四档 POM 依赖表里都不存在**（最早带它的是 `0.87.2+1.19.4`）；1.14.4/1.16.5 的 **loom remapped 真模块 jar** 里 `*ReceiveMessage*` 类数 **0**。处置从「整条 fail-closed」降到「摘掉注册行 + 走 latest.log 兜底」（`goto parsed` 本来就带 `readLastChatLine` 兜底，解析不到就 fail-closed 判红）。
    - ③ 原判定：**无可用取证件**：本机 `.gradle/caches/fabric-loom/` 无 1.14.4（只有 1.16.5 起）；唯一制裁路径 `get_minecraft_source --version=1.14.4 --mapping=yarn` **被仓内校验门挡住**（实测 `MAPPINGS_CHECKSUM_MISSING`：`yarn 1.14.4+build.18` 上游无 `-mergedv2.jar` 的 `.sha256/.sha1` sidecar，`src/decompile/downloaders/yarn.ts:126` 拒绝无校验下载）。⇒ 无法 javac 验证 ⇒ **不加入 `PLAYTEST_VERIFIED_TIER`**。附带约束：本档 scaffold 写死 Java 8 ⇒ 驱动里 `Path.of(...)` 这类 J11+ **库** API 在 1.14.4 会 `NoSuchMethodError`。
      ⇒ **下场：被绕开（不是绕门）。** 那道门只守**该工具自己的下载+校验**路径；本档改用 **`fabric/1.14.4/scaffold` 自己的 Gradle 构建**（JDK 8 + Gradle 6.9.4 + loom 0.6.60）落盘 named jar（`BUILD SUCCESSFUL in 4m 19s`）⇒ `minecraft-1.14.4-mapped-net.fabricmc.yarn-1.14.4+build.18-v2.jar` + **真 yarn-remapped FAPI 模块 jar** 全在，**零门被绕过**。
    - **教训（比上面三条都值钱）：替身只能证「签名形状」，证不了「类存在」。** 本轮查出 1.16.5 那个「走 `ClientReceiveMessageEvents.GAME`」的结论**当年是用手写 FAPI 替身验的**——替身里作者自己写了那个类，于是「本版到底有没有这个类」这个最关键的问题被替身吞掉了。⇒ **判「类存在」必须拿真构件**（三路任选二：① 聚合件 POM/module 依赖表；② 真模块 jar 全量类名扫描；③ javap 对真 classpath）。替身只配补「本机没有该模块件」的签名缝隙，且**必须在产物里如实标注这是替身腿**。
    - **两条跨档编译缺陷（模板基线带的，与 1.14.4 无关，被 1.14.4 的取证顺手照出来）**：
      - **J11 库 API**：基线模板用了 `Path.of(...)`（Java 11）与 `Files.writeString(...)`（Java 11），而 `-source 8` **拦不住**。**真会炸的档**：`forge 1.15.2`/`1.16.5` scaffold 钉 `java.toolchain.languageVersion = 8`（**真用 JDK 8 javac**）、`fabric 1.16.5` 钉 `options.release = 8`（ct.sym 里没这两个方法）⇒ **编译期红**；`forge 1.13.2`/`1.14.4` 钉 `sourceCompatibility='1.8'` ⇒ JDK 8 构建直接红、新 JDK 构建则**运行期** `NoSuchMethodError`（1.16.5 及以下只支持 Java 8）。修法 = `Paths.get(...)` + `Files.write(p, (s).getBytes(StandardCharsets.UTF_8)[, opts])`。**坑中坑**：`Files.writeString` 的实参里有括号、逗号**以及字符串字面量里的逗号**（`",\"intents\":"`）⇒ 不能用正则切参，要**跳过字符串字面量**的配对括号扫描 + 按 `StandardCharsets.X` 那一参定位（该族 6 处实测 3–5 参，含 `StandardOpenOption.CREATE/APPEND`）。
      - **判据**：**改任何「Java 8 运行期的档」之后必须用 JDK 8 的 `javac` 复跑**。`-source 8` / `--release 8` 只拦语言特性与 ct.sym 里的 API，**JDK 8 的 rt.jar 才是唯一真闸**（`Path.of` / `Files.writeString` / `String.repeat` / `List.of` / `StringBuilder.isEmpty()` 都会被抓）。
    - **`quilt` 前置（不是缺陷，是口径）**：**quilt-loader 不含 Fabric API**（实测 `quilt-loader-0.31.0-beta.4.jar` 里 `net/fabricmc/fabric/api/` 类数 = **0**，只 bundle `mixinextras-fabric`），而 driver 的 tick/chat 钩子走 Fabric API ⇒ **quilt 档必须让工程自备 dev-only `fabric-api`**（本条的 quilt 1.21.11 硬约束条已这么写）。生成端本轮补了一条 **quilt 专用前置警告**（原先只有 26.x 警告提到 fabric-api 前置）。
    - **「远古档 scaffold 能不能补」的判定口径**：先看该档 `pack.meta.json` 的 `scaffold.mode` + `buildVerified` + `gaps[]`，再决定。本仓现况（2026-10-03 实扫，与各档自述一致）——
      - **不能补**（造了就是造假）：liteloader `1.8.9 / 1.10.2`、modloader `1.2.5 / 1.5.2` = `status:"draft"` + `mode:"source-only"` + `buildVerified:false`，gaps 逐字写「该加载器**无 Gradle 工程形态（MCP + Eclipse）**，给它造 `gradlew` 属造假」+「规则文件为未核实占位 ⇒ 降 draft」+「`download_official_mdk` → `MDK_NOT_PINNED`（LiteLoader 禁止再分发 / 工具链无 ModLoader MDK 通道）」。
      - **不需要补**（是设计）：forge `1.7.10 / 1.8.9 / 1.9.4 / 1.10.2 / 1.11.2` 无 scaffold，`status:"ready"` 且 note 写明「薄档：javadoc + `search_forge_docs`；仅 00/01/09；禁止邻档 API」。
      - **已补 / 可补**：liteloader `1.12.2`（`scaffold/{pure,hybrid}`；`hybrid` 是真 Gradle 工程 —— 能补的原因是 **FG2.3 仍支持 1.12.2**，而 1.8.9/1.10.2 要的是 FG 1.x/2.0 时代那条 LiteLoader 插件线）、modloader `1.6.4`（source-only 样本）。
      - **半套、只差用户手里的坐标**：rift `1.13.2` = `mode:"reference"` + `buildVerified:false`，gaps 写「`build.gradle` 无 `buildscript{}`（tweaker-client 插件 classpath/版本未核实，禁止默写）」「`MDK_NOT_PINNED`（Rift 无官方维护模板仓库）」「无 wrapper 三件套与 `settings.gradle`；`libs/` 需用户自备 rift dev jar」⇒ **只有拿到插件坐标的用户能补完，别替它猜**。
      - **判据一句话**：**「能不能补」取决于该加载器当年有没有 Gradle 工程形态 + 今天还拿不拿得到可再分发的 MDK/插件坐标**；两条缺一就别造 `gradlew`（那是给用户一个编译不过的假工程）。
    - **「driver（playtest 档）能不能补到远古版本」——成本评估（本轮实扫本机 cache，非推断）**：
      - **`forge 1.12.2` = 最现实，值得做 ⇒ 2026-10-04 已落地（tier 52）**：本机**已有** MCP 命名 + Forge 合并件 `~/.gradle/caches/minecraft/net/minecraftforge/forge/1.12.2-14.23.5.2847/stable/39/forgeBin-1.12.2-14.23.5.2847.jar`（FG2.3 的产物），**JDK 8 `javap` 已实测其 API 面**：`Minecraft` 的 `world`/`player`/`currentScreen` 是**公开字段**、`BlockPos` **存在**（`up()/down()/add(int,int,int)`；`offset` 只接受 `EnumFacing`）、`Entity` 的位置/朝向/落地全是**公开字段** `posX/posY/posZ/rotationYaw/rotationPitch/onGround`、`TickEvent$ClientTickEvent` 在 **`net.minecraftforge.fml.common.gameevent`**、`KeyBinding` **只有静态 `setKeyBindState(int,boolean)`**、截图是 **`net.minecraft.util.ScreenShotHelper`**（**不在 `client.gui`**）。⇒ 成本 = **一张 MCP 命名表（15–25 条替换，量级同 forge 1.13.2 那张）+ javap 取证 + JDK 8 编译 + 1 条 tier**；本档还有**完整 11 条规则树 + `buildVerified` 的 scaffold + 语料**（支撑面比 1.7.10–1.11.2 那五个薄档好得多）。真机跑只需 1.12.2 的 forge 环境（FG2.3 仍是可工作的老工具链）。
      - **✅ 落地实况（2026-10-04；上面这个成本预估是准的，但有两条预估没料到）**：实现 = `applyForgeMCP132` + 新增 `applyForgeMCP1122`，共 **8 处**差异（而不是预估的「一张 15–25 条表」）——① **Forge 三包在 1.12.2 是旧位置**：`fml.common.registry.ForgeRegistries`（1.13 才搬 `net.minecraftforge.registries`）、`fml.common.eventhandler.SubscribeEvent` + `EventBus`（1.13 才搬 `eventbus.api`）、`fml.common.gameevent.TickEvent`（同 1.13.2）；② **无 `Minecraft.getInstance()`** ⇒ `getMinecraft()`；③ **无 `mainWindow`** ⇒ 像素尺寸 `Minecraft.displayWidth/displayHeight` 公开 int 字段、GUI 缩放尺寸 `GuiScreen.width/height`；④ **截图无 Consumer 变体** ⇒ `ScreenShotHelper.saveScreenshot(File,int,int,Framebuffer)`（返 `ITextComponent`）⇒ `t -> {...});` 的 lambda 尾巴整个摘掉；⑤ `ITextComponent` **无 `getString()`**（1.13 才有）⇒ `getUnformattedText()`；⑥ `Entity.getName()` **返 `String`**（1.13 起才返 ITextComponent）⇒ `getName().getString()` 收敛成 `getName()`；⑦ 实体 id 走 **`EntityList.getKey(Entity)`**（`Entity` 无 `getType()`）；⑧ `EntityPlayer.capabilities`（非 `abilities`）、`KeyBinding.getKeyCode()`（非 `getKey()`）、`GuiScreen.mouseClicked(int,int,int)`（非 `double,double,int`⇒ 缩放坐标的 `/ 2.0` 也要去掉 `.0`，否则 `possible lossy conversion from double to int`）。
      - **⚠️ 两条「预估漏了」的**（值得进检查清单）：**(i) `GuiScreen.mouseClicked` 在 1.12.2 是 `protected` + `void`**（`GuiContainer` 覆写同样 protected；1.13 起才 `public boolean`）⇒ **进程内无法合成点击**。处置：`guiClicked` 改由**真实点击的后端** `PlayerControllerMP.windowClick(player.openContainer.windowId,0,0,ClickType.PICKUP,player)`（**public**，正是 `GuiContainer.mouseClicked` 里一次真实点击最终调用的容器入口）置位 —— **不是伪造**，语义写进产物注释。⇒ 教训：**「这版有没有那个方法」之外，还要问「它的可见性和返回类型够不够我调」**。**(ii) 编译验证的必要性再次成立**：第一轮 javac 就因 `mouseClicked` 收 int 而报两行 lossy conversion（第 ④ 处的连带项）。**回归**：`forge 1.13.2/1.14.4/1.15.2/1.16.5` 4/4 与 `fabric 1.14.4/1.16.5/1.17.1/1.18.2` 4/4 重跑仍全绿（三张共享表各加一个版本号未影响既有档）。**该档另有桥件**（BlackBoxPro 发布件含 forge 1.12.2）⇒ 老平台里它是唯一「driver 与桥两条路都在」的档（桥路线本批未跑）。
      - **`forge 1.7.10 / 1.8.9 / 1.9.4 / 1.10.2 / 1.11.2` = 不现实（成本 ≈ 新平台）**：本机 `forge_gradle` 缓存**从 1.13.2 起**（这五档一个构件都没有），`~/.gradle/caches/minecraft` 里**只有 1.12.2** ⇒ 第一步就卡在「起 FG 1.x/2.0 时代的老工程 + 联网拉 MCP 件」。更要命的是**结构**：1.7.10 **没有 `BlockPos`**（1.8 才加，要用 `int x,y,z` / `ChunkCoordinates`），渲染/GUI/事件面与模板差两代 ⇒ 不是「再写一张改写表」，而是**另写一套 driver**。收益端也没支撑（规则树是故意 3 条薄档、无 scaffold）。
      - **`modloader 1.6.4` = 结构上不可能**：该平台**没有 Gradle 工程形态**（MCP + Eclipse），而 driver 整条链路建立在 `gradlew runClient` 上 ⇒ 连「跑起来」都做不到；`modloader 1.2.5 / 1.5.2` 同理且规则树还是 draft。
      - **`liteloader 1.12.2` = 现实但低价值 ⇒ 2026-10-04 用户点名，已接入（tier 53，**仅 hybrid**）**：tick 入口面已定 = `com.mumfrey.liteloader.Tickable#onTick(Minecraft, float, boolean, boolean)`（本档核实表有名），驱动层只改 tick 挂接、产物零 `com.mumfrey.*` 依赖 ⇒ 与 forge 1.12.2 共用真构件 classpath 编译验证通过；**纯 litemod（`scaffold/pure`）仍不在链**（无 Gradle、无 Forge）。**低价值的判断同步修正**：该档的价值不在「多一个平台」，而在**它是唯一「driver 与桥两条路都在、且是 LiteLoader 系」的老档**（见坑 74 分档表）；`liteloader 1.8.9 / 1.10.2`、`rift 1.13.2` = **被 scaffold 面挡住**（前者不可补、后者等用户给坐标），driver 面不用谈。
      - **一句话结论**：**「补远古」若指 driver 档，唯一性价比成立的是 `forge 1.12.2`**（1 档，中等成本，构件已在盘）；1.7.10–1.11.2 与 modloader 全档要么成本 ≈ 新平台、要么结构上不可能 ⇒ **不建议做**，除非有明确用户需求。**⇒ 2026-10-04 用户点名 `forge 1.12.2`，已落地（tier 52，见上「✅ 落地实况」）；其余档维持「不建议做」，另起一套的调研见坑 74。**
    - **没改的东西（有意留着，别当漏做）**：① `fabric/1.14.4/.cursor/rules/05-events.mdc` 那条失准的 `ClientTickEvents` 反模式 —— 改规则树要同步 **7 面镜像**（`scripts/sync-skills.ps1`）并过 `assert-skill-mirrors` / `assert-rules-api-names`，属独立作业；② `quilt` 全族仍**无编译验证**（本机没有 quilt 的 yarn-remapped 模块件，1.18.2 档还要先定 QSL 面）⇒ 如实标「未编译验证」；③ 模板文件头那 7 行「签名出处」在 `1.16.5–1.18.2` 仍是 1.21.11 面的近似文本（1.14.4 已逐行校正）。

64. **DLI pass-through ⇒ 非 dev ⇒ 无 PackageAccessFixer ⇒ Bootstrap 阶段 `IllegalAccessError`（本批最值钱一坑；fabric 1.19.4 与 quilt 1.18.2/1.19.4 三侧同形，2026-10-04 实测）**：    - **症状**：客户端起得来、崩在 `Bootstrap.initialize`（世界加载前）：fabric 1.19.4 = `IllegalAccessError: class net.minecraft.registry.SimpleRegistry tried to access method 'void net.minecraft.registry.entry.RegistryEntry$Reference.setRegistryKey(...)'`（调用链 `SimpleRegistry.set` ← `Fluids.register`）；quilt 1.18.2 = `IllegalAccessError: class ChunkGeneratorSettings tried to access protected method DensityFunctions.method_41103`（`ChunkGeneratorSettings.clinit`）。**都是 vanilla 静态初始化**，改 driver / scaffold 代码治不了。
    - **日志判据（决定性）**：日志里搜 `dev-launch-injector in pass-through mode, missing or unreadable config file (…launch.cfg)`；quilt 侧另见 `Target namespace: intermediary`（**dev 必须是 `named`**）与 loader 的 `--gameDir` 之外没有任何 `fabric.development` 痕迹。见任一 ⇒ 本轮不是 dev 环境，结果不可信。
    - **机制（三路取证）**：① loader 反编译 —— fabric-loader 的 `net.fabricmc.loader.impl.transformer.PackageAccessFixer`（在 `FabricTransformer.transform` 里按 `isMinecraftClass && getLauncher().getMappingConfiguration().requiresPackageAccessHack()` 装；`requiresPackageAccessHack()` = 目标命名空间 `named`，而它 = `isDevelopment() ? "named" : "intermediary"`），作用是**把非 private 的访问标志改成 public**（`modAccess`：非 `ACC_PRIVATE` ⇒ 清掉包私有/protected、置 `ACC_PUBLIC`）；quilt-loader 有**同名同类** `org.quiltmc.loader.impl.transformer.PackageAccessFixer`，gate = `gameProvider.requiresPackageAccessFix()`（javap 实测 `QuiltTransformer`）。② DLI（dev-launch-injector）反汇编 —— 它读 `-Dfabric.dli.config=<loom 缓存>/launch.cfg`，把其中 `commonProperties`（含 `fabric.development=true`）设成系统属性；**文件缺失/不可读时 DLI 只打那条 warning 然后原样放行**。③ **无 loader 对照探针**：同 classpath、拿掉全部 loader 直接反射跑 `SharedConstants.createGameVersion()` + `Bootstrap.initialize()` ⇒ **同样 IAE**，证明 dev jar 本来就是靠 loader 的 fixer 兜底（不是驱动器/工程的问题）。
    - **根因**：自建启动器（dump 导出参数后直接起 JVM）**绕过了 loom 的 `configureLaunch` 任务**，而 `launch.cfg` 只由它生成 ⇒ DLI pass-through ⇒ `fabric.development` 未设 ⇒ loader 按**生产模式**跑（`Target namespace: intermediary`）⇒ 不装 fixer ⇒ 映射后跨包访问（如 1.19.4 yarn 把 `SimpleRegistry` 放 `net.minecraft.registry`、`RegistryEntry$Reference` 放 `net.minecraft.registry.entry`）在 Bootstrap 炸。
    - **修法**：启动前确保 `launch.cfg` 在场——跑 **`gradlew configureLaunch`**（quilt-loom **同名任务**；`configureClientLaunch` 是备选名），成功判据 = 文件生成 + 启动日志无 pass-through + `Target namespace: named`。**改任何自定义启动器时先检查这一条**：把「日志里有没有 pass-through / intermediary」做成启动后断言。

65. **natives 缺失 ⇒ LWJGL 起不来（fabric 1.16.5 实测）**：`[LWJGL] Failed to load a library` + `Could not initialize class org.lwjgl.glfw.GLFW`；`java.library.path` 指向的目录是**空的**。根因同 64：dump 路径不触发 loom 的 **`ExtractNativesTask`**（`gradlew extractNatives`）。修法 = 启动前从 launch.cfg 读 `java.library.path`，目录里 dll 数 ≤ 0 就补跑 `extractNatives`。**两代形态不同**：老 loom 把 DLL 抽到 `java.library.path` 目录（1.18.2 = 工程内 `.gradle/loom-cache/natives/1.18.2`，16 个 dll）；1.19.4 改走 **21 个 natives-jars 上 classpath**（launch.cfg 里根本没有 `java.library.path`）⇒ 「配置里没有 java.library.path」不是缺陷，别当缺件修。**旁证一条（观察，未深挖）**：1.17.1 首次 runClient 恰在 natives 抽取完成的瞬间启动（相隔 ~4 s）⇒ 进程死于 `0xC0000005`；natives 已在盘后干净重试即通过。

66. **老 loom 没有 DLI ⇒ 走官方 `gradlew runClient`，别套自建启动器（fabric 1.14.4 / 1.16.5 / 1.17.1 实测）**：loom 0.6.60（fabric 1.14.4，Gradle 6.9.4）与 0.10.31（1.16.5/1.17.1，Gradle 7.6.1/7.4.2）的 dump 读出来 **`mainClass=null`、无 `-Dfabric.dli.config`、无 `extractNatives` 任务**（natives/assets 全靠 runClient 任务链准备）⇒ 直接用 `gradlew runClient --no-daemon`（这几档的 Gradle **早于 8.4**，没有「jvmArgs 整个丢掉」那个坑，不需要自建启动器）。判据 = dump 的 `mainClass` 是否为 null；两代路线各自成立，别混。

67. **fabric 后两档 scaffold 的依赖钉子失配（实例侧修，2026-10-04 实测）**：
    - **1.17.1：`fabric.mod.json` 写 `"fabric-api": "*"`，但该档钉的 fabric-api `0.46.1+1.17` 聚合件声明的 mod id 是 `fabric`**（扫该 jar 的 `fabric.mod.json` 逐字）⇒ 启动即 `HARD_DEP_NO_CANDIDATE examplemod requires fabric-api`。**1.18.2 的 `0.77.0+1.18.2` 才是 `fabric-api`** ⇒ 这条是**按发布代分叉**的，别一律写 `fabric` 或一律写 `fabric-api`（1.16.5/1.14.4 脚手架本来就是 `fabric`）。
    - **1.14.4：`fabricloader >= 0.3.7.111`（2019 年的钉子）与 `"java": ">=8"` 两条都不可满足**：运行时 loader 是 `0.10.5+build.213`（比 0.3.7.111 新，语义上 ≥ 应成立，但报错逐字是 `requires 0.3.7.111 or later of fabricloader, but 0.10.5+build.213 present` 的解析面怪异——实际是聚合件 id 与版本串口径叠加），且 loader 0.10.5 **没有 `java` 伪 mod** ⇒ `requires version 8 or later of mod java, which is missing`。实例侧修法 = 删 `java` 依赖 + `fabricloader >= 0.10.5`，然后 `gradlew processResources` 重建（**注意 `set "JAVA_HOME=…"` 要带引号的写法**，不引号会带上尾随空格报「invalid directory」）。

68. **loom 残锁把 Gradle daemon 停住（dump 阶段干等 >8 min；两次实测）**：强杀一次构建后，`%USERPROFILE%\.gradle\caches\fabric-loom\.<hash>.lock` 会留下，下一次构建的 daemon **park 在该锁上**（jstack 实证：`WindowsNativeDispatcher.CreateFile0` + `TransitiveAccessWidenerJarProcessor`）。**判据**：dump 的 json 迟迟不生成、wrapper 与 daemon 的 cpu≈0s、锁文件在盘。**处置**：杀掉这次构建的 java/node → `del /f /q "%USERPROFILE%\.gradle\caches\fabric-loom\*.lock"` → 重跑（两次都一次即愈）。**预防**：别在构建进行中强杀 wrapper；要杀就杀该次构建的 java 进程本身。

69. **两个游戏实例同开会互相冻结 driver（fabric-1.16.5 实测）**：前一轮遗留的手动 `gradlew runClient` 还在跑（**手动 runClient 不会在计划跑完后自退**），第二个实例进来后，1.16.5 的 driver 在 `land` 之后停住不动；**杀掉旧实例立刻恢复**。⇒ 跑批前先点清 java 进程（应为 0），每轮结束按命令行杀真身 JVM（含 `-Dfabric.dli.config`），别只杀 gradlew wrapper。

70. **重压机（tick 率掉到 ~5.6–7.7/s）下 driver 的三个固定预算都要上调——这是环境适配，不是 driver 缺陷（2026-10-04 实测）**：
    - **判据**：服务端日志刷 `Can't keep up! Is the server overloaded? Running <N>ms or <M> ticks behind` 且数字很大（实测单条 121–141 s / 2400–2800 ticks）；本机 16 GB RAM 只剩 ~2.5 GB 空闲、commit 35 GB。
    - **BUDGET_TICKS（默认 3600）**：驱动按**客户端 tick** 计预算，重压时墙钟被拉长 ⇒ 3600 tick 会被「世界加载（实测吃掉 ~1800 tick）+ forceload 的服务端追赶（~740 tick）」吃光，连 scan/断言都到不了（表现为 `[QA] ERROR: [round 1] budget exhausted (3600 ticks)`，而这条消息的括号里写的是「未进世界或条件永不成立」——**重压机上是误报**）。实例侧上调到 **12000** 即可跑完 15 步。
    - **SHOT_WAIT_TICKS（默认 200）**：截图是**异步写盘**；重压的 E: 盘实测**请求→落盘 83 s**，而 200 tick 在 5.6 tick/s 下只等 36 s ⇒ `screenshot_timeout` 判红，但 **PNG 其实已写出**（去 `run/screenshots/` 看请求时刻命名的文件；`state.json`/`qa.log` 里 `shot` 行与文件对得上就是环境超时，不是功能失败）。实例侧上调到 **1200**。
    - **改法**：只改实例里生成物 `PlaytestQaDriver.java` 的两个常量 + `gradlew classes` 重编译（不要改计划里的 wait 步去凑，那会改变剧本一致性）。

71. **`finish()` 的四连写在慢盘上要几十秒 ⇒ 判 verdict 的一方要等齐证据再杀 JVM（2026-10-04 实测，顺手修了自家启动器）**：一轮结束时驱动按序写 **`exit-code.txt` → `state.json` → `qa.log` → `rounds.jsonl`**（四个独立写）。重压下 exit-code 落盘后到下一件可隔 **60 s+**；启动器一见 exit-code 就杀 JVM，会把 `qa.log` / `rounds.jsonl` 直接砍掉 ⇒ 证据三件缺件（`inspect_playtest_evidence` 读作 `absent`）。**处置**：等到 `qa.log` 与 `rounds.jsonl` 都出现（或 180 s 上限）再读判决、再杀。**附带口径**：watch 模式下 `state.json` 的 mtime 会被守候期的周期性刷新改变，**不能**拿它判断 `finish()` 是否写完。

72. **`/locate` 的四代语法与回包文本（2026-10-04 逐档实测，驱动 `goto parsed` 对四代都能解析）**：`1.13.2 / 1.14.4 / 1.15.2` → **`locate Village`**（大写 V；回包 `The nearest Village is at [-240, ~, 272]`）；`1.16.5 / 1.17.1` → **`locate village`**（回包 `The nearest village is at …`）；`1.18.2` → **`locate village_plains`**（回包 `The nearest minecraft:village_plains is at [48, ~, 752]`）；`1.19.4` → **`locate structure minecraft:village_plains`**（回包同 1.18.2 带命名空间）。写驱动里 `goto parsed` 的等待步时，按该档语法发命令即可，回包文本差异由解析器容忍（认行内 `[x, ~, z]`）。

73. **系统内存压力会静默杀掉客户端（无 hs_err、无 crash-report；fabric-1.19.4 首轮 12/15 处死）**：表现为 java 进程消失、`exit-code.txt` 永不出现、日志无任何异常栈。**判据**：`Get-CimInstance Win32_OperatingSystem` 看 FreePhysicalMemory（当时 ~2.7 GB / 16 GB）与 commit（~35 GB）；**处置**：等负载回落重跑，重跑前先确认 java 进程数 = 0（别与残留实例叠跑，见坑 69）。

74. **老平台/老版本要不要「另起一套游玩方式」——调研结论（2026-10-04，本轮只调研未实现；用户问「与现在的隔离」）**
    - **先给出结构性事实（本轮实测，非推断）**：**现有链根本装不下这些平台**，原因是三层，且**每一层都是设计而非缺陷**：
      ① **工具面枚举就不接受**：`PLAYTEST_PLATFORMS = ["forge","neoforge","fabric","quilt"]`；对 `liteloader` / `rift` / `modloader` / `bedrock` 调 `generate_playtest_driver` 一律回 `未知 platform "X"：只支持 forge | neoforge | fabric | quilt`（files 为空）。
      ② **「forge」这几个薄档虽被接受，但按设计只出结构壳**：`forge 1.7.10 / 1.8.9 / 1.11.2` 实测产物 **1577 字符**且含 `TODO(未核实)`（`forge 1.12.2` 才是 96 920 字符的真驱动）—— 这是 **fail-safe**（不编假 driver），不是漏实现。
      ③ **载体不同**：driver 链的载体是 **`gradlew runClient`**（dev 环境 + DLI + loom 生成物），而老平台没有可用载体 —— `liteloader 1.8.9 / 1.10.2` 与 `modloader 1.2.5 / 1.5.2` 的 `pack.meta.json` 是 `status:"draft"` + `scaffold.mode:"source-only"` + `buildVerified:false`（gaps 逐字写「**无 Gradle 工程形态（MCP + Eclipse），给它造 `gradlew` 属造假**」）；`rift 1.13.2` 是 `mode:"reference"` + `buildVerified:false`（缺插件坐标）；`liteloader 1.12.2` 有真 FG2.3 Gradle 工程但**本平台一个 tier 都没有**；`forge 1.7.10–1.11.2` **没有 scaffold 目录**。
    - **三条候选路线（各有隔离边界）**：
      - **路线 1（推荐作统一兜底）：外置实例 + 只读证据口径**。载体 = 用户自己的老实例（第三方/官方启动器），mod 由该档 scaffold 构建后**由用户装**（或落在授权根内）；「驱动」是**人**，不是 agent。证据**复用现有形状**（`exit-code.txt` / `state.json` / `qa.log` 的 `[QA]` 段 / `<gameDir>/screenshots/`），读取只用**平台无关的只读工具**（`inspect_playtest_evidence` / `inspect_runtime` / `analyze_log` / `crash_analyze`）。**隔离点**：不进 `PLAYTEST_VERIFIED_TIER`、不并入 driver 链、agent 不代装 jar 到未授权目录。**成本最低**（工具面近乎零改动，缺的只是一份「老平台手工证据口径」说明）。
      - **路线 2：老版本桥 mod（per-version）**。复用 `playtest_bridge` 的**协议**（HTTP `127.0.0.1:38081`：`/status`、`/execute`、`query_*`），但桥 mod 本身是**每版本一份工件**（tick 钩子 + 内嵌 HTTP server）。**现成件只到 `forge 1.12.2`**（BlackBoxPro 发布件含它；其源码 `mod/` 只有 1.12.2 / 1.21.1 / 1.21.11，grep `quilt` 0 命中）⇒ 更老的档要**自写 + 自建**。**成本中—高**；**边界**：桥无鉴权 ⇒ 只在本机可信环境短会话；第三方桥件须**宽松许可 + 记账**（AGENTS.md 通道 C）。
      - **路线 3：服务端 RCON / 命令面**。老版本服务端（1.7.10–1.12.2）都有 RCON，可发命令 + 读输出 ⇒ 能验**服务端面**（方块/实体/命令）。**但它给不了客户端面**（截图 / GUI / 渲染 / 实体可见性）⇒ **不能替代游玩测试**，只能当补充。
      - **路线 4（否决）：GameTest** —— 1.14+ 才有框架，老版本没有。
    - **一句话结论**：**「另起一套」应当是与现有 driver/桥链**完全隔离**的一条**只读证据 + 人工驱动**路线（路线 1）**；把老平台塞进现有链在结构上不成立（①②③ 三层都挡）；要提升自动化程度只能在**逐版本**写桥 mod（路线 2），且现成件只到 1.12.2。**本轮不实现**（等用户拍板路线）；实现时**不改 `PLAYTEST_VERIFIED_TIER`**，改动面只落在「证据口径说明 + 只读工具读法」。
    - **顺带澄清一个容易混的点**：`forge 1.12.2`（本轮已进 tier，见坑 63）**不属于**「老平台另起一套」—— 它有可工作的 FG2.3 Gradle 载体与在盘构件，走的是**同一条** driver 链；真正需要「另起」的是 1.7.10–1.11.2 / modloader / liteloader 1.8.9·1.10.2 / rift 1.13.2。
    - **（2026-10-04 追加；同日晚间已按下列判据逐档复核并更正，见该条末尾「复核更正」）按「能做驱动 / 能做桥 / 都不行」逐档分档**（判据 = **做 driver**：① 有没有可用的 **Gradle 载体**（`gradlew runClient`）② 构件今天还拿不拿得到 ③ 有没有现成桥件；**做桥**：① 该档 **tick 钩子有没有出处** ② 能不能编出一个 mod jar ③ 游戏能不能加载 —— **桥不需要 `gradlew runClient`**，所以「能桥」面比按载体分的档更大）：
      - **能做 driver**：`forge 1.12.2–1.19.4`（8 档）、`fabric 1.14.4–1.19.4`（5 档）、`quilt 1.18.2 / 1.19.4`、**`liteloader 1.12.2` = 仅 `hybrid`（liteloader_forge）**。⇒ **liteloader 1.12.2 已实测接入**：`PLAYTEST_PLATFORMS` 加 `liteloader`，`applyLiteLoader1122` 只改 tick 挂接（摘 Forge `ClientTickEvent` 订阅 → 静态转发 `onLiteLoaderTick(Minecraft)`，由工程自己的 LiteMod 实现 `com.mumfrey.liteloader.Tickable` 后转发）；**产物零 `com.mumfrey.*` 依赖** ⇒ 与 forge 1.12.2 共用真构件 classpath **编译验证通过**（两模式），另加**胶水腿**（`LiteMod implements LiteMod, Tickable` 与驱动一起编过，2 类替身只证形状、存在性由 `liteloader/1.12.2/knowledge/common/verified-api.md` 背书）。**纯 litemod（`scaffold/pure`）不在链**：无 Gradle、无 Forge。
      - **能做桥**：`fabric 1.21.1 / 1.21.11`、`neoforge 1.21.1 / 1.21.11`、`forge 1.12.2`（BlackBoxPro 发布件）。**桥件下限此前 = 1.12.2，比它更老的一律没有现成件** —— **该下限已于 2026-10-04 被「自建最小桥」推到 `1.7.10`（见坑位 75）**。
      - **两边都不行（2026-10-04 复核前的旧读数；其中 `forge 1.7.10–1.11.2` 与 `rift 1.13.2` 两条已被推翻，见下条）**：`forge 1.7.10 / 1.8.9 / 1.9.4 / 1.10.2 / 1.11.2`（**无 scaffold 目录**、本机 `forge_gradle` 缓存从 1.13.2 起、且 `forge/1.7.10/knowledge/common/verified-api.md` **只有类名索引、明写「方法签名以 javadoc 页为准，禁止默写」** ⇒ 连 tick 钩子都没有出处）；`modloader 1.6.4 / 1.2.5 / 1.5.2`（**无 Gradle 工程形态**，MCP + Eclipse）；`liteloader 1.8.9 / 1.10.2`（`mode:"source-only"` + `buildVerified:false`）；`rift 1.13.2`（`mode:"reference"`，缺插件坐标）。
      - **（2026-10-04 追加）逐档「还能做吗」复核更正**：① **`forge 1.7.10–1.11.2` 的 tick 钩子出处本轮已补齐**（六张 `forge/<ver>/knowledge/common/verified-api.md`；且桥**不需要** Gradle）⇒ **可做**，只差构件做编译验证；② **`rift 1.13.2` 的 tick 钩子与插件坐标本仓早就有**（`listeners.md` 的 `ClientTickable#clientTick()`），**不是「缺坐标」** ⇒ 卡点是依赖源（原 maven `dimdev.org` 已 DNS 失效、JitPack 替代源待核）；③ `liteloader 1.8.9 / 1.10.2` 的 tick 出处**取证受阻**（上游 GitLab 项目 404 + 无 GitHub 镜像 + 本仓无 jar；档内禁抄 1.12.2），**替代设计**是已核的 `HUDRenderListener` 渲染回调当泵（同线程，原理可行、未实测）；④ `modloader 1.6.4` 的 tick 钩子**有**出处（`setInGameHook`），但桥另需的 5 项接口在该档**全无出处** ⇒ **不是「只差构建路径」**；⑤ `modloader 1.2.5/1.5.2` 与 `forge ≤1.6.4` **仍无出处**（前者空表且禁抄 1.6.4；ModLoader 自 1.6.2 停更；后者本仓树底就是 1.7.10）。逐条证据见坑位 75 末尾那批读数与各档表格尾部。
    - **（2026-10-04 追加）「两边都不行」怎么办 —— 头脑风暴（5 条路线，按推荐度排；路线 1 已于同日晚间实现，见坑位 75；其余 4 条仍未实现）**：
      1. **【推荐】【✅ 已实现，见坑位 75】自建「最小桥 mod」复用现有协议**：写一个 ~200 行的 per-version mod（**tick 钩子 + 内嵌 `com.sun.net.httpserver`**，JDK 8 自带），协议与 `playtest_bridge` 完全一致（`/status`、`/execute`；`127.0.0.1:38081`）⇒ **工具面与证据形状零改动**，比 BlackBoxPro 更轻。**取证前置**：该档的 tick 钩子名字必须有出处 —— `modloader` 有（**`ModLoader.setInGameHook(BaseMod, boolean, boolean)` + `ModLoader.setInGUIHook(...)`**，见 `modloader/1.6.4/knowledge/common/safe-api.md`），**1.7.10–1.11.2 本轮已补**（六档 `forge/<ver>/knowledge/common/verified-api.md` 的 tick 事件 / 总线分叉 / 截图 / 读方块等实页出处已在盘）。**边界**：每版本一份工件、手工装、只在本机可信环境短会话（桥无鉴权）。
      2. **【零 mod 依赖】OS 级输入注入 + 只读证据**：用 Windows `SendInput`/`keybd_event`（PowerShell + user32，或 AutoHotkey 一类）对真实客户端发按键/鼠标，证据读 `<gameDir>/logs/latest.log` + `screenshots/`。**任何版本都能用**，不需要该档任何 API 出处。**代价**：无法做**方块/实体状态断言**（只能截图 + 日志判读），受窗口焦点/分辨率影响 ⇒ **冒烟级，非确定性**，且要与用户确认「允许操作真实窗口」。
      3. **【服务端面】老版本服务端 + RCON**：1.7.10+ 服务端都有 RCON（`/setblock`、`/fill`、`/summon` + 回执文本可机读）⇒ **服务端断言**可自动化。**给不了客户端面**（截图/GUI/渲染）⇒ 只能作为 1/2 的补充，不能单独当游玩测试。
      4. **【离线断言】直接读存档 region/NBT**：一轮跑完（人工或 1/3 造场景）后，**离线解析 `.mca`/NBT** 校验「某坐标是不是 oak_log」⇒ 机读断言、零 mod、零注入。**代价**：是**证据**不是**驱动**；要写一个 region 解析小工具（1.7–1.12 的 region 格式一致，比 1.13+ 更简单）。
      5. **【否决】老版本 GameTest / 数据包**：GameTest 是 1.14+ 的框架；数据包（`data/`）是 1.13+ 的形态 ⇒ 老版本都没有，别绕。
      - **推荐组合**：**路线 1 作主力**（有出处就自建最小桥 mod，复用现有工具面），**路线 2 + 4 作兜底**（无出处档先跑冒烟级 + 世界文件断言），路线 3 补服务端面。**任何一条都不得改写 `PLAYTEST_VERIFIED_TIER`、不得并入 driver 链**（用户明确要求「与现在的隔离」）。

75. **老平台「最小桥 mod」模板已落地（2026-10-04；`forge 1.7.10–1.12.2` 六档）—— 脑子里的「路线 1」现在是真代码**：
    - **产出**：`generate_playtest_driver driverMode=external_bridge` 在 `platform=forge` ∧ `version ∈ {1.7.10,1.8.9,1.9.4,1.10.2,1.11.2,1.12.2}` 时**附赠** `playtest/bridge/{BridgeMod.java, mcmod.info, README.bridge.md}`（生成器 = `mcp-server/src/generators/playtest-bridge-mod.ts`，导出 `BRIDGE_MOD_VERSIONS` 与 `generateBridgeMod(version, modId)`）。**不进 `PLAYTEST_VERIFIED_TIER`、`temporary_client_tick_driver` 时不附赠** ⇒ 与 driver 链隔离（已断言）。
    - **线协议必须逐键对齐，不是「差不多」**（对齐错了，「工具面零改动」就是假话）：`GET /status` → `{status,version,platform,httpPort,actions,ready}`；`POST /execute` body `{id,action,params,delay}` → `{id,status:"success"|"failure",message,data}`，**HTTP 恒 200**（工具侧 `responseOf` 只读这四个键，`ok = status === "success"`）；超时串**逐字** `Timeout after 10000ms`（工具按 `/^Timeout after \d+ms$/` 映射 `PLAYTEST_TIMEOUT`）。**踩过的坑**：第一版写的是 `{ok:true,data:...}` + 4xx/504 —— 工具会把错误体 `responseOf` 读成一个 `{status:undefined}` 的**空结果**，看起来像"没失败"。
    - **线程纪律**：HTTP 线程只入队，一切 MC 调用在客户端 tick 线程；`ready` 由 tick 线程每 tick 刷成 `volatile`，HTTP 线程只读（HTTP 线程碰 `Minecraft` 会崩）。
    - **逐版本差异全有出处**（`data/forge_javadoc/<ver>/raw/**` 实页）：① 包名 1.8 换代（`cpw.mods.fml.*` ↔ `net.minecraftforge.fml.*`）；② **注册总线分叉** —— `1.7.10` 用 `FMLCommonHandler.instance().bus()`（该档 javadoc **未** `@Deprecated`），`1.8.9+` 该法已 `@Deprecated` 且 `MinecraftForge.EVENT_BUS` 的 javadoc 逐字写 “all events for Forge will be fired on these” ⇒ **写错总线 = 永不 tick**；③ `World.getBlock(int,int,int)`（1.7.10，**该档没有 `BlockPos`**）↔ `getBlockState(BlockPos)`（1.8.9+）；④ `Block#isAir` 在 1.9.4 **多一个参数**；⑤ 截图**忽略返回值**以规避 1.7.10/1.8.9（`IChatComponent`）↔ 1.9.4+（`ITextComponent`）的改名；⑥ `Minecraft` 的 player/world/dataDir 三个字段名**按版本后替换**。
    - **`TickEvent.Phase` / `Type` 的枚举常量名本仓不背书**：六档语料里那两页**只列 `valueOf`/`values`，不列 `END`/`START`/`CLIENT`** ⇒ 模板**刻意不读 phase**（桥是请求驱动：HTTP 入队 → tick 出队，不需要）。
    - **`1.12.2` 的「构件 vs javadoc」差异只有一项（**初稿写错过，已更正**）**：六档 javadoc 实页里**游戏目录字段都写 `mcDataDir`**，而真构件 `forgeBin-1.12.2-14.23.5.2847.jar`（`stable_39`）是 `gameDir` ⇒ **以构件为准**。**玩家/世界字段不在此列**：改名边界在 **`1.10.2 → 1.11.2`** —— `thePlayer`/`theWorld` 只出现在 `1.7.10 / 1.8.9 / 1.9.4 / 1.10.2` 四档 javadoc；`1.11.2`/`1.12.2` 的 javadoc **就是** `player`/`world`，与构件一致。**教训**：初稿把 1.12.2 的 javadoc 记成 `thePlayer`/`theWorld`（凭印象的「老档都叫 the*」），逐页重测 `data/forge_javadoc/<ver>/raw/net/minecraft/client/Minecraft.md` 才发现——**「老版本字段名」也要逐页读，别按代推**。六档差异已逐字落进 `forge/<ver>/knowledge/common/verified-api.md`。
    - **验证强度**：`1.12.2` = **JDK 8 `javac` 对真构件 COMPILE_OK**（另核线协议 9 键 / `sendResponseHeaders(200, b.length)` / 无残留 `{ok:…}` / `ready` 在 tick 线程 / 六档替换正确）；`1.7.10–1.11.2` = **只有 javadoc 出处、未编译验证**（本机无该档构件）。**真机未跑**（人在环：装 jar / 跑 Gradle 由用户确认后执行）。
    - **动作集 = 4 个**（`query_player_state`（含 `health` ⇒ `await health_below/above` 可用）/ `chat_command` / `screenshot` / `block_at`）；其余 `await` 条件（`inventory_contains` / `entity_nearby` / `chat_message_matches`）**fail-closed 成 `PLAYTEST_TIMEOUT`**（不是假绿）；README.bridge.md 的「扩展点」表列出各档 `Item.itemRegistry` ↔ `Item.REGISTRY`、`ItemStack.isEmpty()` 的分叉（**标注未编译验证**）。`block_at` 在 `1.7.10` 只回方块类简单名（该档取名方法无出处），不填假值。
    - **⚠️ 桥路线的能力天花板 = 「命令级」（2026-10-04 补充写明；生成物 `README.bridge.md` 顶部同款。**本条只描述桥路线** —— driver 路线（`temporary_client_tick_driver` / `in_jvm_player_agent`，限 `PLAYTEST_VERIFIED_TIER` 内的档）是**玩家级**：真按键原语 `forward` / `back` / `left` / `right` / `jump` / `sneak` / `sprint` / `attack` / `use`（`playtest-driver.ts` 的 `press()`）+ 步骤 `move` / `goto` / `break` / `gui` / `look` / `scan` / `shot` / `assert` ⇒ **走位 / 跳跃 / 挖掘 / GUI 交互都做得到**）**：桥发的是**聊天包**、**不是键位输入** ⇒
      ① **能做**：读数（位置/朝向/落地/血量）、某坐标方块、截图；`chat_command` 带来的**命令级操控**（`/tp` `/give` `/setblock` `/fill` `/summon` `/time` …）——**位置、世界、物品都能改**，玩家可见结果的验收做得到。
      ② **做不到**：**玩家物理路径**（走位 / 跳跃 / 挖掘耗时 / 碰撞 / 摔落——只有真按键才走得到）；GUI 交互；背包 / 实体列表 / 聊天历史（模板未实现）。
      ③ **权限相关**：没 op / 没开作弊时 `chat_command` 基本只能读 ⇒ **能不能改世界取决于实例权限，不取决于桥**。
      ④ ⇒ **「命令级操控 + 观察」通了，「玩家级操控」没通**；要做玩家物理级验证只能去 `PLAYTEST_VERIFIED_TIER` 里有 driver 的档（老平台没有 driver，载体不允许）。**这是桥路线的结构性上限，不是本模板的缺项。**
    - **（2026-10-04 第二批复核）老平台逐档「还能做吗」的取证读数（含一处对我自己上一轮判定的更正）**：
      - **判据先厘清**：**桥不需要 `gradlew runClient`**（那是 driver 的要求）——桥只要 ① 该档 **tick 钩子有出处** ② 能编出一个 mod jar（自己的老工具链也行）③ 游戏能加载它。⇒ 「能桥」面比按 Gradle 分的档**大**。
      - **`rift 1.13.2`【更正：我上一轮说它「卡在缺插件坐标」，错了】**：本仓**早有** tick 钩子出处 —— `rift/1.13.2/knowledge/common/listeners.md` 记着 `org.dimdev.rift.listener.client.ClientTickable#clientTick()`（源码打开，2026-08-15），插件坐标也记着（`net.minecraftforge.gradle.tweaker-client`；依赖 `org.dimdev:rift:1.0.3-45:dev`）。真正卡点是**依赖源**：`www.dimdev.org` / `dimdev.org` 2026-10-04 实测 **DNS ENOTFOUND**（域名没了，不是 404）；**JitPack 有该仓**（`com.github.DimensionalDevelopment:Rift`，release `1.0.4-106`，versions 含 `v1.0.4-52/87/106`、`1.0.4-87/106`）但**有没有 `dev` classifier 未核**（JitPack 不提供目录列表：`/Rift/1.0.4-106/` → 404；构建 API 请求超时），且 wiki 记的是 `1.0.3-45`、JitPack 只有 `1.0.4-*` ⇒ **不许当等价替换**。其余桥前置（客户端单例/玩家对象/发聊天/截图/读方块）**在该档也未取证**。
      - **`liteloader 1.8.9 / 1.10.2`【tick 取证受阻，如实记档】**：三条独立证据 —— ① 上游 **GitLab 项目已 404**（`api/v4/projects/mumfrey%2Fliteloader` → 404；`/-/tree/1.8.9` → 403）；② **无 GitHub 镜像**（`api.github.com/repos/Mumfrey/LiteLoader` → 404；`q=liteloader` 搜索前 20 全是 QQNT 项目）；③ **本仓无 jar / 无 .java 源**。⇒ **不得新增 tick 名字**，且档内既有禁令（禁抄 1.12.2 整表）**不变**。**替代设计**：本档已核的 `HUDRenderListener.onPreRenderHUD(int,int)` 是**渲染回调**，而这些版本客户端 tick 与渲染**同主线程** ⇒ 拿它当泵原理可行，**但未实测**（频率=帧率非 20Hz；最小窗口/暂停行为未核）⇒ 想走这条路必须先实测。
      - **`modloader 1.6.4`【更正粒度：不是「只差构建路径」】**：tick 钩子**有**出处（`ModLoader.setInGameHook(BaseMod, boolean, boolean)`，`safe-api.md:29`），但桥还需要**客户端单例 / 玩家对象与位置字段 / 发聊天 / 截图 / 读方块签名** —— **这 5 项在本档一项都没有**（该表只列 `ItemStack` `Block` `Item` `World` `World.setBlock` `World.getBlockId`），且 `block_at` 那一项在 ModLoader 时代**没有注册表名**（`Block` 无 `getRegistryName`）⇒ 只能回数字 id 或类名。加上无 Gradle（手工 `javac` + 打 jar + 人工装）⇒ **成本 ≈ 从一个新平台零开始建**。
      - **`modloader 1.2.5 / 1.5.2` 与 `forge ≤1.6.4`【仍不行】**：前者档内是**空表**且明令「**禁止用 1.6.4 表顶上**」，而 ModLoader 自 **MC 1.6.2（2013）停更**（该原话记在 1.6.4 表的历史背景里）⇒ 官方出处无稳定落点；后者本仓 forge 树底就是 `1.7.10`，**该区段零出处**（且 1.6.4 时代的 tick 挂接写法与 1.7.10 那一套不是同一种 —— **但本句到此为止，不替它猜名字**）。
      - **推荐顺序**：① `forge 1.12.2` 真机跑通（把整条桥路线从「理论」变「事实」，有现成构件）→ ② `forge 1.7.10–1.11.2` 补构件做**编译验证** → ③ `rift 1.13.2` 核 `dev` jar 来源（tick 与坐标都已就位，可能是第二容易的）→ ④ `modloader 1.6.4` 补 5 项出处 + 写手工构建说明 → ⑤ `liteloader 1.8.9/1.10.2` 先实测渲染回调当泵 → ⑥ 其余走替代路线（离线解析存档 + 人工驱动）。

76. **【已修 2026-10-04，第六十七批】`generate_playtest_driver` 的 zod 输入枚举漏了 `liteloader`**（下方为**修复前**的原始记录，留档）：生成器本体**支持**——`PLAYTEST_PLATFORMS = ["forge","neoforge","fabric","quilt","liteloader"]`（`mcp-server/src/generators/playtest-driver.ts:26`）、`applyLiteLoader1122` 也在、1.12.2 档还带专门 warning；但输入 schema 写在 **`mcp-server/src/wave/register.ts:173`** 的 `platform: z.enum(["forge","neoforge","fabric","quilt"])` ⇒ CLI 与 MCP 两头一律 `errorKind:"validation"` + `INVALID_ENUM_VALUE`（消息只列四个值），**该档从工具面根本叫不出来**。**绕过办法（不改仓库）**：`import` `mcp-server/dist/generators/playtest-driver.js` 直接调 `generatePlaytestDriver({platform:"liteloader", version:"1.12.2", …})`。**返回值形状要先摸清**，别按别处猜：外层 `{code, files, warnings, experimental}` —— **`code` 是空串**（不是错误）、**`files` 是「按相对路径为键的对象」而不是数组**（`playtest/PlaytestQaDriver.java` / `plan.json` / `actions.json` / `README.playtest.md` / `REVERT.md`）。

77. **【已修 2026-10-05】`liteloader/1.12.2/scaffold/hybrid/build.gradle` 按原样编不过，而且它不是 hybrid 配方**（下方症状与配方为**修复前**的原始记录；现已按「可用配方」重写 `scaffold/hybrid/build.gradle`，并更正 `liteloader/1.12.2/HYBRID.md` 那条被证伪的「唯一 Gradle 入口」结论）：
    - **症状 1**：`apply plugin: 'net.minecraftforge.gradle.liteloader'` + `minecraft { version = '1.12.2-14.23.5.2847' }` → `InvalidUserDataException: No ForgeGradle-compatible LiteLoader version found for Minecraft1.12.2-14.23.5.2847`。**根因（javap 核过）**：`LiteloaderExtension.setVersion` → `checkVersion` → `LiteloaderPlugin.getVersion(v)` → `json.versions.get(v)`，**版本串必须逐字是 `versions.json`（`http://dl.liteloader.com/versions/versions.json`，2026-10-04 实测 http/https 都 200）里 1.12.2 档的键 = `"1.12.2"`**；该 JSON 的 `dev` 块还写明 `fgVersion=2.3`、`mappings=snapshot_20170919`（=`stable_39`）。
    - **症状 2（更本质）**：改成 `version='1.12.2'` 后能过配置，但 `compileJava` 报 `找不到符号: 程序包 net.minecraftforge.fml.common 不存在` 等 8 处。**根因（javap 核过）**：`LiteloaderPlugin extends UserVanillaBasePlugin` ⇒ **这个插件给的是 vanilla + LiteLoader，不带 Forge**（它只把 `forgeGradleResolvedDeobfCompile` 挂在 `liteloaderResolvedDeobfCompile` 上，没有任何 Forge 依赖）。而 playtest 驱动**必须**用 Forge API（`MinecraftForge.EVENT_BUS` / `ClientChatReceivedEvent` / `ForgeRegistries`）⇒ **该插件天生装不下这个驱动**。`HYBRID.md` 写的「唯一 Gradle 入口 = `net.minecraftforge.gradle.liteloader`」在这条链上不成立。
    - **可用配方（2026-10-04 实测建出 `E:\MC_GAME\liteloader-1.12.2` 并跑绿）**：`apply plugin: 'net.minecraftforge.gradle.forge'`（FG2.3，`version='1.12.2-14.23.5.2847'`、`mappings='stable_39'`）+ `deobfCompile 'com.mumfrey:liteloader:1.12.2-SNAPSHOT'`（**发布件是 SRG 名**，必须过 FG 的 deobf 管线，否则 dev 环境 `NoSuchMethodError`）+ `afterEvaluate { tasks.runClient { args '--tweakClass','com.mumfrey.liteloader.launch.LiteLoaderTweaker' } }`。日志实测三个 tweak class 全部加载：`FMLTweaker` → `LiteLoaderTweaker` → `CoremodTweaker` ⇒ 真 hybrid 客户端。`LiteMod` 侧照本仓 README 写（`implements LiteMod, Tickable`，`init(File)` 里 `register()`、`onTick(Minecraft,float,boolean,boolean)` 里转发 `onLiteLoaderTick(mc)`）。

78. **给老 FG 补 LiteLoader 的两个库：要手工补，而且必须 `transitive = false`（2026-10-04 实测；第一步的症状会把人引到错误根因）**：
    - **缺 `org.spongepowered:mixin` 时**，LiteLoader `LiteLoaderTweaker.onPreInit` 抛 `NoClassDefFoundError: org/spongepowered/asm/launch/MixinBootstrap`，**紧接着** `injectUpstreamTransformers` 注册 `CrashReportTransformer` 时抛 **`ClassCircularityError: com/mumfrey/liteloader/core/runtime/Obf`**。⚠️ **`ClassCircularityError` 是下游症状不是根因**（PREINIT 挂了 ⇒ LiteLoader 自己的类加载器排除项没装上 ⇒ 它去 transform 自己的 `Obf`）；照「循环加载」方向排查会跑偏。该 loader 的 `versions.json` 里声明了 `net.minecraft:launchwrapper:1.12` + `org.ow2.asm:asm-all:5.2`，`liteloader` 条目另带 `org.spongepowered:mixin:0.7.4-SNAPSHOT`（env 的 `url` = `https://repo.spongepowered.org/maven/`）—— **FG 的 `deobfCompile` 不会把这些传递依赖带进运行 classpath**。
    - **补的时候必须关传递依赖**：`compile 'org.spongepowered:mixin:0.7.4-SNAPSHOT'` 会把 **gson 升到 2.8.x**，而 Forge 1.12.2 的 `ModList` 用 `GsonBuilder.setLenient()`（2.8 起已删）⇒ `FMLLaunchHandler.setupHome` 阶段 `NoSuchMethodError: com.google.gson.GsonBuilder.setLenient()`。最终形态：`compile('org.spongepowered:mixin:0.7.4-SNAPSHOT') { transitive = false }` + `compile('org.ow2.asm:asm-all:5.2') { transitive = false }`，并显式加 `maven { url = 'https://repo.spongepowered.org/maven/' }`（`maven.minecraftforge.net` / `libraries.minecraft.net` / `repo.maven.apache.org` 均无 `0.7.4-SNAPSHOT`，Gradle 会报「Could not find」并列出这些仓）。

79. **【已定案 + 已修 2026-10-05】"LiteLoader 1.12.2 hybrid 的世界渲染绕视轴旋转 180°" 的真因 = 该实例 `options.txt` 的 `fov` 键单位写错 —— 不是渲染缺陷、与 LiteLoader 无关**（下面 2026-10-04 的"撤回 / 恢复 / 成因未定论"来回整段保留作方法论留档，结论以本段为准）：
    - **真因与修法**：`run/options.txt` 里写着 `fov:70.0`。**MC 1.7–1.12 的 `fov` 键存的是归一化滑块值**（默认 `0.0`，映射 `fovSetting = 70 + v×40`），写 `70.0` ⇒ **`fovSetting = 2870`**；`EntityRenderer.setupCameraTransform` 把它当**角度**丢给 `Project.gluPerspective` ⇒ `f = 1/tan(2870×1.1/2)`，而 `3157/2 = 1578.5 ≡ 138.5° (mod 180)` ⇒ **tan 为负 ⇒ f 为负 ⇒ 投影矩阵 m00 与 m11 同时为负 ⇒ 整幅世界图像绕视轴转 180°**。HUD 走 `setupOverlayRendering()` 的自有正交投影 ⇒ 不受影响（"世界翻、HUD 正"）。**修法 = 改回 `fov:0.0`**（不需要动加载器 / 驱动 / 构建）。
    - **实测证据（同实例、同探针，改前/改后各一轮）**：仪器 = 订阅 `EntityViewRenderEvent.CameraSetup` + `RenderWorldLastEvent` + `TickEvent.ClientTickEvent`，**只读** `glGetFloat` 取模型视/投影矩阵 + 反射读私有门控字段。**改前**：`pj = -0.6353, …, -1.1303, …`、`fovSetting=2870.0`；**改后**：`pj = 0.7066, …, 1.2572, …`、`fovSetting=70.0` —— `1/tan(70×1.1/2) = 1.2572` 与实测**逐位吻合**。模型视矩阵两轮都正常（对角 `-1,+1,-1` = 纯 yaw 180°；MC 相机固有 `yaw+180`；`roll=0`、`cameraYaw=0`、`timeInPortal=0`、`debugView=false`、`cameraZoom=1.0`）⇒ **相机侧干净、病在投影**。改后四色方块截图恢复正常排布，村庄整轮复跑 `exit-code=0` + 16/16 步 + `scan blocks hits=760` + `assert PASS`。
    - **为什么一直误判成 hybrid 专属**：`forge-1.12.2` 与 `liteloader-1.12.2-pure` 两个实例的 `options.txt` **都没有 `fov` 行**（走默认 70°）⇒ 它们正常。**差异来自 options.txt，不来自加载器。**
    - **两条通用判据（这条坑最该带走的东西）**：① **别手写 `options.txt` 的数值键** —— `fov` / `mouseSensitivity` / `gamma` / `chatOpacity` 等都是**归一化值**，写错单位不报错、只静默给出一个荒谬的有效值（本例 2870°）。要改就进游戏用滑块改，或照抄游戏自己写出来的行。② **判"渲染有没有被翻转"别做像素统计，直接读投影矩阵**：`GL_PROJECTION_MATRIX` 的 **m00 与 m11 同号为正常、同为负 = 180° 旋转**（本例 `-0.6353 / -1.1303` → 修复后 `0.7066 / 1.2572`）—— 一次采样、无阈值、无歧义。这也顺带解释了本条第 4 格那个"石台探针"为何不可靠：像素统计要设阈值、要对光照与参照物，每个环节都可错。
    - **仪器口径**：`CamProbe` **只读不改**（`glGetFloat` + 反射 `getDeclaredField`，不写任何游戏状态），输出追加 `run/qacam.log`；**撤除 = 删该类 + 删工程 `LiteModExample.init` 里的 `CamProbe.install()` 行并重新构建**（已执行；证据只留授权根）。

    <details><summary>2026-10-04 的来回（留档）</summary>

79原. **LiteLoader 1.12.2 hybrid 的**世界渲染整体绕视轴旋转 180°**（GUI/HUD 正常）—— 这条 2026-10-04 当天被我错误撤回，当晚用颜色编码参照物恢复；**撤回与恢复两个方向都留档**：
    - **判据（一次就能区分四态：正常 / 上下翻 / 左右镜 / 180° 滚转）**：站到纯天空高空（`cmd tp @s 0 200 0`），在正前方 z=8 用 `cmd setblock` 放四块**世界坐标已知**的方块 —— `diamond`(y=202，上面那块) / `redstone`(y=201，下面那块) 量上下；`emerald`(x=+5，面朝 +Z 时玩家**左**侧) / `gold`(x=−5，玩家**右**侧) 量左右。**像素定位实测**（2560×1494 原生帧）：**diamond y=57% / redstone y=49%**（上面那块反而在下面 ⇒ 上下反）、**gold x=29% / emerald x=70%**（玩家右侧跑到画面左侧 ⇒ 左右反）⇒ **两轴同时反 = 绕视轴 180°**。而快捷栏 / 聊天 / 准星 / 第一人称手**全部正常** ⇒ 只有**世界 pass** 被转（GUI 与 pass 2 的手不受影响）。
    - **两条独立通道同结论才落笔**：**引擎自己的 PNG**（`glReadPixels` 取帧缓冲，不经窗口）**与**真实窗口抓屏**（`CopyFromScreen`）都翻 ⇒ 翻转在**渲染出的帧缓冲里**，不是窗口合成、也不是显示缩放（本机 150%：2560×1600 物理 / 1707×1067 逻辑）的伪影。⚠️ `PrintWindow` 对 OpenGL 窗口**不可信**（实测返回的画面连快捷栏都没有、准星落在右下象限中心 —— 那是它自己裁的），抓真实窗口要用 `CopyFromScreen`。
    - **已排除**：① **相机朝向** —— 驱动 `look` 不传参数时是"读回并原样写回再打日志"，实测 `yaw=-630.90（≡89.1°）/ pitch=35.85`，都在合法范围；② **截图路径** —— 窗口与 PNG 同时翻；③ **视点摆动** —— ⚠️ **这条排除当时是错的**："改 `bobView:false` 重启后依旧翻"所依据的 `screen_boboff.png` 是 `PrintWindow` 抓的窗口图（无 HUD、满屏单一泥土贴面），**判别力为零**；真正的排除是**算术**：`EntityPlayer.onLivingUpdate` 里 `cameraYaw` 的目标值 `sqrt(motionX²+motionZ²)` **被硬钳到 0.1** ⇒ 滚转上限 `0.1×3.0 = 0.3°`；④ **驱动写的状态** —— 驱动只写 `capabilities.isFlying` 与冲刺键（只影响 FOV），不可能产生 180° 滚转。
    - **成因未定论（2026-10-04 深夜复审；→ 2026-10-05 已定案，见本条开头，本段留档）**：
      - **① 已排除 LiteLoader 的变换层（结论仍成立，比法已修）**：`-Dmixin.debug.export=true` 导出被变换的类，与 vanilla（`.gradle/caches/minecraft/.../forgeBin-1.12.2-14.23.5.2847.jar`）做 `javap -p -c` 比对。⚠️ **当时按"行数相同"比是无效比法** —— `javap -c` 打印的 `invokevirtual #18` 常量池索引会因新增方法整体位移，导致几乎每个方法都"行数相同、内容不同"。**改用剥掉字节码偏移与常量池索引后的语义 token 比对**（`D:\mc-skill-temp\low\cmpy.js`）：`EntityRenderer` 98 个共有方法**语义全同**，仅 8 个不同 = 恰好是 mixin 注入点所在方法（`updateCameraAndRender`/`renderWorld`/`renderWorldPass`/`renderCloudsCheck`/`renderHand`/ctor/`static{}`）+ `setupCameraTransform` 一处 `invokevirtual→invokespecial` 编码差异（无行为影响）；**`orientCamera`/`applyBobbing`/`hurtCameraEffect` 语义完全一致**；`Minecraft` 220 个共有方法仅 8 个不同（同为注入点），`Framebuffer` 25 个仅 2 个。LiteLoader 自身源码亦零 `rotate|scale|flip`。⇒ **翻转不是这几个类的变换造成的**。另两条同批否掉的：`debugView`/`debugViewDirection`/`cameraZoom` 在 `EntityRenderer` 里**从未被赋值**（死代码）；portal/nausea 的 `rotate(…,0,1,1)` 需 `timeInPortal>0`（实测 `0.0`）；Forge `CameraSetup.roll` 无任何订阅者。⚠️ 顺带记一条**作废读数**：`run/.mixin.out/audit/mixin_implementation_report.txt` 是**空的**，但它写在 `19:28:39`（PREINIT 阶段、任何 mixin 应用之前）⇒ **空报告不等于"mixin 没应用"**，别拿它当判据。
      - **② "纯 Forge 正常"不足以定因果**：那张对照图是**不同姿态、不同时间**拍的、靠肉眼读的，**不是同探针 A/B**。本轮补同工程去 LiteLoader 的对照时**两处被卡住**：世界确实加载成功（日志 `Player93 logged in at (0.5, 200.0, …)`，正站在标记块位置），但随后 `Saving and pausing game...` ⇒ **世界被暂停，按 tick 推进的剧本不再前进**（注入 ESC 也未恢复）；且那条路上 hybrid 驱动**故意摘掉了 Forge tick**（只走 `LiteMod.onTick`）⇒ 必须临时补一个 Forge tick 转发才动起来（hybrid 里两者同挂会让驱动 tick 两遍，所以正式形态不能这么写）。纯 Forge 1.12.2 实例的驱动则卡在 `open world requested` 之后不推进（同症状）。⇒ **同探针对照未取得，成因未定。**
      - **③ 一条值得单独查的独立坑**：即使 `run/options.txt` 写了 **`pauseOnLostFocus:false`**，"进世界后被暂停"仍会发生（`Saving and pausing game...`）⇒ 暂停源不只是失焦（更可能是某个会暂停的界面留在栈上）。**它对任何按 tick 推进的驱动都是致命的**，比渲染翻转更该先修。取证配方：进世界后抓窗口 —— **暂停中的世界仍在渲染**，可以拿它当"冻结帧"读画面（但暂停瞬间的帧可能整片花）。
    - **"第二处偏差"其实是同一病根（2026-10-05 更正）**：1 格方块成像比 `fov:70` 预期**小约 1.5 倍**（≈96–116 px vs ≈163 px）当时被记成"驱动飞掠把 FOV 改大"，真因同样是 `fovSetting=2870` 让透视矩阵本身崩了。**保留的正确部分**：生成物 `goto` 的"飞掠"（`KeyBinding.setKeyBindState(keyBindSprint, true)`）确实会同时打开 `isFlying`（×1.1）与**冲刺**（×1.15）—— **判图前先知道 FOV 被谁改过**。
    - **我当天为什么撤回了（这一半同样值钱）**：我用"石台探针 + 按行统计天空色占比 + 连拍 8 张"得出了"没有翻转"。该读数与本次实测冲突，而它的判别力依赖两个**未经复核的前提**（石台确实在相机正下方、天空色阈值在该光照下成立），且旧截图已被后续轮次覆盖、**事后无法复核 ⇒ 那次读数不作反证**。教训：**别靠"蓝"判天空、更别用肉眼读暗光近景**（1.12.2 天空 `(131,172,255)` / 水 `(86,107,244)` 很容易混），朝向一律用**颜色编码 + 世界坐标已知**的参照物。
    - **同域另一个真坑（与翻转无关，照留）**：相机被塞进地形/树冠 ⇒ 整屏一种方块贴面或全黑，**看起来也像"朝向不对"**（实测 `pitch=0` 那张是 **100% 树叶**）。复现 = `land` 落地后再 `tp @s ~ ~+N ~` 抬高、或落点本来就贴着山坡；抬到空中立刻截图还可能拍到**未重建区块（全黑）**（高负载机上 `wait 320` ≈ 6 秒，不够）。**取证配方**：别额外 `tp`、用 `land` 的落点 + 显式 `look yaw`，或先造已知干净的高台；**然后放颜色编码参照物**。
    - **影响面**：机器可判证据（`scan hits` / 坐标 / `exit-code`）自始不受影响；**只有截图需要脑内旋转 180°**，视觉类证据建议改用纯 Forge 实例。

    </details>

80. **撤除驱动时「只注释 `register()` 一行」是不够的：驱动照样跑，只是聊天回包全丢（2026-10-04 实测，差点误判成 `goto` 坏了）**：
    - **现象**：把 `LiteMod.init(File)` 里的 `PlaytestQaDriver.register();` 注释掉、重新编译后启动，驱动**仍然**打 `[QA] ROUND 1 START` 并按剧本执行 —— 因为 liteloader 档的 tick 入口是 `LiteMod implements Tickable` 的 `onTick(...)` → `PlaytestQaDriver.onLiteLoaderTick(mc)`，这条路**不经过 `register()`**（`register()` 只负责把实例挂到 `MinecraftForge.EVENT_BUS`）。
    - **真正的后果**：`register()` 挂了 `@SubscribeEvent onChat(ClientChatReceivedEvent)`，那才是 `lastGameMessage` 的唯一来源 ⇒ 注释掉之后 `/locate` 的回复驱动**收不到**，`goto parsed` 白等 2000 tick 后判红 `goto_parse_failed`。**只看这个症状会以为是坐标解析坏了**（而解析本身没问题）。
    - **正确撤除**（与本仓 `REVERT.md` 一致）：**删驱动文件**（或至少同时摘掉 `onTick` 转发那一行），只注释 `init` 里的注册行属于假撤除。**判据**：撤除后重新构建并起一次，日志里应**零** `PlaytestQaDriver` 命中；若仍有 `[QA] ROUND … START`，说明 tick 转发路径还在。

81. **`rift 1.13.2` 的桥能「逐名有出处」，靠的是 MCP 快照同源；但有两处必须如实披露（2026-10-04 取证；**披露① 已于 2026-10-06 对真构件证出关闭，见坑 87**）**：
    - **能背书的前提**：`rift/1.13.2/scaffold/build.gradle` 钉 `mappings = 'snapshot_20180921'`，而本仓 `data/forge_1.13.2/mappings/mcp_snapshot-20180921-1.13.zip` **就是同一个快照**（内含 `fields.csv`/`methods.csv`/`params.csv`）。MCP 是**同一 MC 版本共用的一套可读名、与加载器无关** ⇒ 可以用 forge 1.13.2 的映射数据给 rift 的 MC 侧调用背书，逐名在 `joined.tsrg`/CSV/`constructors.txt` 里都有行（`Minecraft.getInstance()`=`func_71410_x`、`.player`=`field_71439_g`、`.world`=`field_71441_e`、`.gameDir`=`field_71412_D`、`sendChatMessage`=`func_71165_d`、`new BlockPos(int,int,int)`=`constructors.txt:46030` …）。
    - **披露①（已关闭 2026-10-06：对 `forgeBin-1.13.2-25.0.223_mapped` javap = `public static Minecraft getInstance()`，见坑 87）：`Minecraft.getInstance()` 的 `static` 性当时证不出**。1.13.2 的 extracted 数据**不含修饰符**；`extracted/config/static_methods.txt` 看着像静态表、实测是**部分提示表** —— 它覆盖 **844** 类、含 **15** 个 Minecraft 方法（如 `func_193985_a`），却**漏掉确定静态的 `func_71410_x`**（同表里 `func_148260_a` saveScreenshot / `func_150891_b` getIdFromItem 都在）⇒ **缺项不能当反证**，只能拿它当**正面**信号用（例如「`saveScreenshot` 是静态」就是它正面证出来的）。
    - **披露②：`block_at` 拿不到注册名**。1.13.2 的方块注册表字段 `Block.REGISTRY`（SRG `field_149771_c`）在 `fields.csv` **有行**、但在 `joined.tsrg` 里**没有对应成员行** ⇒ 本仓五出处；`RegistryNamespaced#getKey(Object)→ResourceLocation` 有，但**取注册表实例的访问式未证** ⇒ 桥只回 `Block.getTranslationKey()`（`tile.stone` 形）并带 `"idKind":"translationKey"`。**断言时别把 `tile.stone` 当 `minecraft:stone` 用。**
    - **同名不同快照的坑**：本仓 1.13.2 的 **forge-docs 语料**写的是 `Minecraft.getMinecraft()`（`forge-docs/1.13.2/processed/models_color.md:20,22`、`models_advanced_extended-blockstates.md:73`）—— 同一 SRG 的**旧快照名**，且是 class 限定调用。⇒ **照着文档抄进新快照工程会编译不过**；两份语料的名字不得混用。
    - **依赖源**：Rift 原 maven `https://www.dimdev.org/maven/`（含去 www）实测 **DNS `ENOTFOUND`**（不是 404）；JitPack `com.github.DimensionalDevelopment:Rift` 有 `1.0.4-106` 等；「有没有 `dev` classifier」已于 2026-10-05 由坑 86 取到答案（**确有**，但 dev 件缺 refmap ⇒ scaffold 用非 dev），与 wiki 记的 `1.0.3-45` **不等价**。另 Rift 的 MultiMC 组件 JSON 写 `requires:{equals:"1.13"}` ⇒「Rift 官方支不支持 1.13.2（vs 仅 1.13）」**已于 2026-10-06 结案：原生线只到 1.13，1.13.1/1.13.2 = Chocohead 社区分支 `newerer`/`newerest`（见坑 87）**。

82. **`modloader 1.6.4` 的桥只能出「骨架」——本仓对该档只有 tick 钩子一处出处，宁出骨架也不猜（2026-10-04）**：
    - **盘点**：桥需 6 项。该档 **tick ✅**（`ModLoader.setInGameHook(BaseMod,boolean,boolean)`，`modloader/1.6.4/knowledge/common/safe-api.md:29`）；**客户端单例 / 玩家与位置字段 / 发聊天 / 截图 / 读方块签名 5 项全无来源**。该档**无 mappings**（`data/modloader_1.6.4/` 只有 house 自撰的 `safe-api.md`）、**无上游文档**（Risugami 自 MC 1.6.2（2013）停更）、**工具链不覆盖**（`get_minecraft_source` 只到 1.14+；`convert_mapping` 不含 1.6.4）。连**回调方法名**（ModLoader 反射调哪个方法）都没出处。
    - **做法**：生成物 `extends BaseMod`（`package net.minecraft.src`），**HTTP 半边 + `setInGameHook` 注册是真的、`/status` 通**；MC 半边全部收进内部类 `Mc` **逐条 `throw new UnsupportedOperationException("TODO(未核实)：…")`**，`/execute` **一律 fail-closed**（返回带 `TODO(未核实)` 的 failure，**不是假绿**）。回调名 `onTick()` 与两个 `boolean` 语义都标「占位/未核实」。
    - **为什么这样比不给更好**：`/status` 能证明桥进程活着；把「缺哪 7 项」钉成可执行的清单（生成物 `README.bridge.md` + 本档 `safe-api.md`），拿到 MCP 1.6.4 工作区的人**只改 `Mc` 内部类与 `onTick()` 签名**即可，HTTP 半边一行不用动。
    - **构建**：该档**无 Gradle 工程形态**（MCP + Eclipse）⇒ 手工 `javac` + 打 jar（含 `mcmod.info`/`mod_*.class`）；`com.sun.net.httpserver` 是 JDK 自带。**`-encoding UTF-8` 必须有**（见坑 83）。

83. **三个平台的桥模板都含中文注释 ⇒ 不加 `-encoding UTF-8` 必红（2026-10-04 实测踩到）**：Windows 上 `javac` 默认 **GBK**，直接编生成物会刷一屏 `unmappable character for encoding GBK`（**不是代码错**）。Gradle 工程要有 `tasks.withType(JavaCompile) { options.encoding = 'UTF-8' }`，命令行要 `javac -encoding UTF-8`。本仓复验命令即 `javac -J-Duser.language=en -J-Duser.country=US -encoding UTF-8 -source 8 -target 8 …`。

84. **`generate_playtest_driver` 的 platform 枚举曾只有 4 个值（`forge/neoforge/fabric/quilt`），与生成器本体不同集 ⇒ 已在坑 76 之后补齐（2026-10-04）**：`register.ts` 的 zod enum 现与 `PLAYTEST_PLATFORMS` 同集（`+ liteloader / rift / modloader`），且两处硬编码的平台清单文案改成**从常量现算**（不再手写，防再次漂移）。实测 `--platform=liteloader --version=1.12.2` 由 `INVALID_ENUM_VALUE` 变 `success:true`。**教训**：同一张名单写在两处（生成器常量 + 输入 schema）就一定会漂 —— 修法是让文案与校验都指向常量，而不是各写一份。

85. **自建桥的动作集要从「工具的 `await` 契约」反推，不是凑够就行；而 MC 侧的类名/方法名**必须**用真构件核，别信 javadoc 版本串（2026-10-04 两处实测）**：
    - **动作集（4 → 10）**：`playtest_bridge await` 只有 5 个 condition，每个都落到一个**具体的 `query_*` 动作**（`inventory_contains`→`query_inventory_slot`、`health_below/above`→`query_player_state`、`entity_nearby`→`query_nearby_entities`、`chat_message_matches`→`query_chat_history`、`ready`→`/status`）。原桥只有 4 个动作 ⇒ **`await` 的一半条件（背包/实体/聊天）根本没法成立**（静默等超时）。补动作的正确姿势是**照工具源码 `src/playtest-bridge/index.ts` 的 `probe()` 逐条件反推**它读 `data` 里哪个键（`itemId` / `health` / `entities[].type|entityId|id` / `messages[].plain`），再让桥按这些键产出；**动作名与 `params` 键名（如 `itemId` 不是 `match`）以工具面为准**，桥侧不能自创。
    - **一处真缺陷（只有真构件编译能揪出）**：生成的 forge `1.12.2` 桥对 `Item` 调了 `getUnlocalizedName()`，**对真 `forgeBin-1.12.2-14.23.5.2847.jar` 的 `javac` 直接报 `cannot find symbol`** —— 真 jar 里该方法叫 `getTranslationKey()`（1.12.2 stable_39 已改名）。**本仓的 javadoc 索引让 `getUnlocalizedName` 看着像对的**（`1.7.10–1.11.2` 档确实是这个名字）⇒ **javadoc 版本串不能当构件形态的证明**。修法：按版本分叉（`1.12.2` → `getTranslationKey`，更早 → `getUnlocalizedName`）。**这正是「替身编译只证签名形状、不证类存在」的反面** —— 替身里两个名字都能过，只有真 jar 会红。
    - **fail-closed 该留就留**：出处缺一个名字就整条动作 `throw UnsupportedOperationException("…无出处")`，别猜 —— `1.7.10` 的聊天事件无 javadoc 页、`1.9.4–1.12.2` 的 `use_item` 差 `EnumHand` 常量名、rift 无聊天 listener 且右键入口方法面未逐项核（**2026-10-06 更正**：旧陈述「`PlayerController` 不在 tsrg」的名字与前提均被真构件证伪 —— 该快照层实名是 `PlayerControllerMP`、类在 jar 与 tsrg 都在；fail-closed 结论不变）⇒ 这四类一律留 TODO/fail-closed。**点名原因**写在 throw 串里，便于日后补出处时直接搜到。

86. **失效 maven 的替代源要先确认「构建状态 API」再判死（2026-10-05 实测：Rift 从「找不到」变成「可用」）**：rift 1.13.2 的官方源 `https://www.dimdev.org/maven/` 是 **DNS `ENOTFOUND`**（域名都没了，不是 404）。先前记的「JitPack 有该仓但 `dev` classifier **未核**、构建 API **超时未取到**」，这次全部取到：
    - **`-dev` classifier 确有**：`https://jitpack.io/com/github/DimensionalDevelopment/Rift/1.0.4-106/` 下 `.pom` / `.jar` / **`-dev.jar`** / `-sources.jar` **四个件全 HTTP 200**。⚠️ **JitPack 不提供目录列表（`…/1.0.4-106/` 直接访问 = 404）**，所以"目录 404" **不能**当"没有构件"的证据 —— 要按**具体构件名**逐个 HEAD/GET。
    - **构建 API 要单独打**：`https://jitpack.io/api/builds/com/github/DimensionalDevelopment/Rift` 返回逐版本状态（ok = `1.0.4-52`/`1.0.4-87`/`1.0.4-106`；Error = `1.0.2-33`/`1.0.4-66`/`master-dfc75ff725-1`）。**超时 ≠ 不存在**，重取一次常常就有了。
    - **对真构件 javap 才算「API 兼容」**：下 `Rift-1.0.4-106-dev.jar`（135 503 B / 155 entries，sha256 `5B5E333D…D5463`，**MIT**，上游仓已 archived / 最后提交 2019-01-01）后 `javap` 实证 `ClientTickable` = **`public abstract void clientTick()`（无参）**、`ServerTickable#serverTick(MinecraftServer)`、`RiftLoaderClientTweaker` 在包内 ⇒ 与本仓 wiki 记的 listener 表**逐字相符**。本仓桥随即**对这只真 jar 编译通过**（`RIFT_REALJAR_EXIT=0`）。
    - **jar 自带的 `riftmod.json` / `profile.json` 是免费的对照物**：前者 schema `{id,name,authors[],listeners[]}` 与本仓桥模板产物同形；后者写 **`inheritsFrom: "1.13"`** + `arguments.game = ["--tweakClass","org.dimdev.riftloader.launch.RiftLoaderClientTweaker"]` ⇒ **官方标称 MC 1.13**（指**原生线**）。1.13.2 真机已答（2026-10-05）：客户端能起、21 个 hook mixin target not found ⇒ listener 不派发；社区支持分支见坑 87（2026-10-06 结案）。
    - **一条假名字的教训**：本档曾流传 `InstanceOfServerTickable`，**该 jar 里根本没有这个类**（全 jar 扫名 0 命中），正确的是 `ServerTickable`。⇒ 从 jar 反查类名时，**以 jar 为准，不要以转述为准**。
    - **替代源是否"许可允许"要单独查**（本例 **MIT** ⇒ 可取可用）；别默认"能下就等于能再分发"。本仓做法 = **jar 不入仓**，只记坐标 + sha256 + 一行 curl（`rift/1.13.2/scaffold/libs/README.md`），避免树内二进制漂移。

87. **rift 1.13.2 的三条「证不出/没有」全部被真构件或上游分支核翻（2026-10-06，用户裁定 + GitHub API + 真构件 javap 三腿）** —— 坑 81/85/86 的存量更正批，逐条：
    - **`Minecraft.getInstance()` 的 static 性已证出**：base-mod 编译 campaign 遗留的 `forgeBin-1.13.2-25.0.223_mapped_snapshot_20180921-1.13.jar`（MCP 层与 rift scaffold 所钉同快照）`javap -p` = `public static net.minecraft.client.Minecraft getInstance();`。旧「本仓证不出」作废；坑 86 的「部分提示表不能当反证」教训仍成立（真构件是**正面**证据源）。
    - **右键入口实名是 `PlayerControllerMP`，不是 `PlayerController`**：真构件类在、44 成员，`joined.tsrg` 块亦在 ⇒ 旧「`PlayerController` 不在本仓 tsrg ⇒ 无出处」的名字与前提双错（`PlayerController` 是 mojmap 时代改名，`snapshot_20180921` 层没有）。`use_item` 仍不生成（方法面未逐项核）⇒ **fail-closed 结论可以比错误理由活得久，但理由必须改对**，否则后人按错名去找类会再踩一遍。
    - **「EntityType 在 tsrg 里 m/f 皆 0」是假的**：该块实有 122 成员行（103 field + 19 func），构件有 `public static ResourceLocation getId(EntityType<?>)` ⇒ 实体注册名**可取**；桥模板的 `type=getSimpleName()` 是保守行为、不是能力上限。升级要改生成物重编译复跑，本轮只更正陈述。
    - **「不存在支持 1.13.2 的 Rift 版本」判早了（用户裁定 2026-10-06 + GitHub API 同日核）**：只查了原生线（DimensionalDevelopment，archived；tag `v1.0.4-86/87/105/106` 同指 master `dfc75ff725`、`build.gradle` 自标 `1.13`；最终原生版 `1.0.4-105`）。**1.13.1/1.13.2 = Chocohead 仓库社区分支** `newerer`（自标 `1.13.1`）/ `newerest`（自标 `1.13.2`）支持（用户口语「newer/newest」，实分支名双 r —— **写文档要用实测分支名**）。常引用的 `1.0.4-77`（tag `e5636ddfdb`，在 JitPack `com.github.Chocohead:Rift` 线，该线另有 `-65/66/72/74`）自标仍 `1.13`、落后 `newerest` 47 提交 ⇒ 不是成品；`newerest` 的 JitPack SNAPSHOT 件 2026-10-06 实测 Building/超时、未取到成品。⇒ **社区支持 ≠ 现成构件**：给用户开这条路时要同时说清"还得自编译 + 真机复跑"。
    - **流程教训**：这三条从 2026-10-04 起在 6 处文档里互相背书（树内两处、README 一处、社区短文三处），全靠"tsrg 没这行 / extracted 没修饰符"的**单侧缺证**下否定结论；真构件到手后一次 javap 全翻。⇒ 否定式陈述（「没有 / 不存在 / 证不出」）天然脆弱，**每当新增一个可核构件，存量否定式陈述要重扫一遍**（本轮用固定词表扫 rift 树 13 处命中、逐条处置）。

88. **`waitfor` = 「等条件，不等时间」（2026-10-14 加）** —— 老剧本里"用 `wait <ticks>` 当同步"是假红的主要来源（并发写盘卡死 / CI 排队 / 老 JVM 慢启动 ⇒ 固定等待要么不够、要么白等）。新增 verb `waitfor <kind> <opts…> max=<ticks>`：与 `assert` **共用同一个求值器** `condEval`（kind 全集相同：`scan_entities` / `scan_blocks` / `moved` / `inv` / `inv_nonempty` / `pos`，唯一真源），条件成立即 `next()`；**超时判红**（`waitfor_timeout`，不静默、不塌成通过），默认 `max=600`。**实现纪律**：`condEval` 只搬既有原语的**字面量表达式**（`player.getX()` / `player.getInventory().getStack(` / `Registries.ITEM.getId(` / `client.world.getEntities()` …）⇒ 各档改写表条款一字未改即自动覆盖（实测 `fabric 1.14.4` → `.x` / `inventory.getInvStack` / `Paths.get`；`forge 1.12.2` → `loadedEntityList` / `posX` / `gameDir`）。**未知 kind 一律判红**（`未知 waitfor 类型`），不做"没判到就算过"。
89. **观测面扩两件：`nearby` + `logTail`（2026-10-14）** —— `state.json` 增 `nearby`（**追踪范围 ≈48 格内**最多 8 个实体：id / 距离 / 坐标；**0 条 ≠ 世界上没有该实体**，精确判据仍走 `scan entities`）与 `logTail`（`<runDir>/logs/latest.log` 尾部 40 行；读法沿用 `readLastChatLine` 的容错纪律 —— 按字节读 + 宽松解码，避免混合编码抛 `MalformedInputException`；只解码尾部 192 KB 控体积）。两者都取静态 `mc` 而**不是**形参 —— `finish()` 根本没有 client/player 形参，走 `mc` 才能让**失败路径**也带上这两件（`failIntent` / `finish` 本来就都会刷新 `state.json`）。
90. **多客户端会合：`touch` / `waitfile`（2026-10-14）** —— 单客户端 driver 做不了「两方交互」（交易/权限对比/多人同步）。新增一对**纯文件**动词当会合原语：`touch <路径>` 写 marker、`waitfile <路径> max=<ticks>` 等 marker 出现（超时判红 `waitfile_timeout`，不静默）。两个**路径解析规则**：绝对路径（`X:\` / 前导 `/` / UNC）原样用，否则落到 `EVIDENCE_DIR` 下 —— 所以**多开客户端时要会合，就必须在剧本里写同一个共享目录的绝对路径**（各端 `EVIDENCE_DIR` 天然不同；驱动不猜、不做跨机同步，跨机自己挂共享盘）。两者都进了 `worldIndependent` 白名单（进世界前也能跑，纯文件步骤不依赖玩家/世界）。
91. **多客户端判绿是「联合」的，不是各判各的（2026-10-14）** —— 新增工具 `inspect_playtest_multi`（与单客户端的 `inspect_playtest_evidence` 分工：后者每目录各自三态）。三条判据**全要满足**才绿：① 客户端数 ≥1（不给 = 没测）；② 每个客户端 `exit-code.txt=0` ∧ `state.json`/`.log` 都 present ∧ `rounds.jsonl` 末轮 `ok≠false`；③ 给了 `expectMarkers` 时每个 marker 都在 `<evidenceRoot>/sync/` 下 present。另出**锚点表**（每客户端 `state.json` 的 `at` / `plan.txt` mtime / 末轮号）—— 跨轮引用证据必须带锚点，带不出按未验证处理。三条易踩的坑：**自动发现时 `sync/` 必须排除**（它是 marker 的家，不是客户端；排除要写进 `autoSkipped` 留痕，不许静默丢）、**id 必须唯一**（它是锚点表的键，重复直接判红 `DUPLICATE_CLIENT_ID`）、**任一目录 realpath 越出授权根 ⇒ 整体拒**（不逐客户端放行 —— 否则「一半在根内」会静默变成"部分可信"）。




### 让客户端「自己动一下」：三个坑（编号 81–83，2026-10-16 · neoforge 26.3 真机实测）

**场景**：无桥 driver 要在客户端里完成一次**真实右键放置**（服务端必须收到 `BlockPlaceEvent`）。三次失败、逐层定位：

- **81 · `setDown` 驱动不了「动作键」**（javap 字节码）
  `KeyMapping.setDown(boolean)` 的字节码**只有** `putfield isDown` —— **不推 `clickCount`**；而 `Minecraft.handleKeybinds()` 对 `keyUse` / `keyAttack` / `keyPickItem` 用的是 `while (options.keyX.consumeClick())` ⇒ **只 setDown 永远不会触发**物品使用 / 攻击。
  ⚠ 陷阱在于：**移动键是好的**（`LocalPlayer` 直接读 `isDown()`）⇒ **只测「能不能走路」会误判整条输入链可用**。
  **处方**：动作键走真入口 `KeyMapping.click(client.options.keyX.getKey())`（`getKey()` = 当前绑定键，尊重玩家改键）。
- **82 · 补了真入口仍不触发 ⇒ 别急着归因窗口焦点**
  我怀疑「`handleKeybinds` 没跑（后台窗口）」—— **被我自己加的诊断推翻**：`client.isWindowActive() = true`。
  **处方**：动作改走**更下层**的交互 API：`MultiPlayerGameMode.useItemOn(LocalPlayer, InteractionHand, BlockHitResult)` / `useItem(Player, InteractionHand)`（`Minecraft.gameMode` / `hitResult` 是 **public 字段**；`Minecraft.startUseItem()` 是 **private**，调不到）。
- **83 · 客户端预测会「静默否决」⇒ 判据必须落在客户端**
  `useItemOn` 返回 `Fail`（`InteractionResult$Fail` 是**空 record**，无原因字段）⇒ **不发包**、**服务端零痕迹**（无事件、无日志）。
  ① 先排除 `useItemOn` 的**唯一早期 Fail**（世界边界 `isWithinBounds`）：诊断打出 `inBorder = true`（`6e7@0,0`）⇒ 不成立；
  ② 真因是 **26.x 的客户端预测**（`startPrediction` → `performUseItemOn`）：**放置位与玩家碰撞箱重叠**即判 Fail；
  ③ **「转视角再交互」不可靠** —— 实测 20 条诊断的命中 `loc` **一字不差** ⇒ `client.hitResult` 在该运行时**是冻住的**，而刷新它的 `Minecraft.pick(float)` 是 **private**。
  **处方**：**自算射线** `player.pick(4.5, 1.0f, false)`（`Entity.pick(double,float,boolean)` 是 **public**，`LocalPlayer` 继承）⇒ 拿新鲜 `BlockHitResult` 交给 `useItemOn`，并回填 `client.hitResult`。**这不是造包** —— 用的就是游戏内部那套射线投射。
  **结果**：20 条诊断里 **13 条** `Success[swingSource=PREDICTED, … heldItemTransformedTo=1 minecraft:chest]` ⇒ 服务端 `BlockPlaceEvent` ⇒ 官方 `api__pdc.md:226/:228` 那条「放成方块不自动复制 PDC」的**原形态验成**。
- **84 · 同族（未做，处方同款）**：`attack` / `break` 也读 `consumeClick()` ⇒ 同一坑。修法：创造模式用 `gameMode.destroyBlock(BlockPos)`（即时破坏、无状态机）；生存用 `startDestroyBlock` + 每 tick `continueDestroyBlock` + `stopDestroyBlock`。

- **85 · 改完探针后「件必须自证」，否则你在测空气**（2026-10-17 · 我在这上面绕了四次）
  三条硬核验，缺一条都会得到**假结论**：
  1. **`jar tf` 必须同时出现三样**：**插件主类**（如 `com/example/paperqa/PaperQaServer.class`）+ **`plugin.yml`** + **探针 class**。缺主类 ⇒ `InvalidPluginException: Cannot find main class …`；缺 `plugin.yml` ⇒ `does not contain a paper-plugin.yml or plugin.yml`。两者都表现为**插件不加载**，而探针不加载 ⇒ 所有 marker **一个都不会更新**（你会对着**旧文件**下结论）。
  2. **classpath 必须含这两件**（都容易漏）：**`net.md-5:bungeecord-chat`**（缺 ⇒ `找不到 BaseComponent`）与 **`adventure-text-minimessage`**（缺 ⇒ `找不到 MiniMessage`）。**按 glob 自动找件时别用 `^paper-api|^adventure-api` 这种窄正则**——`adventure` 前缀有多个件。
  3. **重建前先确认没有服务端占着那个 jar**：否则 `jar cf` **静默不生效**（文件时间戳都不变），你以为更新了、其实服务端加载的还是旧的。
  ⚠ **装配产物要"合并"而不是"重编"**：主类源码可能在 `plugin-src/src/main/java/**`（生成器产出），而探针在 `probe/**`；只编一侧就会丢掉另一侧。稳妥做法 = **编探针到临时目录 → 与已有的 `classes/` 合并 + 拷 `plugin.yml` → 打包 → `jar tf` 自证**。

- **86 · 判读只认"新鲜文件"**（同一轮 · 假结论的另一个来源）
  服务端日志/marker 会被**上一次跑**的残留污染：`phase2-server.log` 里最新行还是 1 小时前的、`*.FAIL` 还是上一轮写的。⇒ **每次判读先 `Get-Item` 看时间戳**（或用带时间戳的唯一文件名），否则会把旧记录当成本轮结论。我这一轮因此**误判了两次**（报出"实体没落盘"、"插件没加载"）。

- **87 · 「区块里的实体」必须用 `Chunk#getEntities()`，`World#getEntities()` 会给假否定**（2026-10-17）
  同一时刻、同一进程的实测：
  ```
  [PROBE] entity diag: chunk=-4,3 chunkEntities=34 allWorldsEntities=0
                              ↑ Chunk#getEntities()      ↑ World#getEntities()
  ```
  ⇒ **无玩家的服务端上 `World#getEntities()` 返回 0**。我拿它当判据，连续几轮把"已落盘"读成"没保存"。
  **同项还踩出两条必要条件**：① `spawnEntity` **前**必须 `world.getChunkAt(x>>4, z>>4)` 加载区块（否则实体被丢进未加载区块并**静默丢弃**，返回值仍是非 null）；② 跨重启载体用 **`ARMOR_STAND`**（僵尸白天自燃、掉落物 despawn）。
  **存档位置别找错**：26.x 是 `world/dimensions/<ns>/<dim>/{region,entities,data}`，不是老的 `world/entities/`。

- **88 · 往容器里塞物品必须写「活库存」，`getState()` 是快照**（2026-10-17）
  ```java
  // ❌ 快照：改的是内存副本，不落 TileEntity ⇒ 重启后那格是空的（诊断原文：方块=CHEST 物品=null）
  ((Container) block.getState()).getInventory().setItem(0, it); block.getState().update(true, false);
  // ✅ 活库存（javap 实证：Block#getState(boolean) 与 Chest#getBlockInventory() 都存在）
  BlockState live = block.getState(false);
  if (live instanceof Chest) ((Chest) live).getBlockInventory().setItem(0, it);
  ```
  **这一条与 87 是同一类错的两种形态**：把「快照/代办对象」当「活的」用 —— 87 是 `World#getEntities()`（只覆盖已加载），88 是快照库存（不回写）。
  ⇒ 到此 **PDC 的五类 holder 跨重启全部验成**：`World` · `Chunk` · `TileState` · `Entity`（`Chunk#getEntities()` + ARMOR_STAND + spawn 前加载区块）· `ItemStack`（经箱子**活库存**）。

- **89 · 有两份 `plan.txt`；旧剧本里的 `stop` 让**每次起服都自杀**（2026-10-17）
  **现象**：组合跑时服务端**就绪约 15 秒后自己停服** ⇒ 客户端 `Connection refused`（netty 栈）⇒ 外部脚本只表现为"客户端日志冻住、等不到裁决"。
  **服务端日志逐字**（判据就这两行）：
  ```
  [QA] DONE stop
  [QA] 收工即停服（plan 的 stop 步骤）：20 tick 后 Bukkit.shutdown()
  ```
  **根因**：插件里是**两份**东西 —— 探针 + **服务端 driver**；后者**每次起服**都读 `<证据目录>/plan.txt` 并照它跑，而那份是上一轮两阶段留下的旧剧本，**末步 `stop`**。
  **处方**：复跑前**重写/清掉**那份 `plan.txt`；组合跑时服务端剧本**不要写 `stop`**（只 `mark` + `wait ticks=N`），停服交给外部收尾。
  ⚠ **别搞混两份剧本**：服务端 driver 读 `<证据目录>/plan.txt`，客户端 driver 读 `--evidenceDir` 下自己的 `plan.txt`（本项目 `run/qa/plan.txt`）——改错一份等于没改。

- **90 · 想在客户端里"点聊天里的可点击文本"：三件事，两件已解决（2026-10-17 实测）**
  1. **移"内部鼠标"不会抢用户的 OS 光标**（这是最要紧的安全结论，javap 取证）：
     `MouseHandler` 的 `xpos/ypos` 是**私有字段**，公开入口 `onMove(long win, double x, double y, double dx, double dy)` 的字节码**只有 `putfield`**，**整个类里没有任何 `glfwSetCursorPos` / `glfwSetInputMode` / `GLFW_CURSOR` 调用** ⇒ OS 光标不动。
     而且因为我们是**直接调用** `onMove`（不等真实鼠标事件），**客户端不需要有焦点**，可以后台跑。
     **写法**：`onMove` 收的是**原始坐标**，而 UI 命中的是**缩放后坐标** ⇒ `raw = guiScaled * Window#getGuiScale()`；
     `dx/dy` 传 **0**（否则 `accumulatedDX/DY` 会在关屏后把视角带飞）。每个候选点都要**先移再点**（同一个 tick 内）。
  2. **`ChatScreen` 的消息命中读的是真实鼠标位置，不是合成事件坐标**：合成事件点**底部输入框**（`y = height-8`）能命中 **5 次**（widget 用事件坐标），点**消息区** **0 次**；先移内部鼠标后消息区才出现命中（**7 次**）。
  3. **已试尽，结论：`ChatScreen.mouseClicked` 到不了"消息命中"那条路径**（2026-10-17 收尾）。
     决定性读数：命中的 **7 次全在同一个 y**（`h-12`，x 从 8 到 200 **整行**）；而消息带（`h-21 / -30 / -39`）**一次都不中**
     ⇒ 那一行是**输入框（EditBox）带**，不是消息。把可点击消息**补发为最底行**也无效。
     已排除的做法：合成事件坐标直接点（0 命中）· 先 `onMove` 移内部鼠标（消息带仍 0）· 换网格带（只多命中输入框）· 补发为最底行。
     **最后一试也无效**：补 `screen.mouseMoved(x, y)`（Screen 自己缓存的坐标）后，命中**仍是那 7 个 `y=228`**，消息带 0。
     **最终判定**：26.x 的**消息点击在渲染期的 `ActiveTextCollector` 里完成**，`mouseClicked` 到不了；
     而 `ChatComponent` **实例不可达**（javap：`Gui` 只有 `openChatScreen/openChatAndAddText`、`Minecraft` 只有 `ChatListener`，
     **没有 `getChat()`**）⇒ **收集器路线也断**。
     ⇒ **无 mixin 的外部 tick driver 验不了 `ClickEvent` 的点击行为**；要验必须 mixin/ASM 注入 `ChatScreen#render`
     （或注入 `getStyleAt`/`handleComponentClicked`）。**到此为止，别再花循环试坐标。**

**三条可迁移的通用规矩**：

1. **判据要放在链路的接收端** —— 发控制台 ⇒ 服务端日志；发真人玩家 ⇒ **客户端日志**；客户端动作 ⇒ **客户端返回值**（放服务端只能证明「发出去了」）。
2. **「工具报的没有」先怀疑调用姿势** —— `setDown` 看着像「按下去了」，其实什么都没推。
3. **让程序打印关键判据** —— 我这轮两次推断（窗口焦点、世界边界）都是**被自己加的诊断行推翻**的；**别靠猜**。

## 真机台账（自根 `README.md` 并入 · 逐字归档；2026-10-08 首并，2026-10-11 二次清理）

> **为什么在本文**：根 `README.md` 原先自带一份「后半 loop 真机矩阵」+ 40 条「已核实边界」，与本文的坑位清单是**同一本账的两份副本**（本文 L236 那条「详细口径单源」即自我声明）。2026-10-08 把副本并入此处并去重：逐格读数、取证过程、历史来回全在这一节，README 留一行一判据的紧凑矩阵与判据契约（T0–T4）。
> **2026-10-11 二次清理**：README 两语余下的**紧凑矩阵 + 判据八条**（含英文镜像）也并入本节 **T5**（逐字），根 README 两语只留指针块 —— 依据同上（`WRITING-FOR-AGENTS.md` §6「面上只留指针」）。
> **下面各块是从 `README.md` / `README.en.md` 逐字搬来的原文**（未转写、未压缩），所以坑号对不上的地方以本节的字面为准；引用前仍按各条自带的 as-of 重跑。
> 读数口径：单元格 = 该 combo 村庄测试**真机**结果，证据在授权根 `E:\MC_GAME\instances\<tag>\evidence{,-bridge}/`。逐条坑位见上文「计划层与运行环境的新坑」与下文各坑。

### T0 · 被改写掉的标题行与指针行（逐字留档）

并入时 README 侧的标题与单源指针行按新形状改写（加 as-of、加 §真机台账 指路），原文逐字存这里：

```text
### 后半 loop 真机矩阵（村庄测试：`newworld` 造世界 → `locate` 定位 → 飞抵 → `land` 落地 → 扫描 → 断言 → 截图；as-of 2026-10-04，读数由各实例 `evidence/` 直读）
[[详细口径单源：`community_knowledge/authored/ingame-playtest-automation.md`（桥契约、坑位清单、意图空间定稿）]]
```

### T1 · 原矩阵（17 个数据行，逐字保留；as-of 2026-10-04）

<!-- 源：并入前的根 README.md 第 158–178 行（行号是 2026-10-08 改写前的坐标，现已漂移；改写前的整份文件备份在 temp/backup-ledger-20261008/README.md）。现行判据 2026-10-11 起并入本节 T5（README 两语只留指针块）。 -->
> 单元格 = 该 combo 的村庄测试**真机**结果：✅ = 整轮通过（`exit-code=0`；证据在授权根 `E:\MC_GAME\instances\<tag>\evidence{,-bridge}/`）；❌ = 未通过（原因随行注明）；⏳ = 修复/重跑中；⚠️ = 该档或实例未建；`—` = 该档没有对应路线的可用件（**不是失败**）。

| 平台 | 版本 | 无桥 driver（村庄整轮） | 有桥 BlackBoxPro |
| --- | --- | --- | --- |
| Fabric | 1.20.1 / 1.20.4 / 1.21.1 / 1.21.3 / 1.21.4 / 1.21.8 / 1.21.11 | ✅ 各整轮（`exit-code=0` + 村庄 `blocks hits` + 截图；1.21.4 / 1.21.11 经 retry 轮） | **1.21.1 ✅ + 1.21.11 ✅ 各整轮**（纯桥路线：`locate` → `tp` → `land` → 自适应列探针定地面层 → 方块网格；1.21.1 证据 `oak_log`+`dirt_path`+`farmland`+`beetroots`+4×`cobblestone`；1.21.11 证据 `oak_planks`+`cobblestone_stairs`+`mossy_cobblestone`+`white_terracotta`+`dirt_path`，`groundY=97`，`await` `matched:true`）；其余 —（未装桥件） |
| Fabric | 1.21.10 | ✅ 整轮（第 1 轮 17/17，`blocks hits=2125`，`nearest=oak_log@-1281,68,-1522` / `first=cobblestone@-1344,64,-1491`；此前的“坠虚空”靠 `forceload` + 长等待计划解掉） | — |
| Fabric | 26.1 / 26.1.1 / 26.1.2 / 26.2 / 26.3 | ✅ **五档各整轮通过（2026-10-03）**：统一走**无桥进程内 driver**（26.1+ 已进 `PLAYTEST_VERIFIED_TIER`），剧本 19 步「**`newworld name=qa_<tag>` 造世界** → `gamemode creative` → `/locate` → 飞抵 → `forceload` → `land` → `scan` → `assert scan_blocks` → 截图」**四档第 1 轮即绿**（`exit-code=0`）。逐档读数：`26.1` → `land y=62`、`entities hits=6`（`nearest=villager@1955.48,51.00,-1269.32 d=14.75`）、`blocks hits=1574`（`nearest=dirt_path@1969,61,-1264`）；`26.1.1` → `land y=85.50`、`entities hits=5`、`blocks hits=1970`（`nearest=oak_log@-207,82,-176`）；`26.2` → `land y=77`、`entities hits=5`、`blocks hits=2151`（`first=dirt_path@289,82,58`）；`26.3` → `land y=63`、`entities hits=10`（`nearest=villager@-255.94,62.94,-252.24 d=4.30`）、`blocks hits=1939`（`first=oak_planks@-320,62,-246`）。**`26.1.2`**（本档最早跑通、经多轮热载迭代的那条）—— 证据目录 `rounds.jsonl` 共 8 轮（`ok` 序列 `false×5, true, false, true`），**最后一轮绿** = 22 步变体：「冒烟移动 → `/locate` → `forceload` → 飞抵 → `land` → `scan` → 断言 → 截图」，`land y=90.00`、`blocks hits=27`（`nearest=oak_planks@-347,83,561`，`first=-411,69,533=oak_planks`）、`[QA] DONE :: PLAN 全部 22 步完成`；同实例另用 `newworld` 建出 `qa_newworld`（12 个 region 文件 + `level.dat`，`saves` 由 `{playtest_demo}` 变 `{playtest_demo, qa_newworld}`）⇒ `newworld` 造世界面首证（**注：该代码路径在 2026-10-03 被查出「注入失效」，现已修复，此读数按「待复跑确认」对待** —— 见下方边界条「`newworld` 注入曾整段失效」）。证据 `E:\MC_GAME\instances\fabric-26.x\evidence\`（各含游戏内截图）。**前置三项**：工程带 fabric-api（26.1.x 线用 `0.155.3+26.1.2`，26.2 用 `0.161.0+26.2`，26.3 用 `0.161.0+26.3`；`implementation` 不是 `modImplementation`）、`run/options.txt` 的 `onboardAccessibility:false`、`pauseOnLostFocus:false` | —（无 26.x 桥件：BlackBoxPro 只覆盖 1.12.2 / 1.21.1 / 1.21.11） |
| Fabric | **1.14.4 / 1.16.5 / 1.17.1 / 1.18.2 / 1.19.4** | ✅ **五档真机整轮全绿（2026-10-04，各 `exit-code=0` + 15/15 + `qa.log`/`rounds.jsonl` + 游戏内截图）**——`blocks hits` 逐档：`1.14.4`=`farmland` 672 ｜ `1.16.5`=`oak_log` 872 ｜ `1.17.1`=`dirt_path` 1501 ｜ `1.18.2`=`cobblestone` 2390 ｜ `1.19.4`=`oak_planks` 2067（`nearest@47,79,739 d=0.79`）。**跑通前置**：前三档 loom 无 DLI ⇒ 官方 `gradlew runClient`；后两档自建启动器 ⇒ **必须** `gradlew configureLaunch` 生成 `launch.cfg`（否则 DLI pass-through ⇒ 生产模式 ⇒ 无 `PackageAccessFixer` ⇒ Bootstrap `IllegalAccessError`，见社区短文坑 64）＋ `extractNatives`/natives 检查（坑 65）；实例侧另修依赖钉子两处（1.17.1 `fabric-api`→`fabric`、1.14.4 删 `java`+`fabricloader>=0.10.5`，坑 67）。**编译验证口径（保留）**：`1.14.4` / `1.16.5` = **JDK 8 `javac` 对真 named jar + 真 yarn-remapped Fabric API 模块 jar ⇒ COMPILE_OK**；`1.17.1` / `1.18.2` = JDK 17 `javac --release 16/17` 对真 named jar + FAPI 替身（2 类）⇒ COMPILE_OK；`1.19.4` = 与 1.20.1 同表（`rewriteForFabric1201`）。**本族两条共同点**：① 无 `IntegratedServerLoader`（进世界走 `MinecraftClient.startIntegratedServer`）、无 `sendChatCommand`（走 `ClientPlayerEntity.sendChatMessage`）、注册表是旧包 `util.registry.Registry`；② **无客户端消息事件**（`fabric-message-api-v1` 这几档都没有）⇒ `goto parsed` 只走 `<runDir>/logs/latest.log` 的 `[CHAT]` 行兜底、**解析不到 fail-closed 判红**；`newworld` 在该族全部 fail-closed。**`1.14.4` 另有 9 条**（截图混淆名 `method_1659` / `window` 字段 / `Entity.x/y/z·onGround` 公开字段 + `BlockPos` 仍 `getX()` / `inventory` 公开字段 + `getInvStack` / 三参 `startIntegratedServer` / 静态 `KeyBinding.setKeyPressed` / 无 `toShortString` / 运行期 Java 8） | —（无 1.14.4–1.19.4 桥件） |
| Quilt | 1.20.1 / 1.20.4 / 1.21.1 / 1.21.3 / 1.21.4 / 1.21.8 / 1.21.10 / 1.21.11 | ✅ 各整轮（1.21.3 / 1.21.4 / 1.21.8 经 retry 轮；1.21.4 = `oak_planks@-1281,68,-1524` 7 hits；1.21.10 `land y=63` 后 19 hits） | —（**桥无 quilt 构件**：BlackBoxPro 源码 `mod/` 只有 `1.12.2` / `1.21.1` / `1.21.11`，各含 `fabric`+`neoforge`（1.12.2 为 `forge`），grep `quilt` 0 命中；发布件 10 个也只有 fabric/neoforge/forge；README 自述「五平台支持」不含 Quilt ⇒ 桥路线在 quilt 上**结构上不可用**） |
| Quilt | **1.18.2 / 1.19.4** | ✅ **两档真机整轮全绿（2026-10-04，各 `exit-code=0` + 15/15 + `qa.log`/`rounds.jsonl` + 截图）**：`1.18.2` → `land y=79`、`blocks hits=2416`（`nearest=cobblestone@47,77,739 d=1.52` / `first=-9,80,803=oak_log`）；`1.19.4` → `blocks hits=2063`（`nearest=oak_planks@47,79,739 d=0.64`）；`/locate` 按档语法（1.18.2 `village_plains` / 1.19.4 `structure minecraft:village_plains`，社区短文坑 72）。**前置**：quilt-loom 同为自建启动器 ⇒ 必须 `gradlew configureLaunch` 生成 `launch.cfg`（DLI pass-through 坑 64 在 quilt 侧同形；quilt-loom 任务名与 loom 相同）＋工程 dev-only `fabric-api`（quilt-loader 不含 FAPI）；Gradle/JVM 走 **JDK 21**（quilt-loom 1.15.1 要求）。**边界**：quilt 全族仍**无 javac 编译验证**（本机无 quilt 的 yarn-remapped 模块件）——真机通过是实测证据，不冒充编译验证 | —（桥无 quilt 构件，同上行） |
| Forge | 1.20.1 | ✅ 整轮（18/18 `ok:true`） | —（BlackBoxPro 无 forge ≥1.20.1 件；发布件只有 forge 1.12.2） |
| Forge | 1.20.4 | ✅ 整轮（修好两个真缺陷：FML 49 dev 合并块 + Forge 49 loot ISE；第 2 轮 17/17，`blocks hits=2162`，`nearest=dirt_path@48,74,751` / `first=oak_log@-13,79,808`） | — |
| Forge | 1.21.1 | ⚠️ **draft 档，无规则树**：该目录只有 `AGENTS.md` + `pack.meta.json`（自述「仅改口，不是完整 00–10」），**没有 `.cursor/rules/`**；`data/forge_1.21.1` 也不存在 ⇒ session `PACK_NOT_FOUND`、`list_forge_versions` 不含该档。未建实例 | — |
| Forge | **1.13.2 / 1.14.4 / 1.15.2 / 1.16.5 / 1.17.1 / 1.18.2 / 1.19.4** | ✅ **七档真机整轮全绿（2026-10-04，各 `exit-code=0` + 15/15 + 截图；统一 `gradlew runClient`）**——`blocks hits` 逐档：1.13.2=1728 ｜ 1.14.4=674 ｜ 1.15.2=731 ｜ 1.16.5=876 ｜ 1.17.1=1501 ｜ 1.18.2=2424 ｜ 1.19.4=2067（`nearest`/`first` 见各实例 `evidence/qa.log`）。**编译验证（9/9 COMPILE_OK，2026-10-03）**（七档改写表**各不相同**：1.13.2 走整套 MCP 命名表，1.14.4/1.15.2/1.16.5 是旧 mojmap 族但字段名逐档不同，1.17.1/1.18.2 现代名，1.19.4 与 1.20.1 同形；`newworld` 只在 1.19.4 已实现，1.13.2–1.18.2 保持 fail-closed） | — |
| Forge | **1.12.2** | ✅ **真机整轮全绿（2026-10-04，`exit-code=0` + 14/14 步 + `qa.log`/`rounds.jsonl` + 截图）**——`land y=64`、`scan blocks hits=743`（`nearest=farmland@-1003,63,807 d=1.29`；玩家从上一轮落点起飞，`/locate Village` 按**当前位置**给最近村 = `(-1016,808)`，与桥路线的 `(-744,-792)` 是同一个世界里两个村）；截图逐字可见麦田 + 火把桩 + 木板/圆石村屋（`E:\MC_GAME\forge-1.12.2\run\screenshots\2026-10-04_16.19.32.png`）。**编译验证（保留）**：JDK 8 `javac` 对真构件 `forgeBin-1.12.2-14.23.5.2847.jar`，两模式各 COMPILE_OK（tier 52）。**该档 API 面与 1.13.2 不同源**：Forge 三包在 `fml.common.*` 旧位置、无 `Minecraft.getInstance()`、无 `mainWindow`、截图无 Consumer 变体、`ITextComponent` 无 `getString()`、`GuiScreen.mouseClicked` 是 protected+void（点击证明降级走 `PlayerControllerMP.windowClick` 后端）；`newworld` fail-closed。**真机照出来的三条实测坑（前两条是生成物缺陷，第三条是我补丁自己踩的）**：① 生成物的 **`PLAN_FILE` 与 `EVIDENCE_DIR` 是两个独立占位符**，只换后者 ⇒ 驱动读不到 `plan.txt`、**静默跑内置 11 步 smoke 剧本**（表现为 `break_unchanged` 判红，而 `EVIDENCE_DIR` 明明是对的）；② `goto parsed` 的 `parseXZ` 只认 `[x, ~, z]`，而 1.12.2 的 `commands.locate.success` 原文是 **`Located Village at -744 (y?) -792`**（无方括号、y 渲染成 `(y?)`）⇒ `goto_parse_failed`，2000 tick 白等；③ 给②补兜底正则时**分隔符必须排除 `-`**（`[^\d-]+`）——用 `\D+` 贪婪会把第二个数的负号一起吃掉，实测把 `-792` 解析成 `+792`、飞到镜像点并"正常落地"（scan 0 hits 才暴露） | ✅ **村庄整轮通过（2026-10-04，桥路线）**：发布件 `BlackBoxPro-forge-1.12.2-2.2.4.jar`（2 410 633 B，sha256 `4FA598…CFFE`，MIT，已记账）放进 `run/mods` —— **自足件：jar 自带 shade 的 kotlin-stdlib 且 `mcmod.info` 依赖为空 ⇒ 不需要 KFF**（与 1.21.x 线必须配 KFF 不同）→ 桥 `create_world` 造世界（**该档 `newworld` fail-closed、盘上又无现成世界 ⇒ 世界只能由桥造**）→ `locate Village` → `tp` → 落地 `y=65`/`groundY=63` → **村民 18 / 可见实体 71 / `grass_path` 2 命中**，截图 `001_bridge.png`（261 KB，848×463）；证据 `E:\MC_GAME\instances\forge-1.12.2\evidence-bridge\`（verdict.json + calls.jsonl + bridge-trace.jsonl）。**两条环境前置**：`run/options.txt` 必须 `pauseOnLostFocus:false`（否则单机世界暂停：实测 `worldTime` 停在 34、玩家悬在 y=140 不掉、区块不生成 ⇒ 全 air 判红）；FG2.3 的资产下载走 `http://resources.download.minecraft.net`，该 CDN 现在对明文 HTTP 一律 **400**（HTTPS 才 200）⇒ 需先用 HTTPS 把 `indexes/1.12.json` 的对象预灌进 `~/.gradle/caches/minecraft/assets/objects`（1 305 件 / 1 296 新下 / 0 失败），否则 `:getAssets` 会 2 340 次失败后无限重试。**⚠️ 上面这条桥路线用的是 BlackBoxPro 第三方预编译件，不是本仓自建模板** —— 本仓「最小桥 mod」模板（10 动作）的**真机仍未跑过**，只有编译层证据（见下方「老平台最小桥 mod」条）。**桥路线读数（2026-10-05 主对话扫证据目录复核）**：`verdict.json` 村庄 `(-744,-792)`、`arrived=true`/`onGround=true`/`groundY=63`、`colProbe=["65:air","63:dirt"]`、玩家落点 `(-743.5, 65, -791.5)`、`health 20/20`；`calls.jsonl` 共 **356 次调用 / 9 个动作** = `query_block_state` 290 + `query_chat_history` 33 + `query_player_state` 13 + `chat_command` 8 + `player_abilities` 5 + `query_nearby_entities` 2 + `screenshot` 2 + `await` 2 + `query_world_state` 1；**世界由桥自己 `create_world` 造**（1.12.2 盘上无可 join 的现成世界）。
| LiteLoader | **1.12.2（hybrid）** | ✅ **真机整轮全绿（2026-10-04，`exit-code=0` + 16/16 步 + `qa.log`/`rounds.jsonl` + 截图）**——实例 `E:\MC_GAME\liteloader-1.12.2`（**Forge 1.12.2 + LiteLoader 作 tweak**）：`cmd locate Village` → `Located Village at -1016 (y?) 808` 解析成功 → `goto arrived dist=14.96 @ -1025.16,68.00,819.83` → `land y=68` → `scan blocks hits=525`（`nearest=farmland@-1026,67,824 d=4.71`）→ `assert scan_blocks -> PASS` → 截图。**tick 确认只走一条路**：驱动已摘掉 Forge `ClientTickEvent`，世界与剧本全靠工程 `LiteMod implements LiteMod, Tickable` 的 `onTick` → `PlaytestQaDriver.onLiteLoaderTick(mc)` 转发；LiteLoader 确实在跑（`[LiteLoader]: Baking listener list for …`、`[mixin]: Mixing MixinScreenShotHelper from mixins.liteloader.client.json`）。**产物零 `com.mumfrey.*` 依赖**；聊天回包仍走 Forge `ClientChatReceivedEvent`；tier 53 的编译验证保留。**建实例踩到的三层坑（均已实测绕过）**：① **`generate_playtest_driver --platform=liteloader` 被 schema 拒** —— 生成器 `PLAYTEST_PLATFORMS` 含 `liteloader`（`playtest-driver.ts:26`），但 zod 输入枚举在 `mcp-server/src/wave/register.ts:173` 写死 `["forge","neoforge","fabric","quilt"]` ⇒ CLI/MCP 面 `INVALID_ENUM_VALUE`（本次绕开：直接 `import dist/generators/playtest-driver.js` 调 `generatePlaytestDriver`，**仓库未改**）；② **`liteloader/1.12.2/scaffold/hybrid/build.gradle` 按原样编不过** —— FG2.3 的 `net.minecraftforge.gradle.liteloader`（`LiteloaderPlugin extends UserVanillaBasePlugin`，已 javap 核）是 **vanilla+LiteLoader、不带 Forge**，且 `LiteloaderExtension.checkVersion` 要求 `minecraft.version` 就是 `versions.json` 的键（必须写 `'1.12.2'`；写 `'1.12.2-14.23.5.2847'` 直接 `No ForgeGradle-compatible LiteLoader version found`）。真 hybrid 只能「forge 插件 + `deobfCompile 'com.mumfrey:liteloader:1.12.2-SNAPSHOT'`（发布件是 SRG 名，必须走 FG deobf 管线）+ `tasks.runClient.args '--tweakClass','com.mumfrey.liteloader.launch.LiteLoaderTweaker'`」；③ **LiteLoader 声明的两个库要手工补且必须 `transitive = false`** —— 缺 `org.spongepowered:mixin` 时 LiteLoader `onPreInit` 先炸 `NoClassDefFoundError: MixinBootstrap`（随后连带 `ClassCircularityError: com/mumfrey/liteloader/core/runtime/Obf`，那是**下游症状**不是根因），而带传递依赖又会把 gson 升到 2.8.x、撞 Forge 1.12.2 `ModList` 的 `GsonBuilder.setLenient()`（`NoSuchMethodError`）。**缺陷 ④ 已定案并修复（2026-10-05）：不是渲染缺陷，是本实例 `run/options.txt` 的 `fov:70.0` 单位写错。** 1.12.2 的 `fov` 键存的是**归一化滑块值**（默认 `0.0` 映射 70°），写 `70.0` ⇒ `fovSetting = 70 + 70×40 = 2870`；`setupCameraTransform` 把它当角度传给 `Project.gluPerspective`，于是 `f = 1/tan(2870×1.1/2)`，而 `3157/2 = 1578.5 ≡ 138.5° (mod 180)` ⇒ **tan 为负 ⇒ f 为负 ⇒ 投影矩阵 m00 与 m11 同时为负 ⇒ 整个世界图像绕视轴转 180°**；HUD 走自己的 `setupOverlayRendering()` 正交投影所以正常。**矩阵实测（同实例同探针，改前/改后）**：改前 `pj m00=-0.6353 / m11=-1.1303`、`fovSetting=2870.0`；改 `fov:0.0` 后 `pj m00=+0.7066 / m11=+1.2572`、`fovSetting=70.0`（`1/tan(70×1.1/2)=1.2572` 逐位吻合）。四色方块截图改后恢复"emerald 在左、gold 在右、diamond 在上"；村庄整轮改后复跑 `exit-code=0` + 16/16 步 + `scan blocks hits=760` + `PASS`。**为什么看起来像 hybrid 专属**：`forge-1.12.2` 与 `liteloader-1.12.2-pure` 两个实例的 `options.txt` **都没有 `fov` 行**（走默认 70°）⇒ 它们正常 —— 差异来自 options.txt，与加载器无关。**通用判据**：① 别手写 `options.txt` 的数值键（`fov`/`mouseSensitivity`/`gamma`/`chatOpacity` 等是归一化值，写错不报错、只静默给出荒谬有效值）；② 判"渲染是否被翻转"**直接读 `GL_PROJECTION_MATRIX` 的 m00/m11** —— 同号为正常、同为负 = 180° 旋转。**下面这段"撤回→恢复→成因未定论"的来回保留作方法论留档**：该 hybrid 实例的**世界渲染整体绕视轴旋转 180°**（上下与左右**同时**反），而 **HUD / 聊天 / 快捷栏 / 手臂全部正常**。**判据（不可误读，先量后判）**：`cmd tp @s 0 200 0` 站到纯天空高空后，在正前方 z=8 放四个世界坐标已知的彩色方块 —— `diamond`(y=202，上面那块) / `redstone`(y=201，下面那块) 一组量上下、`emerald`(x=+5，玩家左侧) / `gold`(x=−5，玩家右侧) 一组量左右；像素定位实测（2560×1494 原生帧）：**diamond y=57% / redstone y=49%（上下反）**、**gold x=29% / emerald x=70%（左右反）**。**两条独立产物同结论**：MC 自己的 PNG（`glReadPixels`，不经窗口）与**真实窗口屏幕抓屏**（`CopyFromScreen`）都翻 ⇒ 翻转在**渲染出的帧缓冲里**，**不是**窗口合成或 150% DPI 缩放伪影。**已逐一排除**：① 相机朝向 —— 驱动 `look` 无参回读实际值 `yaw=-630.90（≡89.1°）/ pitch=35.85`，均在正常范围；② 截图路径 —— 窗口与 PNG 同时翻；③ 视点摆动 —— **原"改 `bobView:false` 重启后依旧翻"这条排除本身无效**（用到的 `screen_boboff.png` 是 `PrintWindow` 抓的窗口图：无 HUD、满屏单一泥土贴面，判别力为零）；真正的排除是**算术**：`EntityPlayer.onLivingUpdate` 里 `cameraYaw` 的目标值 `sqrt(motionX²+motionZ²)` **被硬钳到 0.1** ⇒ 滚转上限 `0.1×3.0 = 0.3°`；④ 驱动写的状态 —— 驱动只写 `capabilities.isFlying` 与冲刺按键，仅影响 FOV，不可能产生 180° 滚转。**成因未定论（2026-10-04 深夜复审；→ 2026-10-05 已定案，见上，本段留档）**：① **已排除 LiteLoader 的变换层（结论仍成立，但比法已修）** —— `-Dmixin.debug.export=true` 导出被变换的类，与 vanilla（`forgeBin-1.12.2-14.23.5.2847.jar`）的 `javap -c -p` 比对。⚠️ **上一版按"行数相同"比是无效比法**：`javap -c` 打印的 `invokevirtual #18` 常量池索引会因新增方法整体位移，导致几乎每个方法都"行数相同、内容不同"。**已改用剥掉字节码偏移与常量池索引后的语义 token 比对**：`EntityRenderer` 98 个共有方法**语义全同**，仅 8 个不同 = 恰好是 mixin 注入点所在方法（`updateCameraAndRender`/`renderWorld`/`renderWorldPass`/`renderCloudsCheck`/`renderHand`/ctor/`static{}`）+ `setupCameraTransform` 一处 `invokevirtual→invokespecial` 编码差异（无行为影响）；**`orientCamera`/`applyBobbing`/`hurtCameraEffect` 语义完全一致**；`Minecraft` 220 个共有方法仅 8 个不同（同为注入点），`Framebuffer` 25 个仅 2 个。LiteLoader 自身源码也**零** `rotate|scale|flip`。**⇒ 翻转不是这几个类的变换造成的**。另两条同批否掉的：`debugView`/`debugViewDirection`/`cameraZoom` 在 `EntityRenderer` 里**从未被赋值**（死代码），portal/nausea 的 `rotate(…,0,1,1)` 需 `timeInPortal>0`（实测 `0.0`），Forge `CameraSetup.roll` 无订阅者。`② **"纯 Forge 正常"这条对照不足以定因果** —— 那是**不同姿态、不同时间**的两张图（肉眼读），**不是同探针 A/B**；本轮想补同工程去 LiteLoader 的对照，**两处都被卡住**：世界确实加载成功（日志 `Player93 logged in at (0.5, 200.0, …)`，正站在标记块位置），但随后 `Saving and pausing game...` ⇒ **世界被暂停、按 tick 推进的剧本不再前进**（注入 ESC 也未恢复），且这条路上 hybrid 驱动**故意摘掉了 Forge tick**（只走 `LiteMod.onTick`）⇒ 临时补 Forge tick 转发才动起来、仍卡暂停；纯 Forge 1.12.2 实例的驱动则卡在 `open world requested` 之后不推进（同症状）。⇒ **同探针对照目前拿不到，成因未定。**（注：即便 `run/options.txt` 写了 `pauseOnLostFocus:false`，这条路上世界仍被暂停 —— 这是一条值得单独查的独立坑。）**"第二处偏差"其实是同一病根（2026-10-05 更正）**：1 格方块成像比 `fov:70` 预期**小约 1.5 倍**（≈96–116 px vs ≈163 px）曾被记成"驱动飞掠把 FOV 改大"，真因是 `fovSetting=2870` 让透视矩阵本身崩了。**保留的正确部分**：驱动 `goto` 的"飞掠"确实会同时打开 `isFlying`（×1.1）与冲刺键（×1.15）—— **驱动有 FOV 副作用，判图前必须先知道**。**影响面（已随修复消解）**：机器可判证据（`scan hits`、坐标、`exit-code`、`rounds.jsonl`）自始不受影响，翻转只影响看图的人。**修复 = 把 `run/options.txt` 的 `fov:70.0` 改成 `fov:0.0`** —— 不需要动加载器、驱动或构建；本实例已改并复跑验证。**同批保留的另一个真坑（计划作者坑，与翻转是两回事）**：相机被塞进地形/树冠（`land` 后 `tp ~ ~+N ~`、或落点贴着山坡）⇒ 整屏一种方块贴面或全黑，**看起来也像朝向不对**（实测 `pitch=0` 一张是 100% 树叶）；取证应"别额外 `tp`、用 `land` 落点 + 显式 `look yaw`"，或先造已知干净的高台再站上去 | —（无 LiteLoader 桥件） |
| NeoForge | 1.20.4 / 1.20.6 / 1.21.1 | ✅ 各整轮（1.20.4 18/18；1.20.6 / 1.21.1 = 1206+ 新表首跑，经 retry 轮） | —（**1.21.1 不可用**：发布件 `BlackBoxPro-neoforge-1.21.1-2.2.4.jar` 实测**不是 mod jar** —— 包内只有 `META-INF/MANIFEST.MF` + `*.kotlin_module`，无 `neoforge.mods.toml` / `mixins.json`） |
| NeoForge | 1.20.1 | ⚠️ 未建实例（该档 scaffold 无构建插件，待研究） | — |
| NeoForge | **1.21.11** | ⚠️ 未建实例（**桥路线 ✅ 已跑通，见右列**） | **✅ 村庄整轮通过**（2026-10-02）：桥 mod + `kotlinforforge-6.3.0-all.jar` 装进 `run/mods` → 客户端起 → 桥 `join_world{worldName=playtest_demo}` 进世界（`state=in_world`，`creative`）→ `locate` 命中 `-352,576` → 飞行抵达 `arrived/onGround=true`、`groundY=97` → 方块证据 `dirt_path`+`cobblestone_stairs`+`mossy_cobblestone`+`oak_planks`（struct 2 / path 2 / block 4）+ 村民 1 + 截图 `001_bridge.png`；证据 `E:\MC_GAME\instances\neoforge-1.21.11\evidence-bridge\` |
| NeoForge | 1.21.3 / 1.21.5 / 1.21.8 / 1.21.10 | ⚠️ 未建实例（**规则树齐备**：这 4 档各有 11 条 `00–10` + `data/neoforge_<ver>` 语料 + `search_neoforge_docs` 可用；「未建实例」指没起过客户端，不是缺档） | — |
| NeoForge | **26.1 / 26.1.1 / 26.1.2 / 26.2 / 26.3** | ✅ **五档各整轮通过（2026-10-03）**：走**无桥进程内 driver**，与 fabric 26.x 共用 `apply26xxShared`（事件栈换 NeoForge 26.x：`NeoForge.EVENT_BUS` + `ClientTickEvent$Post` 无 phase + `ClientChatReceivedEvent.getMessage()`），剧本同 19 步（`newworld name=…` 造世界 → `/locate` → 飞抵 → `forceload` → `land` → `scan` → `assert scan_blocks` → 截图），**全部第 1 轮即绿**（`exit-code=0`，各带 1 张游戏内截图）。逐档读数（`land y` / `entities hits` / `blocks hits`）：`26.1` 96 / **12** / **2616**（`nearest=dirt_path@-223,95,272`，`first=oak_log@-253,104,293`）；`26.1.1` 68 / 5 / 2234（`first=oak_log@-11,84,-1032`）；`26.1.2` 102 / 13 / 1567；`26.2` 107 / 12 / 1430（`nearest=cobblestone@560,110,-1971`）；`26.3` 108 / 4 / 1691（`nearest=oak_planks@1926,104,1407`）。证据 `E:\MC_GAME\instances\neoforge-26.x\evidence\`。**跑这五档的两条前置**：① 上游构件锚点 —— `26.1.2 → 26.1.2.114`、`26.2 → 26.2.0.88` 有正式版，**`26.1 → 26.1.0.19-beta`、`26.1.1 → 26.1.1.15-beta`、`26.3 → 26.3.0.43-beta` 上游只有 beta**（按 pom 的 `net.neoforged:neoform:<MC 三段>-<n>` 依赖逐条核出）；② **26.2 / 26.3 要把 ModDevGradle 升到 ≥ 2.0.148**（本仓 scaffold 钉的 2.0.144 在这两档上 `recompile` 必失败，见下方边界条） | —（无 26.x 桥件） |

### T2 · 原「已核实边界」40 条（逐字保留；按原序）

<!-- 源：并入前的根 README.md 第 182–235 行（同上古坐标，现已漂移；改写前的整份原文见仓库 git 历史）。与本文坑位重复的条目**未删除**，原话留在此处作证据。 -->
**已核实边界（写清不吹）**：

- **有桥**此前只覆盖 BlackBoxPro 有预编译件的档；其余档一律走**无桥**（进程内 driver）。**2026-10-04 起 `forge 1.7.10–1.12.2` 也可走桥** —— `generate_playtest_driver driverMode=external_bridge` 会**附赠**一份自建「最小桥 mod」模板（`playtest/bridge/BridgeMod.java` + `mcmod.info` + `README.bridge.md`；tick 钩子 + 内嵌 `com.sun.net.httpserver`，线协议逐键对齐 `playtest_bridge` ⇒ **工具面零改动**）。桥**无鉴权**且通配绑定 ⇒ 只在可信网络、短会话；`playtest_bridge` 只连 `127.0.0.1`。
- **桥的 `/status.ready` 不可信**（2026-10-02 实测）：主菜单下它也报 `ready:true`；判「在不在世界」只能看 `query_player_state` —— 成功带 `data` = 在；`ok:false` + `"Player not available"` = 不在。**一次超时不能当「不在世界」**，否则会像本轮一样误触发全量世界重载，慢盘上 ~28 分钟不回来。
- **CLI 对 `status` / `execute` 的 HTTP 超时写死 10s**（`playtest-bridge` 的 `DEFAULT_TIMEOUT_MS`；`timeoutMs` 只作用于 `await`）：慢盘上 `join_world` 触发的整合服世界加载期间，**每一次** 调用都会 10s 超时（游戏侧逐条 `Failed to write HTTP response`）。桥路线在这种盘上要么**先把世界进好再驱动**，要么把等待预算按分钟计 —— 别读成「桥坏了」。
- **CLI envelope 是 `{success, tool, result:{…}}`**：读字段一律先解 `result`（`st.ok` 恒 `undefined`；`status` 的 `ready` 在 `result.ready`）。驱动脚本的 CLI 路径若含非 ASCII 目录名，**用 `String.fromCharCode` 拼**，别让文件编码把它变成 U+FFFD（那会让每次 `node <path>` 都 MODULE_NOT_FOUND，看起来像「CLI 退化」）。
- **无桥 driver 的“真代码”档**以 `generate_playtest_driver` 的 `PLAYTEST_VERIFIED_TIER`（生成器内表）为准；不在表里的档只出结构壳（`// TODO(未核实)`），**不会**静默编成假 driver。
- **forge 1.16.5 / 1.17.1 / 1.18.2 / 1.19.4 四档已进 `PLAYTEST_VERIFIED_TIER`（2026-10-03，javac 编译验证；真机未跑）**：jar 全部取自本机 `.gradle/caches/forge_gradle`（免下载）。四条边界各不相同——① **1.16.5 是“旧 mojmap”**（1.17 大批改名之前）：`net.minecraft.client.gui.screen.Screen`（单数）/ `client.entity.player.ClientPlayerEntity` / `client.network.play.ClientPlayNetHandler` / `util.registry.Registry` / `util.ScreenShotHelper.grab(File,int,int,Framebuffer,Consumer)` / `Minecraft.options` 类型是 `GameSettings` / `Entity.yRot·xRot` 与 `PlayerEntity.inventory·abilities` 都是**公开字段**；② **1.17.1 / 1.18.2** 无 `WorldOpenFlows` ⇒ 自动进世界走 `Minecraft.loadLevel(String)`，命令走 `LocalPlayer.chat(String)`（`ClientPacketListener.sendCommand` 1.19 才有），注册表是 `core.Registry` 静态字段；③ **1.19.4 与 1.20.1 基本同形**（`createWorldOpenFlows().loadLevel` / `BuiltInRegistries` / `sendCommand` / 7 参 `LevelSettings` 都在），仅 `Entity.isOnGround()`（`onGround()` 是 1.20 才改的名）；④ `newworld`（造世界）只在 **1.19.4** 已实现，1.16.5–1.18.2 保持 fail-closed。
- **forge 1.13.2 / 1.14.4 / 1.15.2 三档已进 `PLAYTEST_VERIFIED_TIER`（2026-10-03，JDK 8 `javac` 编译验证；真机未跑，tier 47 → 50）**：jar 全部取自本机 `.gradle/caches/forge_gradle`（免下载）。三条边界互不相同——① **1.13.2 = MCP 命名层**（与 1.14+ 的 mojmap **完全不同源**，整表分派 `applyForgeMCP132()`）：`net.minecraft.block.state.IBlockState`（`World.getBlockState()` 返的是**接口**，不是 `BlockState` 类）/ `client.gui.GuiScreen` / `client.gui.inventory.GuiInventory` / `client.entity.EntityPlayerSP` / `client.multiplayer.WorldClient`；`Minecraft.world/player/currentScreen/gameSettings/gameDir/mainWindow` 全是**公开字段**（**无 `getWindow()`**）；`GuiScreen` 关屏是 `onGuiClosed()`；`KeyBinding` **无 `setDown`** ⇒ 静态 `setKeyBindState(Input,boolean)`；截图 `ScreenShotHelper.saveScreenshot(File,int,int,Framebuffer,Consumer)`；命令走 `EntityPlayerSP.sendChatMessage(String)`；`WorldClient` 取实体用公开字段 `loadedEntityList`（无 `getAllEntities()`）；**`TickEvent` 在 `net.minecraftforge.fml.common.gameevent`**（1.14 才搬到 `net.minecraftforge.event`）。② **1.14.4 = 旧 mojmap 且字段名整批更旧**：`world`/`currentScreen`/`gameSettings`/`gameDir`/**`mainWindow` 字段**/`getFramebuffer()`/`displayGuiScreen`；`ClientWorld.getAllEntities()`；`PlayerInventory.getStackInSlot(int)`；`Entity.rotationYaw·rotationPitch·onGround` 与 **`posX/posY/posZ` 位置字段**（**无 `getX/getY/getZ`**）；`PlayerAbilities.isFlying` + `sendPlayerAbilities()` + **`sendChatMessage(String)`（无 `chat`）** + `saveScreenshot`（**不是 grab**）；`MainWindow.getScaledWidth/Height()`（无 getGuiScaled*）；BlockPos **`up()/down()/toImmutable()/add(int,int,int)`**。③ **1.15.2 = 与 1.16.5 同族，只差三处**：`Minecraft.selectLevel(String,String,WorldSettings)`（无 `loadLevel`）；`Entity.onGround` 公开字段；**`Entity` 既无 `blockPosition()` 也无 `getPosition()`** ⇒ 现造 `new BlockPos(getX(),getY(),getZ())`（其余：`yRot/xRot`、`PlayerInventory.getItem(int)`、`KeyBinding.setDown(boolean)`、`BlockPos.below()/immutable()/offset(int,int,int)`、`MainWindow.getGuiScaledWidth/Height()`、`WorldType.NORMAL`——1.14.4/1.13.2 才叫 `DEFAULT`）。**重构出的两个自证缺陷**：① 把 `createWorldOpenFlows().loadLevel(null,WORLD)`→`loadLevel(WORLD)` 与 `sendCommand`→`chat` 两条搬进了只服务 1.17.1/1.18.2 的分支，1.16.5 立刻回红 ⇒ 改为挂在旧 mojmap 族共享块（**共享语句要挂最内层公共祖先**）；② `player.getX()`→`player.posX` 的朴素替换把 `bp.getX()`（BlockPos 仍叫 `getX()`）一起吃掉 ⇒ 改负向 lookbehind。
- **`fabric 1.14.4` 已实现并进 `PLAYTEST_VERIFIED_TIER`（2026-10-03，**推翻**上一轮「不实现」的判定；tier 50 → 51）**：证据 jar 由 **本仓 `fabric/1.14.4/scaffold` 自己的 Gradle 构建**落盘（JDK 8 + Gradle 6.9.4 + loom 0.6.60，`BUILD SUCCESSFUL in 4m 19s`）——**没有绕过任何校验门**（`MAPPINGS_CHECKSUM_MISSING` 只守 `get_minecraft_source` 自己的下载+校验路径）。实现 = `rewriteForFabricLegacy` 加 `1.14.4` 支（**9 条**差异，逐条 javap 实测）：① 截图**方法名仍是混淆形** `ScreenshotUtils.method_1659(File,int,int,Framebuffer,Consumer)`；② `MinecraftClient` **无 `getWindow()`**（`window` 是公开字段）；③ `Entity` 的 `x/y/z` 是**公开字段**（**无 `getX/getY/getZ`**）且**无 `isOnGround()`**（公开字段 `onGround`）—— 而 `BlockPos`/`Vec3i` **仍叫 `getX()`** ⇒ 必须按接收者负向 lookbehind 限定；④ `PlayerEntity` **无 `getInventory()`**（公开字段 `inventory`）+ `PlayerInventory.getInvStack(int)`（**不是 `getStack`**）；⑤ 自动进世界 `startIntegratedServer(String,String,LevelInfo)`（**三参**）；⑥ `KeyBinding` **无 `setPressed`** ⇒ 静态 `KeyBinding.setKeyPressed(getDefaultKeyCode(),bool)`；⑦ `Vec3i` **无 `toShortString()`** ⇒ `toString()`；⑧ **无客户端消息事件**（见下条）；⑨ 运行期 JVM = Java 8（见下条）。**编译验证 = JDK 8 `javac` 对真 named jar + 真 yarn-remapped Fabric API 模块 jar（45 项 classpath）⇒ COMPILE_OK**；同族 `1.16.5` 用**真模块 jar**（JDK 8）也是 COMPILE_OK，`1.17.1` / `1.18.2` 是「真 named jar + 两类替身」腿（本机没有那两档的 yarn-remapped FAPI）。
- **两条**跨档**编译缺陷，被 `fabric 1.14.4` 的取证顺手照出来、并回溯修掉 5 个档（2026-10-03）**：
  - **① J11 库 API（`Path.of` / `Files.writeString`）**：基线模板用了两个 **Java 11** 的 `java.nio.file` API，而 `-source 8` **拦不住**。**真会炸的档**：`forge 1.15.2` / `1.16.5` scaffold 钉 `java.toolchain.languageVersion = 8`（**真用 JDK 8 javac**）、`fabric 1.16.5` 钉 `options.release = 8`（ct.sym 里没这两个方法）⇒ **编译期就红**；`forge 1.13.2` / `1.14.4` 钉 `sourceCompatibility='1.8'` ⇒ JDK 8 构建直接红、新 JDK 构建则**运行期** `NoSuchMethodError`（1.16.5 及以下只支持 Java 8）。修法 = 新增 `applyJava8LibSwaps`（`Paths.get(...)` + `Files.write(p, (s).getBytes(StandardCharsets.UTF_8)[, opts])`），宿主 `JAVA8_RUNTIME_VERSIONS = ["1.13.2","1.14.4","1.15.2","1.16.5"]`。**判据**：**改任何「Java 8 运行期的档」之后必须用 JDK 8 的 `javac` 复跑** —— `-source 8` / `--release 8` 只拦语言特性与 ct.sym 里的 API，**JDK 8 的 rt.jar 才是唯一真闸**。
  - **② `ClientReceiveMessageEvents` 在整个 fabric legacy 族（1.14.4–1.18.2）都不存在**：该类属 `fabric-message-api-v1`，而该模块在 `fabric-api` 的 **`0.28.5+1.14` / `0.42.0+1.16` / `0.46.1+1.17` / `0.77.0+1.18.2` 四档 POM 依赖表里都没有**（最早带它的是 `0.87.2+1.19.4`），且 1.14.4 / 1.16.5 的 **loom remapped 真模块 jar** 里 `*ReceiveMessage*` 类数 = 0 ⇒ **留着就是编译不过**。修法 = 本族统一摘掉 `import` + 注册行，`goto parsed` 走 `readLastChatLine`（`<runDir>/logs/latest.log` 的 `[CHAT]` 行）兜底（解析不到 fail-closed 判红，不静默）。1.19.4+ **不动**（那些 FAPI 有该模块）。**教训**：**替身只能证「签名形状」，证不了「类存在」** —— 1.16.5 当年那条「走 `ClientReceiveMessageEvents.GAME`」的结论就是拿手写替身验出来的，替身自己写了那个类，把「本版到底有没有这个类」吞掉了；判存在必须拿真构件（POM 依赖表 / 真 jar 类名扫描 / javap 真 classpath）。
- **`quilt` 前置（不是缺陷，是口径）**：**quilt-loader 不含 Fabric API**（实测 `quilt-loader-0.31.0-beta.4.jar` 里 `net/fabricmc/fabric/api/` 类数 = **0**，只 bundle `mixinextras-fabric`），而 driver 的 tick/chat 钩子走 Fabric API ⇒ **quilt 档必须让工程自备 dev-only `fabric-api`**；生成端本轮补了一条 **quilt 专用前置警告**（原先只有 26.x 警告提到该前置）。**quilt 全族仍无编译验证**（本机没有 quilt 的 yarn-remapped 模块件）—— 如实标注，不假装验过。
- **`forge 1.12.2` 已实现并进 `PLAYTEST_VERIFIED_TIER`（2026-10-04，tier 51 → 52，把坑 63 的「唯一划算」判定兑现）**：证据件 = 本机 `~/.gradle/caches/minecraft/net/minecraftforge/forge/1.12.2-14.23.5.2847/stable/39/forgeBin-1.12.2-14.23.5.2847.jar`（FG2.3 的 **MCP 命名 + Forge 合并件**，**免下载**）。实现 = `rewriteForForgeLegacy` 加 `1.12.2` 支 = `applyForgeMCP132` + 新增 **`applyForgeMCP1122`**（在 MCP 层之上再退一层，**8 处** javap 实测差异）：① **Forge 三包在 1.12.2 是旧位置** —— `net.minecraftforge.fml.common.registry.ForgeRegistries`（1.13 才搬 `net.minecraftforge.registries`）、`fml.common.eventhandler.SubscribeEvent`（1.13 才搬 `eventbus.api`）、`fml.common.gameevent.TickEvent`（同 1.13.2，有 `phase` 字段）；② **无 `Minecraft.getInstance()`** ⇒ 静态 `Minecraft.getMinecraft()`；③ **无 `mainWindow`** ⇒ 像素尺寸走公开 int 字段 `Minecraft.displayWidth/displayHeight`、GUI 缩放尺寸走 `GuiScreen.width/height`；④ **截图无 Consumer 变体**：`ScreenShotHelper.saveScreenshot(File,int,int,Framebuffer)`（返 `ITextComponent`）⇒ 模板那条 `t -> {...});` lambda 尾巴整个摘掉（5 参版 1.13.2 才有）；⑤ **`ITextComponent` 无 `getString()`**（只有 `getUnformattedText/getFormattedComponentText/getFormattedText`）⇒ 聊天回包换 `getUnformattedText()`；⑥ **`Entity.getName()` 返 `String`**（1.13 起才返 ITextComponent）⇒ `player.getName().getString()` 收敛成 `player.getName()`；⑦ **实体 id 走 `net.minecraft.entity.EntityList.getKey(Entity)`**（`Entity` 无 `getType()`，1.13+ 才有）；⑧ **`EntityPlayer.capabilities`**（非 `abilities`）、`KeyBinding.getKeyCode()`（非 `getKey()`）、`GuiScreen.mouseClicked(int,int,int)`（非 `double,double,int`）⇒ 分母 `.0` 也去掉。**额外一条结构性降级**：1.12.2 的 `GuiScreen.mouseClicked(int,int,int)` 是 **`protected` + `void`**（1.13 起才 `public boolean`）⇒ 进程内**无法合成点击**，`guiClicked` 改由**真实点击的后端** `PlayerControllerMP.windowClick(windowId,0,0,ClickType.PICKUP,player)`（**public**，正是 `GuiContainer` 里一次真实点击最终调用的容器入口）置位 —— **不是伪造，语义如实写在产物注释里**。**编译验证 = JDK 8 `javac` 对上面那只真构件、两种模式（`temporary_client_tick_driver` + `in_jvm_player_agent`）各 COMPILE_OK**；`newworld` 与 1.13.2–1.18.2 一样保持 **fail-closed**（`FORGE_NO_NEWWORLD_VERSIONS`）。**真机未跑**；另注：**该档有桥件**（BlackBoxPro 发布件含 forge 1.12.2，本仓他处已记），桥路线未在本轮实跑。
- **老平台「最小桥 mod」模板已落地（2026-10-04；第二批把目标从 6 档扩到 **8 个**：`forge 1.7.10–1.12.2` 六档 + **`rift 1.13.2`** + **`modloader 1.6.4`**）**：`generate_playtest_driver driverMode=external_bridge` 在 `(platform,version) ∈ BRIDGE_MOD_TARGETS` 时**附赠** `playtest/bridge/**`（生成器 = `mcp-server/src/generators/playtest-bridge-mod.ts`，**不进 `PLAYTEST_VERIFIED_TIER`、不参与 driver 派发** ⇒ 与 driver 链隔离）。**为什么需要**：`playtest_bridge` 这条路线此前只有 BlackBoxPro 预编译件（覆盖 fabric/neoforge 1.21.1+1.21.11、forge 1.12.2），**1.7.10–1.11.2 / rift 1.13.2 / modloader 1.6.4 一件都没有**。**线协议逐键对齐**（`GET /status` → `{status,version,platform,httpPort,actions,ready}`；`POST /execute` → `{id,status,message,data}`，**HTTP 恒 200**；超时串逐字 `Timeout after 10000ms` ⇒ 工具侧照常映射 `PLAYTEST_TIMEOUT`）⇒ **工具面一行不改**。**逐版本差异全有出处**（本仓 `data/forge_javadoc/<ver>/raw/**` 实页；1.12.2 另有真构件 javap）：① 包名 1.8 换代（1.7.10 = `cpw.mods.fml.*`，1.8.9+ = `net.minecraftforge.fml.*`）；② **注册总线分叉**（1.7.10 = `FMLCommonHandler.instance().bus()`（该档**未** `@Deprecated`）；1.8.9+ 该法已 `@Deprecated`，改 `MinecraftForge.EVENT_BUS`）；③ 读方块（1.7.10 = `World.getBlock(int,int,int)`（**该档没有 `BlockPos`**）；1.8.9+ = `getBlockState(BlockPos)`）；④ `isAir` 参数在 1.9.4 多一个；⑤ 截图**忽略返回值**以规避 1.7.10/1.8.9（`IChatComponent`）↔1.9.4+（`ITextComponent`）的改名。**刻意不读 `TickEvent.Phase`**（语料只给 `valueOf`/`values`，不给枚举常量名 ⇒ 本仓不背书；桥是请求驱动，不需要）。**验证强度分两等**：`1.12.2` = **JDK 8 `javac` 对真构件 `forgeBin-1.12.2-14.23.5.2847.jar` COMPILE_OK**（另核过线协议 9 个键、`ready` 在 tick 线程刷新、`sendResponseHeaders(200,…)`、无残留 `{ok:…}` 信封）；`1.7.10–1.11.2` = **只有 javadoc 出处、未编译验证**（本机无该档构件）。**字段名逐档不同，且有一处「构件 vs javadoc」差异**（六档 javadoc 实页逐页实测 + 1.12.2 真构件复证）：玩家/世界字段在 **`1.10.2 → 1.11.2` 改名**（`thePlayer`/`theWorld` 只属 `1.7.10 / 1.8.9 / 1.9.4 / 1.10.2`；`1.11.2`/`1.12.2` 的 javadoc 就是 `player`/`world`）；游戏目录六档 javadoc 都写 `mcDataDir`，而 `1.12.2` 的 `stable_39` **真构件**是 `gameDir`（⇒ 该档以构件为准）⇒ 模板按这三条分叉后替换，并逐版本写进 `forge/<ver>/knowledge/common/verified-api.md`。**动作 10 个**（第三批补齐：`query_player_state`（含 `health` ⇒ `await health_*` 可用）/ `chat_command` / `screenshot` / `block_at` / `query_inventory_slot` / `query_inventory` / `query_nearby_entities` / `query_chat_history` / `use_item` / `query_screen`），恰好覆盖 `playtest_bridge await` 的 5 个 condition（`inventory_contains`→`query_inventory_slot`、`health_*`→`query_player_state`、`entity_nearby`→`query_nearby_entities`、`chat_message_matches`→`query_chat_history`、`ready`→`/status`）；动作名与 `params` 键名（如 `itemId` 不是 `match`）**以工具源码 `src/playtest-bridge/index.ts` 的 `probe()` 为准**。**逐档可用性不同，不可用的返回带原因的 `failure`（fail-closed，不假绿）**：`1.7.10` 的 `query_chat_history` 未实现（无聊天接收事件页）；`1.9.4–1.12.2` 的 `use_item` 未实现（入口要 `EnumHand`，其常量名本仓无出处）；`rift 1.13.2` 的 `query_chat_history`（Rift 无聊天 listener）与 `use_item`（右键入口方法面未逐项核 —— 2026-10-06 更正：旧说法「`PlayerController` 不在 tsrg」被真构件证伪，该快照层实名是 `PlayerControllerMP`、类在盘）均未实现；`modloader 1.6.4`（骨架）全部 fail-closed。**又一处处「构件 vs javadoc」差异（真 jar 编译揪出）**：`Item` 的物品名在 `1.12.2` 真构件里是 `getTranslationKey()`，而 `1.7.10–1.11.2` javadoc 是 `getUnlocalizedName()` ⇒ 模板按版本分叉。**⚠️ 能力天花板 = 「命令级」（别当 driver 用）**：桥发的是**聊天包**、不是键位输入 ⇒ ① 读数与观察可用（位置/血量/方块/背包/实体列表/当前界面/截图）；② **命令级操控**可用（`/tp` `/setblock` `/give` `/summon` `/time` …，受实例 op / 是否开作弊约束）；③ **玩家物理路径测不了**（走位 / 跳跃 / 挖掘耗时 / 碰撞——只有真按键才走得到）；④ GUI 点击不可用（`query_screen` 只能**观察**当前界面，点不了按钮）。⇒ **「命令级操控 + 观察」通了，「玩家级操控」没通**；要做玩家物理级验证只能在 `PLAYTEST_VERIFIED_TIER` 里有 driver 的档上做。**⚠️ 截至 2026-10-05，本仓自建模板的真机状态：从未跑过** —— forge 1.12.2 上跑绿的那条桥路线用的是 **BlackBoxPro 第三方预编译件**（见平台表 Forge 1.12.2 行右列），不是本仓产物；**`liteloader 1.12.2` 上桥路线也没跑**（`BRIDGE_MOD_TARGETS` 不含 `liteloader`，实例侧零桥痕迹：`run/mods/1.12.2` 空、无 `evidence-bridge/`）⇒ 本模板目前只有**编译层**证据（`forge 1.12.2` 对真 `forgeBin` COMPILE_OK，其余档为签名替身）。**验证强度的两腿口径（引用前看清）**：`forge 1.12.2` = **真构件**；`rift 1.13.2` = **Rift 侧真构件**（JitPack `Rift-1.0.4-106-dev.jar`，`RIFT_REALJAR_EXIT=0`）＋ **MC 侧替身**（本机无 1.13.2 构件）；`forge 1.7.10–1.11.2` / `modloader 1.6.4` = **全替身**。

  **第二批：`rift 1.13.2`（真模板）与 `modloader 1.6.4`（骨架）** ——

  - **`rift 1.13.2` = 真模板，逐名有出处**。入口换成 Rift listener（`implements org.dimdev.rift.listener.client.ClientTickable`，`public void clientTick()`（**无参** ⇒ 自己取单例），类名写进 `riftmod.json` 的 `listeners`）；元数据出 `playtest/bridge/riftmod.json`。**MC 侧名字全部来自本仓 `data/forge_1.13.2/mappings/{joined.tsrg,methods.csv,fields.csv}` + `extracted/config/{constructors.txt,static_methods.txt}`** —— 该档 MCP 快照 `20180921-1.13` 与 `rift/1.13.2/scaffold` 钉的 `snapshot_20180921` **是同一个快照**（同一 MC 版本共用一套可读名，与加载器无关）：`Minecraft.getInstance()`（`func_71410_x`，javadoc 逐字 “Return the singleton Minecraft instance for the game”）/ `.player`（`field_71439_g`）/ `.world`（`field_71441_e`）/ `.gameDir`（`field_71412_D`）；`player.posX|posY|posZ|rotationYaw|rotationPitch|onGround|getHealth()`；`EntityPlayerSP.sendChatMessage(String)`（`func_71165_d`，javadoc “Sends a chat message from the player.”）；截图 `ScreenShotHelper.saveScreenshot(File,int,int,Framebuffer,Consumer)`（**静态性由 `static_methods.txt` 正面证明**）+ `mainWindow.getFramebufferWidth()/getFramebufferHeight()`；读方块 `World.getBlockState(BlockPos)` / `IBlockState.getBlock()` / `Block.isAir(IBlockState)` / `new BlockPos(int,int,int)`（`constructors.txt:46030`）。**两处本档特有事项（① 已于 2026-10-06 关闭、② 仍是缺口）**：① **`Minecraft.getInstance()` 的 `static` 性已证出** —— 对本机真构件 `forgeBin-1.13.2-25.0.223_mapped_snapshot_20180921-1.13.jar`（forge 1.13.2 scaffold 编译遗留）javap 得 `public static net.minecraft.client.Minecraft getInstance()`；旧「本仓证不出／extracted 不含修饰符／`static_methods.txt` 漏 `func_71410_x` 不能当反证」推理过程属实、结论被真构件取代（「部分提示表不能当反证」的教训保留）；另注本仓 1.13.2 forge-docs 语料用的是**旧快照名** `Minecraft.getMinecraft()`（同一 SRG、class 限定调用）⇒ 换映射快照要改名。② **`block_at` 只回 translation key（`tile.stone` 形），不回注册名** —— 1.13.2 的方块注册表字段（`Block.REGISTRY`，SRG `field_149771_c`）在 `joined.tsrg` 里**根本不存在** ⇒ 无背书；返回里带 `"idKind":"translationKey"` 明示。**验证强度（2026-10-05/06 两级升级）**：Rift 侧对真 `Rift-1.0.4-106-dev.jar` 编译过；MC 侧 2026-10-06 起对真构件逐名 javap（桥用 `net.minecraft.*` 43/43 在盘）——旧「对签名替身 COMPILE_OK／替身只证签名形状、不证类存在」在 MC 腿作废。**依赖源已死**：Rift 官方 maven `dimdev.org`（含去 www）实测 **DNS ENOTFOUND**（不是 404）⇒ 编译需自备 Rift API jar；JitPack `com.github.DimensionalDevelopment:Rift` 有 `1.0.4-106`，`dev` classifier **确有**（2026-10-05 实测四件全 200；⚠️ dev 件缺 refmap ⇒ scaffold 用非 dev 件）、与 wiki 记的 `1.0.3-45` **不等价**（JitPack 无此坐标）；另 Rift 的 MultiMC 组件 JSON 写 `requires: {equals: "1.13"}`。**版本支持（2026-10-06 用户裁定 + GitHub API 同日核，旧「未核实」结案）**：原生线只到 **MC 1.13**（最终原生版 `1.0.4-105`；tag `v1.0.4-86/87/105/106` 同指 master `dfc75ff725`，其 `build.gradle` 自标 `1.13`）；1.13.1/1.13.2 = **Chocohead 社区分支** `newerer`（自标 `1.13.1`）/ `newerest`（自标 `1.13.2`）支持——口语「newer/newest」，实测分支名双 r。「常用构建 `1.0.4-77` 或 `1.0.4-106`」要分开读：`106` = 原生件，真机实测 1.13.2「能启动但 listener 不派发」；tag `v1.0.4-77`（`e5636ddfdb`，JitPack `com.github.Chocohead:Rift` 线）自标仍 `1.13`、落后 `newerest` 47 提交 ⇒ 不是 1.13.2 成品；`newerest` 的 JitPack 分支件 2026-10-06 呈 Building/超时、未取到成品。出处表见 `rift/1.13.2/knowledge/common/bridge-api.md`。
  - **`modloader 1.6.4` = 骨架（协议半边真、MC 半边全 `TODO(未核实)`）**。类 `extends BaseMod`（`package net.minecraft.src`），HTTP 半边 + `ModLoader.setInGameHook(this, true, false)`（**本档唯一有出处的一项**）是真的 ⇒ `/status` 通；**MC 半边（客户端单例 / 玩家与位置字段 / 发聊天 / 截图 / 读方块）在本仓没有任何来源**（该档无映射、无上游文档、工具链不覆盖，ModLoader 自 MC 1.6.2（2013）停更）⇒ 全部收进内部类 `Mc` **逐条 `throw`** 并点名「未核实」，`/execute` **一律 fail-closed**（返回带 `TODO(未核实)` 的 failure，**不是假绿**）。回调方法名 `onTick()` 也是**占位**（safe-api 没给回调名）。**验证强度 = JDK 8 `javac -encoding UTF-8` 对 `BaseMod`/`ModLoader` 签名替身 COMPILE_OK**（⚠️ 替身只证形状）。补齐清单（5+2 项）在生成物 `README.bridge.md` 与本档 `knowledge/common/safe-api.md`。
  - **编码坑（三个平台通用，实测踩过）**：生成物含中文注释，本机 Java 编译器默认 **GBK** ⇒ 不加 `-encoding UTF-8` 会报 `unmappable character for encoding GBK`。
  - **顺带修掉一个工具面缺口（pit 76，并发会话记录）**：`generate_playtest_driver` 的输入 schema 此前是 `z.enum(["forge","neoforge","fabric","quilt"])`（**漏 `liteloader`**，而生成器本体 `PLAYTEST_PLATFORMS` 已含它）⇒ 现改为与 `PLAYTEST_PLATFORMS` 同集（`forge/neoforge/fabric/quilt/liteloader/rift/modloader`）。实测 `--platform=liteloader --version=1.12.2` 由 `INVALID_ENUM_VALUE` 变为 `success:true`。

  **真机未跑**（按人在环：装 jar / 跑 Gradle 由用户确认后执行）。
**老平台按「能做驱动 / 能做桥 / 都不行」分档（2026-10-04；「能桥」面本轮共下推 5 档 + 复核 1 档）**：**能 driver** = 有可用 Gradle 载体 + 构件可得 —— `forge 1.12.2–1.19.4`、`fabric 1.14.4–1.19.4`、`quilt 1.18.2/1.19.4`、**`liteloader 1.12.2（hybrid）`**（已进 tier = 53）；**能桥** = ① 有现成桥件（BlackBoxPro 发布件）—— `fabric`/`neoforge 1.21.1` + `1.21.11`、`forge 1.12.2`；② **能自建桥**（判据 = **该档 tick 钩子有出处** —— 桥**不需要** `gradlew runClient`，那是 driver 的要求）—— `forge 1.7.10 / 1.8.9 / 1.9.4 / 1.10.2 / 1.11.2 / 1.12.2`（**模板已落地，桥件下限从 1.12.2 推到 1.7.10**）、**`rift 1.13.2`**（**模板已落地（真模板，逐名有 1.13.2 MCP 快照出处）** —— tick 钩子 `org.dimdev.rift.listener.client.ClientTickable#clientTick()` 本仓早有出处，见 `rift/1.13.2/knowledge/common/listeners.md`；**卡点不是坐标而是 dev jar 来源** —— 原 maven `dimdev.org` 2026-10-04 实测 **DNS ENOTFOUND**，JitPack 有 `com.github.DimensionalDevelopment:Rift`（release `1.0.4-106`）但**有无 `dev` classifier 未核** —— 该项 2026-10-05 已结案：**确有**，且 dev 件缺 refmap ⇒ scaffold 实际用**非 dev** 件）、**`liteloader 1.8.9 / 1.10.2`**（tick 出处**本轮取证受阻**：上游 GitLab 项目 404 + 无 GitHub 镜像 + 本仓无 jar，档内明令禁抄 1.12.2；**替代设计** = 已核的 `HUDRenderListener` 渲染回调当泵，同线程 ⇒ 原理可行但**未实测**）、**`modloader 1.6.4`**（tick ✅ `setInGameHook`，但**还差 5 项接口出处**：客户端单例 / 玩家对象与位置字段 / 发聊天 / 截图 / 读方块签名 ⇒ **本轮已落地为「骨架」**：协议半边真 + MC 半边 5 项 `TODO(未核实)` 逐条 throw / fail-closed；且无 Gradle ⇒ 手工 javac+打 jar）；**仍都不行** = `modloader 1.2.5 / 1.5.2`（档内空表且明令禁抄 1.6.4；ModLoader 自 1.6.2 停更 ⇒ 官方出处无稳定落点）、`forge ≤1.6.4`（本仓 forge 树底就是 1.7.10，该区段**零出处**，不猜）。**「都不行」怎么办的头脑风暴**（5 条路线、各自的取证前置与隔离边界）写在社区短文**坑 74**；逐档复核读数与「受阻」证据记在各档 `knowledge/common/` 表尾。
- **`forge 1.7.10–1.11.2` / `modloader` 全档仍不补 driver（2026-10-04 复核维持；但 forge 那五档已可走桥 —— 见上一段的「最小桥 mod」模板）**：本机 `forge_gradle` 缓存**从 1.13.2 起**（`~/.gradle/caches/minecraft` 只有 1.12.2 那一份），且 1.7.10 **没有 `BlockPos`**（1.8 才加）⇒ 事件/GUI/渲染面差两代，等于**另写一套 driver**，不是再写一张改写表；那五档规则树本身是故意的 3 条薄档、无 scaffold。**`modloader 1.6.4 / 1.2.5 / 1.5.2` 结构上不可能**：该平台**没有 Gradle 工程形态**（MCP + Eclipse），而 driver 整条链路建立在 `gradlew runClient` 上。逐档口径见社区短文坑 63。**「老平台另起一套游玩方式」的调研结论见社区短文坑 74（与现有 driver/桥链隔离）；其中「路线 1 自建最小桥」已于同日实现，见坑位 75。**
- **远古档 scaffold 的现状是「设计如此」，不是漏建（2026-10-03 实扫，与各档 `pack.meta.json` 自述一致）**：forge `1.7.10 / 1.8.9 / 1.9.4 / 1.10.2 / 1.11.2` **无 scaffold**（各档 `status:"ready"` 但无 `scaffold` 字段，note 写明「薄档：javadoc + `search_forge_docs`；仅 00/01/09；禁止邻档 API」）；liteloader `1.8.9 / 1.10.2` 与 modloader `1.2.5 / 1.5.2` 是 `status:"draft"` + `scaffold.mode:"source-only"` + `buildVerified:false`，gaps 逐字写着「**无 Gradle 工程形态（MCP + Eclipse），给它造 gradlew 属造假**」「规则文件为未核实占位 ⇒ 降 draft」「`download_official_mdk` → `MDK_NOT_PINNED`（LiteLoader 禁止再分发 / 工具链无 ModLoader MDK 通道）」⇒ **不可补**；能补的两档已补 —— liteloader `1.12.2`（`scaffold/hybrid` = `apply plugin: 'net.minecraftforge.gradle.liteloader'` 的真 Gradle 工程，因为 FG2.3 仍支持 1.12.2）与 modloader `1.6.4`（source-only 样本）；rift `1.13.2` 是 `mode:"reference"` **半套**（`build.gradle` 无 `buildscript{}`、无 wrapper/settings、`libs/` 需用户自备 rift dev jar，`MDK_NOT_PINNED`）⇒ 只有拿到插件坐标的用户能补完，本仓不替它猜。
- **`newworld` 注入曾整段失效（2026-10-03 发现并修复）**：`rewriteForForge()` 里那段 `s.replace(<fabric fail-closed 文案>, <forge createFreshLevel>)` 的**搜索串与 `javaSource` 模板逐字不符**（模板已改成 `本档（fabric 基表，≤1.21.x）…`）⇒ forge 1.20.x / neoforge 1.20.x–1.21.x / fabric·neoforge 26.x 的 `newworld` **都退回了 fail-closed 桩**。修复搜索串后，26.x 那份替换块（`applyNewworld26xx`）才第一次真正被执行并**当场编译不过**——它假设的 `LevelSettings(String,GameType,LevelSettings$DifficultySettings,boolean,WorldDataConfiguration)` **不存在**（javap 实测 26.1.2 仍是 7 参 `(String,GameType,boolean,Difficulty,boolean,gamerules.GameRules,WorldDataConfiguration)`，且 `gamerules.GameRules` **无无参构造** ⇒ 需传 `FeatureFlags.VANILLA_SET`）。两者都已按实测签名改正并 javac 复验（fabric 26.1.2 / neoforge 1.20.6 / 1.21.1 / 26.1.2 全绿）。
- **自动进世界**用 vanilla quick play（Loom/ForgeGradle 的 runClient `programArgs "--quickPlaySingleplayer"`）；1.20.4 / 1.21.1 / 1.21.3 等档**不要**让 driver 自己调 `IntegratedServerLoader.start`（会把客户端冻在“等服务器载入”循环，jstack 已验证）。
- **26.1.2 的 quickPlay「看起来失效」= 两道模态屏挡路，不是参数没被消费（2026-10-03 定因，**推翻**本条旧结论）**：命令行确实带上了 `--quickPlaySingleplayer playtest_demo`（`-Dfabric.dli.config` 那一行的 java 命令行逐字读到），`Main.getQuickPlayVariant` 也把它解析成 `GameConfig$QuickPlaySinglePlayerData`（javap 实测 `net/minecraft/client/main/Main.class`）。真正卡住的是**先于回调出现的两张屏**：① **首次启动的 `AccessibilityOnboardingScreen`（“Welcome to Minecraft! … Narrator”）** —— `Minecraft.addInitialScreens` 先跑它，`buildInitialScreens`（内含 `QuickPlay.connect` 回调）要等它被关掉才轮得到 ⇒ 只要 `run/options.txt` 是 `onboardAccessibility:true`（新实例默认）或**根本没有这个键**，**任何** quickPlay 参数都不会有反应（这正是当时 `--quickPlayMultiplayer` 阳性对照也零反应的原因）；置 `onboardAccessibility:false` 后 quickPlay 立刻生效。② 关掉引导屏后冒出 **“Create a backup before upgrading this world?”**（`WorldOpenFlows.openWorld` 对**旧 DataVersion 存档**发的确认框）—— 它与引导屏一样**等输入**，quickPlay 就停在这一屏；点一次 “I know what I'm doing!”（存档就地升级，日志 `Starting upgrade for world "…"` → `Upgrade done`）后该存档版本与游戏一致，**之后每次都是无人干预直进世界**（实测 `Starting integrated minecraft server version 26.1.2` → `Player744 joined the game`）。⇒ 26.1.2 的 quickPlay **可用**；「参数没被消费」作废。跨版本复用存档时，首次进世界要么预先把存档升到目标版本，要么接受一次人工确认。
- **26.1+ 走无桥 driver 的前置 = 工程自带 fabric-api**（2026-10-03 实测）：`fabric/26.1.2` scaffold 没带，driver 用的 `ClientTickEvents` / `ClientReceiveMessageEvents` 编译不过；加 `implementation "net.fabricmc.fabric-api:fabric-api:0.155.3+26.1.2"` 即可（26.1 是去混淆档，Modrinth 上 `fabric-api` 的 `+26.1.2` 构建在，实测 latest = `0.155.3+26.1.2`；**用 `implementation` 不是 `modImplementation`**）。
- **“Gradle requires JVM 17 or later … configured to use JVM 8”也可能是 JDK 装坏了，不是 JAVA_HOME 没设**（2026-10-03 实测）：`…\jdk25\…` 的 `lib/` 只剩一个 `modules`（`jvm.cfg` 缺失）⇒ `java.exe` 直接报 `could not open …\lib\jvm.cfg`，Gradle 于是回落到 JVM 8。判据 = **先单独跑 `%JAVA_HOME%\bin\java.exe -version`**，能打出 `openjdk version "25…"` 再谈 Gradle；重解压即愈（本次从留存 zip 重解压修复）。
- **桥路线进世界用桥自己的动作，别依赖程序参数**：BlackBoxPro 提供 `create_world(worldName, gameMode, difficulty, allowCommands, generateStructures, bonusChest, seed)` 与 `join_world(worldName)`（`ActionCatalog.kt` 的 `register(...)` 逐字）。neoforge 1.21.11 实测：改用 `join_world{worldName:"playtest_demo"}` 立刻返回 `state=in_world` 并正常游玩 ⇒ **桥路线的推荐进世界姿势是 `join_world` / `create_world`**（当时读到的「quickPlay 参数传到了但没用」是上面 ① 那条遮挡造成的假象，**已作废**：该实例同样受首次启动引导屏影响）。
- **NeoForge 桥的 KotlinForForge 必须取 Modrinth 的 `-all.jar`（2026-10-02 实测，易踩）**：maven 坐标 `thedarkcolour:kotlinforforge-neoforge:5.8.0` 与 `thedarkcolour:kotlinforforge:5.8.0` **逐字节相同**（同 `sha256 A5024435…`, 6 269 705 B），且**都不是 mod jar** —— 包内 12 条目全是 `META-INF/jarjar/*.jar`，`MANIFEST.MF` 只写 `FMLModType: LIBRARY`，**无 `services/` 语言加载器**；装上去 FML 直接拒启：`Missing language loader kotlinforforge wanted by jar(mods/BlackBoxPro-neoforge-1.21.11-2.2.4.jar)`。真正的分发件在 Modrinth（slug **`kotlin-for-forge`**，注意不是 `kotlinforforge`），命名 `kotlinforforge-<ver>-all.jar`，内含 `META-INF/jarjar/thedarkcolour.kfflang-*.jar`（即语言加载器）；装 `kotlinforforge-6.3.0-all.jar` 后日志出现 `Found language provider kotlinforforge, version 6.3.0` + `KotlinModContainer … BlackBoxProNeoForge` + 全量 action 注册，桥 HTTP 200 `platform=neoforge, actions=116`。
- **`await entity_nearby` 的 `type` 语义要在靠近目标处用（2026-10-02 复测）**：`type` 已确实透传（neoforge 桥实例实测：带 `type` → `Found 0 entities`、不带 → `Found 20 entities`，`lastDetail.typeCount` 逐字反映）。但**客户端实体只在追踪范围（≈48 格）内可见** ⇒ 目标不在附近时带 `type` 会**正确地**超时（`PLAYTEST_TIMEOUT` + `typeCount:0`），别读成「type 又丢了」。
- **fabric 26.1.2 的构建工具链是另一套（2026-10-02 实测通过；2026-10-03 补 wrapper）**：`Loom 1.17.21` 的 `runtimeElements` 声明 `org.gradle.plugin.api-version=9.5.0` ⇒ **Gradle 9.2.1 会报 no matching variant**，必须 **Gradle ≥ 9.5**；`java.toolchain` 要 **JDK 25**（`develop_porting_index` 的 1.21.11→26.1 同款要求）。三者齐后 `gradlew build` `BUILD SUCCESSFUL in 2m52s`。**本仓 `fabric/26.1.2/scaffold` 现自带 wrapper 四件套（Gradle 9.7.1，2026-10-03 按上游 `fabric-example-mod` 分支 26.1 实读值补入）** ⇒ 复制 scaffold 即可直接 `./gradlew build`，不必再借 wrapper；loom 钉值同步刷新为上流现值 `1.18-SNAPSHOT`。
- **`scan` 的方块采样是「玩家脚边 −4..+8 格的薄层」**（默认 `stride=4`）：村庄在地面 ⇒ 计划必须在 `goto` 之后、`scan` 之前写 **`land max=<n>`**（等 `isOnGround`）再扫；让角色悬停在空中扫地面**必然 0 命中**（实测 quilt-1.21.10：hover 在 y≈140 → `blocks hits=0`；同点落地后 13–17 命中）。`land` 超时（区块缺失、角色一直坠落）判红——这是**故障信号不是假红**。
- **重活互斥纪律**：同一实例同时只允许一件重活（起游戏 / 构建 / 替换存档）。并发会在 U 盘级 I/O 上互相饿死，症状 = 服务器 `Can't keep up! … ticks behind` + 抵达点区块未就绪 + 角色坠入虚空 → `scan=0`（**不是**驱动缺陷）。替换 `run/saves/<世界>` 必须在确认该实例无 java 进程后进行。
- **`newworld`（造世界）已取证并取代「先手建存档」**（2026-10-03 实测，fabric + neoforge 26.x 五档共用）：step 语法是 **`newworld name=<存档目录名>`**（**具名参数**；写成 `newworld <名>` 会得到 `[QA] ERROR: newworld：既未给 name= 且 WORLD 也为空`）。实现 = `client.execute(() -> createWorldOpenFlows().createFreshLevel(name, new LevelSettings(name, GameType.CREATIVE, new LevelSettings.DifficultySettings(Difficulty.NORMAL,false,false), true, WorldDataConfiguration.DEFAULT), WorldOptions.defaultWithRandomSeed(), WorldPresets::createNormalWorldDimensions, null))` —— **必须 `client.execute` 丢到渲染线程下一 tick**（`createFreshLevel` 内部走 `loadWorldDataBlocking`，同步阻塞渲染线程）。它让**空实例**（没有 `run/saves`）也能一枪跑通村庄剧本；仍 fail-closed 的是 **fabric ≤1.21.x / quilt / neoforge ≤1.21.x 的 fabric 基表**（缺 `createAndStart` 的 `LevelInfo`/`GeneratorOptions` 构造面），那些档请照旧 `enterWorld=<名>` 或 `--quickPlaySingleplayer`。⚠ **跨 MC 版本别搬存档**：旧 `DataVersion` 的存档会被 `WorldOpenFlows.openWorld` 弹「Create a backup before upgrading this world?」挡住 quickPlay（本档第一轮就踩过，见坑位 41）。
- **driver 生成物的两个 `<runId>` 占位符必须都替换（2026-10-03 实测，坑一次）**：除 `EVIDENCE_DIR` 外还有**独立**的 `PLAN_FILE`（并**不**由前者拼出）。只替一处 ⇒ 驱动能进世界、`state.json` 也落对，但热载剧本读的是字面量 `playtest-evidence/<runId>/plan.txt` ⇒ `Path.of` 在 Windows 抛 `InvalidPathException: Illegal char < at index 18`，然后**静默回落到内置 `PLAN`**（症状：你写的 19 步一行没跑，日志里却是 `mark: village:fly-and-probe`）。正规做法是给 `generate_playtest_driver` 传 **`evidenceDir=`**（生成器两处同源），别事后替换。
- **NeoForge 26.x 的 `FMLEnvironment` 只有 `getDist()` 方法**（2026-10-03 javap 实测 `fancymodloader:loader:10.0.36.jar`：全部成员就是 `public static Dist getDist()` + `public static boolean isProduction()`）：写 `FMLEnvironment.dist` **编译不过**；正解 `FMLEnvironment.getDist().isClient()`（`net.neoforged.api.distmarker.Dist` 的 `CLIENT`/`DEDICATED_SERVER` 与 `isClient()`/`isDedicatedServer()` 均已核）。另注：`FMLEnvironment` / `Dist` / `Mod` **不在** `neoforge-<ver>-universal.jar` 里，`SubscribeEvent` / `IEventBus` 也**不在**那儿（在 `bus-<ver>.jar`）—— `javap` 找不到 ≠ 该版本没有该类。
- **NeoForge 26.1 / 26.1.1 / 26.3 上游只有 beta 件（2026-10-03 实测）**：`https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml` **可达**（1 771 个版本；旧注释称其 404 是错的）。按 pom 的 `net.neoforged:neoform:<MC 三段>-<n>` 依赖逐条核出：`26.1.2 → 26.1.2.114`（release）、`26.2 → 26.2.0.88`（release）、`26.1 → 26.1.0.19-beta`、`26.1.1 → 26.1.1.15-beta`、`26.3 → 26.3.0.43-beta`。⇒ 这三档只能用 beta，**不是本仓漏抓**。
- **「上游缺件」的判据必须单独 curl 一次那个 URL（2026-10-03 实测，差点误判）**：fabric 26.2/26.3 的 `fabric-api` 子模块（`fabric-particles-v1` / `fabric-object-builder-api-v1` / `fabric-client-gametest-api-v1` / `fabric-sound-api-v1` …）构建时报 `Could not GET …pom`，逐个复验却**都是 HTTP 200** —— 那是**瞬时网络错误**（本机实测：与正在跑的游戏客户端抢带宽时必现，重跑即过）。同类还有 `libraries.minecraft.net` 的 `Remote host terminated the handshake`（TLS 瞬时失败）。**别把瞬时失败写进结论**。
- **MC 26.2 / 26.3 需要 ModDevGradle ≥ 2.0.148（2026-10-03 实测）**：本仓 `neoforge/26.1/scaffold` 钉的 **2.0.144** 在 MC 26.2 / 26.3 上 `gradlew build` **稳定失败**（`Node action for recompile failed` → `java.io.IOException: Compilation failed`，往上翻是编译 MC 自身源码的可见性错 `HolderSet$1.contents()`），重试 5 次全红；换 **2.0.148**（`https://maven.neoforged.net/releases/net/neoforged/moddev-gradle/maven-metadata.xml` 的 `<release>`）后**一次通过**（`BUILD SUCCESSFUL in 5m 50s`）。`26.1 / 26.1.1 / 26.1.2` 在 2.0.144 下正常。⇒ 跑 26.2/26.3 请自行升 MDG（该 scaffold 是 26.1 档，本仓未改它的钉值）。
- **NeoForge 建实例报 configuration-cache 序列化错时，真因在 `Caused by`（2026-10-03 实测）**：日志只有 4 行就 `BUILD FAILED`（18 s），首句像 `Configuration cache state could not be cached: field artifactManifestEntries of task :createMinecraftArtifacts …`，**真因**是紧随其后的 `Caused by: Could not resolve all artifacts for configuration ':neoFormRuntimeDependenciesCompileClasspath'` → `Could not download loader-11.0.5.jar` / `sponge-mixin-0.17.0+mixin.0.8.7.jar` / `jtracy-1.14.38.jar`（`Could not GET` / `Could not HEAD`）。⇒ **判 MDG 构建失败先看 `Caused by:` 的下载项**。26.1 / 26.1.1 / 26.3 走 beta 线，依赖 `fancymodloader:loader:11.0.5`（已缓存的 26.1.2 线是 `10.0.36`）⇒ 这三档要多下一批先前没碰过的 jar，本机网络上就容易翻车；**构建重试 3–5 次即过**。另外 MDG 的 `:createMinecraftArtifacts` 单步 800+ 秒是正常的（实测 `downloadServer` 805 s），别据「很久没输出」就判挂。
- **强杀构建会在 `fabric-loom` 缓存留下「已弃主」锁，下一次构建的 daemon 会永久停在锁条件上（2026-10-03 jstack 定因）**：症状 = 构建日志卡在 `FOUND existing cache lock file (ACQUIRED_PREVIOUS_OWNER_DISOWNED), rebuilding loom cache` 之后**一小时无输出**，而 `jstack` 显示 daemon 主线程 park 在 `AbstractQueuedSynchronizer$ConditionObject`、wrapper 停在 `DaemonClient.monitorBuild → SocketConnection.receive`（两边都在等，没人干活）。**处置**：起构建前删掉 `C:\Users\<u>\.gradle\caches\fabric-loom\*.lock`（及实例 `.gradle` 下的 `*.lock`）即可立即恢复 —— 本轮 fabric-26.3 就是这么从「卡 2 小时」变「6 分钟 BUILD SUCCESSFUL」的。⇒ 结论：**别在构建中途杀 JVM**；真杀了就先清锁。
- **26.1 Loom 要 Gradle ≥ 9.7**（2026-10-03 实测）：`net.fabricmc.fabric-loom:1.18.2` 的 `runtimeElements` 声明 `org.gradle.plugin.api-version=9.7.0` ⇒ 用缓存的 Gradle **9.5.1** 会报 `No matching variant … consumer needed '9.5.1'`；换 **9.7.1**（本机已缓存）即过。⤴ 与「Gradle ≥9.5 + JDK 25」那条并列：**9.5 够跑 1.17.x loom，9.7 才够跑 1.18.x loom**。
- **fabric-api 的 26.1.x 线共用一个件**（2026-10-03 实测）：Modrinth 上 `0.155.3+26.1.2` 的 `game_versions` **同时**声明 `26.1` / `26.1.1` / `26.1.2` ⇒ 三档填同一坐标；`26.2` 用 `0.161.0+26.2`、`26.3` 用 `0.161.0+26.3`（逐档在 `maven.fabricmc.net` 复核过 `<version>+26.2` / `+26.3` 线各 35 个）。
- **driver 的 `shot` 预算与证据落盘都有时序陷阱（2026-10-03 实测，两处都修了）**：① 截图是**异步写盘**，原 `shot` 步只等 **60 tick（3 s）**，U 盘级 gameDir 上「请求 → 落盘」要 4 s+ ⇒ 报 `screenshot_timeout` 而 PNG 其实已写出（本档实测）——生成器已把预算提为常量 **`SHOT_WAIT_TICKS = 200`（10 s）**。② 驱动在 `finish()` 里**先打 `[QA] DONE/ERROR`、再写 `exit-code.txt` / `state.json` / `qa.log` / `rounds.jsonl`** ⇒ 编排脚本一看到 DONE 就杀 JVM 会把写盘**打断**，读回的证据还停在上一次失败轮（本轮踩过）；**杀进程前留 ~10 s** 让证据落盘。③ 另外 `latest.log` 只在新客户端启动时才被截断 ⇒ 轮询判轮次前先清空该文件，否则会读到上一轮的 `[QA] ERROR`。
- **`cmd` 步会覆盖「最近一条游戏消息」，用它的顺序要小心（2026-10-03 实测）**：`goto parsed` 靠「最近一条 `/locate` 回执」拿坐标，而驱动只保留**一条** `lastGameMessage` ⇒ 在 `cmd locate …` 与 `goto parsed` **之间插任何 `cmd`**（本轮插了 `forceload`，回执变成 `Marked 35 chunks … to be force loaded`）都会让解析等到超时（`goto_parse_failed`）。**处方：把 `forceload` / `time set day` 这类 `cmd` 全部排在 `cmd locate` 之前。**
- **飞抵后落不落地取决于区块是否就绪：加 `forceload` + `land`（2026-10-03 实测）**：`goto` 用飞行抵达后若目标区块**尚未加载**（慢盘 + 整合服追帧），角色会**直接坠入虚空**（实测 `y` 落到 `-233`，`state.json` 读回 `y=-851`），随后 `scan blocks hits=0` 假红。处方（本档跑绿的那份剧本）= `cmd forceload add <x1> <z1> <x2> <z2>` → `wait 800` → `cmd locate` → `goto parsed …` → **`land max=1200`** → `wait 200` → `look` → `scan`。注意 `land` 步超时文案原先**硬编码写「200 tick」**，即使传了 `max=` 也照写（生成器已改成回显实际值）。
- **世界供给**：单机存档需 `allowCommands=1`（`/locate` 需要）；跨加载器可复用**同 MC 版本**的 `run/saves/<name>`（客户端会按需升级旧版存档）。
- **关客户端**要按命令行精确杀真身 JVM（含 `-Dfabric.dli.config` / `-Dneoforge...` 的那个 java 进程），只杀 `gradlew` wrapper 会残留客户端并锁住存档（`session.lock`）。
- 游玩自测的**驱动文件测完必须撤除**（`playtest/REVERT.md`），证据只留授权根，不入正式实例 / 正式分支。

### T3 · 并入时的去重判定（as-of 2026-10-08 实扫；数字由脚本现算，口径见下）

- **判据（口径要读全）**：对 40 条**顶层边界条**逐条取 token 集 = 正则 [Identifier{5,}]（ASCII 标识符 / 限定名 / 版本号）；再问该 token 能否在**并入前的本文全文**逐字命中（脚本对备份 temp/backup-ledger-20261008/ingame-playtest-automation.md 做 includes 判定）。这是**标识符层面的粗筛**，不判散文语义：命中只说明本文里有这个名字，不自动等于两条在说同一件事。
- **实测读数**：40 条顶层条中 24 条标识符层面零独有（本文原有内容已含其全部 token），16 条带独有 token，独有 token 去重合计 50 个。块形状实测：40 条顶层条目 + 6 条缩进子条 + 4 行散文（T2 整块逐字归档，**子条与散文一条未删**）。
- **处理方式（与「再造坑 88–96」的区别要说清）**：整块逐字归档成 T1 / T2，**没有**新增坑号。理由：那 16 条的独有信息已在归档原文里逐字在场，另起坑号会把同一事实写第三遍，与本次去重目标相反。
- **4-gram 旁证（旁证，不判红）**：对 19 条判为「零独有」的候选做与对应坑位的 4-gram 重叠度，读数 0.47–0.91（最高的几条 ≥0.7：对应坑 55 / 59 / 63 / 74 / 56，基本是同一句话的两种写法；最低的 ≈0.47 是同一件事但各带侧重）。对照：16 条带独有 token 的条目对最优坑的相似度 0.16–0.78（`await entity_nearby` 一条只有 0.165）。这一列只用来旁证粗筛没跑偏，**不作为删留依据**——删留判据 = 整块逐字归档。
- **独有 token 全清单（50 个，脚本输出原样）**：`9.7.0` / `ACQUIRED_PREVIOUS_OWNER_DISOWNED` / `AbstractQueuedSynchronizer$ConditionObject` / `BRIDGE_MOD_TARGETS` / `Block.isAir` / `BlockPos.below` / `DaemonClient.monitorBuild` / `Dneoforge...` / `FORGE_NO_NEWWORLD_VERSIONS` / `FeatureFlags.VANILLA_SET` / `HolderSet$1.contents` / `IBlockState.getBlock` / `JAVA8_RUNTIME_VERSIONS` / `KeyBinding.setKeyPressed` / `Main.getQuickPlayVariant` / `Marked` / `Player744` / `PlayerInventory.getInvStack` / `Remote` / `Return` / `ScreenshotUtils.method_1659` / `SocketConnection.receive` / `applyJava8LibSwaps` / `chunks` / `consumer` / `develop_porting_index` / `envelope` / `existing` / `getDefaultKeyCode` / `getFormattedComponentText` / `getFormattedText` / `getFramebufferHeight` / `getHealth` / `handshake` / `integrated` / `java.nio.file` / `javaSource` / `lastDetail.typeCount` / `mainWindow.getFramebufferWidth` / `needed` / `net.minecraft.entity.EntityList.getKey` / `net.minecraftforge.fml.common.registry.ForgeRegistries` / `player.getName` / `query_screen` / `rebuilding` / `rewriteForForgeLegacy` / `singleton` / `terminated` / `toShortString` / `toString`。其中 Remote / Return / Marked / Player744 / integrated 一类是日志原文片段（fail-closed 的判据串），不是 API 名。
- **两处旧陈述的现行口径**：① 坑 75 的「动作集 = 4 个」已被坑 85（2026-10-04 第二批，4 → 10）取代；T2 的桥模板条写的是 8 个目标 / 10 动作的现行口径 ⇒ 引桥能力读坑 85 + T2，不要读坑 75 那句旧值。② 坑 61 记的是 LevelSettings 形态「以生成器能编译过为准」的定案，T2 的「newworld 注入曾整段失效」记的是**发现过程**（搜索串与模板逐字不符 ⇒ forge / neoforge / 26.x 四族退回 fail-closed 桩）与 26.x 替换块首次执行即编译不过的细节；两条互补都留。
- **为什么保留那 24 条重复**：它们是写给「读 README 的 agent」的措辞，与坑位条目各有侧重（例：坑 35 讲 /status.ready，T2 那条还带「误判会触发全量世界重载、慢盘 ~28 分钟」的后果句）。删掉会让 T2 与 README 的判据八条对不上，故整块保序归档。**要再减账，先删本文原坑位里的重复方，不要删 T2。**

### T4 · 英文 README 的对应原文（逐字归档，2026-10-08）

> `README.en.md` 的同两节（矩阵 + 36 条边界）与中文同本账，2026-10-08 一并降级为紧凑判据；英文原文逐字存这里，需要引用英文措辞时读本节。

#### T4.1 原英文矩阵节（并入前 README.en.md 第 159–178 行；改写前的整份原文见仓库 git 历史）

> **英文侧原本落后中文侧**（并入前实测）：原英文矩阵只有 **13** 个数据行（中文 17），原英文「Verified boundaries」只有 **36** 条（中文 40）—— 差的正是 Fabric `1.14.4–1.19.4`、Quilt `1.18.2 / 1.19.4`、Forge `1.12.2`、LiteLoader `1.12.2` 四行与对应的边界条。2026-10-08 这次改写**把英文补到与中文同构**（17 行 + 8 条判据），落后部分的原貌不在此归档（本来就没有）。

````markdown
### Second-half loop: real-machine matrix (village test: `newworld` to create the world → `locate` to find it → fly there → `land` on the ground → scan → assert → screenshot; as-of 2026-10-03, readings taken directly from each instance's `evidence/`)

> Each cell is the **real-machine** result of the village test for that combo: ✅ = the full round passed (`exit-code=0`; evidence under the authorized root `E:\MC_GAME\instances\<tag>\evidence{,-bridge}/`); ❌ = did not pass (reason given in the row); ⏳ = being fixed or re-run; ⚠️ = that version or instance was never created; `—` = no usable artifact for that route on that version (**not** a failure).

| Platform | Version | No-bridge driver (full village round) | Bridge BlackBoxPro |
| --- | --- | --- | --- |
| Fabric | 1.20.1 / 1.20.4 / 1.21.1 / 1.21.3 / 1.21.4 / 1.21.8 / 1.21.11 | ✅ full round each (`exit-code=0` + village `blocks hits` + screenshot; 1.21.4 / 1.21.11 via retry rounds) | **1.21.1 ✅ + 1.21.11 ✅ full round each** (pure bridge route: `locate` → `tp` → `land` → adaptive column probe to find the ground layer → block grid; 1.21.1 evidence `oak_log`+`dirt_path`+`farmland`+`beetroots`+4×`cobblestone`; 1.21.11 evidence `oak_planks`+`cobblestone_stairs`+`mossy_cobblestone`+`white_terracotta`+`dirt_path`, `groundY=97`, `await` `matched:true`); others — (no bridge artifact installed) |
| Fabric | 1.21.10 | ✅ full round (round 1: 17/17, `blocks hits=2125`, `nearest=oak_log@-1281,68,-1522` / `first=cobblestone@-1344,64,-1491`; the earlier "fell into the void" case was fixed by a `forceload` + long-wait plan) | — |
| Fabric | 26.1 / 26.1.1 / 26.1.2 / 26.2 / 26.3 | ✅ **all five passed a full round (2026-10-03)**: all through the **no-bridge in-process driver** (26.1+ is in `PLAYTEST_VERIFIED_TIER`), using a 19-step script "**`newworld name=qa_<tag>` to create the world** → `gamemode creative` → `/locate` → fly there → `forceload` → `land` → `scan` → `assert scan_blocks` → screenshot"; **four of the five were green on round 1** (`exit-code=0`). Per-version readings: `26.1` → `land y=62`, `entities hits=6` (`nearest=villager@1955.48,51.00,-1269.32 d=14.75`), `blocks hits=1574` (`nearest=dirt_path@1969,61,-1264`); `26.1.1` → `land y=85.50`, `entities hits=5`, `blocks hits=1970` (`nearest=oak_log@-207,82,-176`); `26.2` → `land y=77`, `entities hits=5`, `blocks hits=2151` (`first=dirt_path@289,82,58`); `26.3` → `land y=63`, `entities hits=10` (`nearest=villager@-255.94,62.94,-252.24 d=4.30`), `blocks hits=1939` (`first=oak_planks@-320,62,-246`). **`26.1.2`** (the first version to get through, iterated over several hot-loaded rounds) — its `rounds.jsonl` holds 8 rounds (`ok` sequence `false×5, true, false, true`), and the **last round is green** = the 22-step variant: "smoke move → `/locate` → `forceload` → fly there → `land` → `scan` → assert → screenshot", `land y=90.00`, `blocks hits=27` (`nearest=oak_planks@-347,83,561`, `first=-411,69,533=oak_planks`), `[QA] DONE :: PLAN all 22 steps completed`; the same instance also built `qa_newworld` via `newworld` (12 region files + `level.dat`; `saves` went from `{playtest_demo}` to `{playtest_demo, qa_newworld}`) ⇒ first proof of the `newworld` path (**note: that code path was found to have "injection broken" on 2026-10-03 and is now fixed, so treat this reading as "pending a confirming re-run"** — see the boundary entry "`newworld` injection was entirely non-functional" below). Evidence `E:\MC_GAME\instances\fabric-26.x\evidence\` (each with an in-game screenshot). **Three prerequisites**: the project carries fabric-api (the 26.1.x line uses `0.155.3+26.1.2`, 26.2 uses `0.161.0+26.2`, 26.3 uses `0.161.0+26.3`; `implementation`, not `modImplementation`), `onboardAccessibility:false` in `run/options.txt`, and `pauseOnLostFocus:false` | — (no bridge artifact for 26.x: BlackBoxPro only covers 1.12.2 / 1.21.1 / 1.21.11) |
| Quilt | 1.20.1 / 1.20.4 / 1.21.1 / 1.21.3 / 1.21.4 / 1.21.8 / 1.21.10 / 1.21.11 | ✅ full round each (1.21.3 / 1.21.4 / 1.21.8 via retry rounds; 1.21.4 = `oak_planks@-1281,68,-1524` 7 hits; 1.21.10 = 19 hits after `land y=63`) | — (**the bridge has no Quilt build**: BlackBoxPro's source `mod/` only has `1.12.2` / `1.21.1` / `1.21.11`, each with `fabric`+`neoforge` (`forge` for 1.12.2), and grepping `quilt` returns 0 hits; the 10 published artifacts are also fabric/neoforge/forge only; its README claims "five platform support", which does not include Quilt ⇒ the bridge route is **structurally unavailable** on Quilt) |
| Forge | 1.20.1 | ✅ full round (18/18 `ok:true`) | — (BlackBoxPro has no forge ≥1.20.1 artifact; the published build only covers forge 1.12.2) |
| Forge | 1.20.4 | ✅ full round (two real defects fixed: FML 49 dev merge block + Forge 49 loot ISE; round 2: 17/17, `blocks hits=2162`, `nearest=dirt_path@48,74,751` / `first=oak_log@-13,79,808`) | — |
| Forge | 1.21.1 | ⚠️ **draft version, no rule tree**: that directory only has `AGENTS.md` + `pack.meta.json` (self-described as "doc lookup only, not the full 00–10") and **no `.cursor/rules/`**; `data/forge_1.21.1` does not exist either ⇒ session `PACK_NOT_FOUND`, and `list_forge_versions` does not include it. No instance created | — |
| Forge | **1.13.2 / 1.14.4 / 1.15.2 / 1.16.5 / 1.17.1 / 1.18.2 / 1.19.4** | ⚠️ **in `PLAYTEST_VERIFIED_TIER` + javac compile-verified (9/9 COMPILE_OK, 2026-10-03), not yet run on a real machine** (the seven rewrite tables are **all different from each other**: 1.13.2 uses the whole MCP naming table, 1.14.4/1.15.2/1.16.5 are the old mojmap family but their field names differ per version, 1.17.1/1.18.2 use modern names, 1.19.4 has the same shape as 1.20.1; `newworld` is implemented only on 1.19.4, and 1.13.2–1.18.2 stay fail-closed) | — |
| NeoForge | 1.20.4 / 1.20.6 / 1.21.1 | ✅ full round each (1.20.4 18/18; 1.20.6 / 1.21.1 first runs on the 1206+ new tables, via retry rounds) | — (**1.21.1 is unusable**: the published artifact `BlackBoxPro-neoforge-1.21.1-2.2.4.jar` is **not a mod jar** on inspection — it contains only `META-INF/MANIFEST.MF` + `*.kotlin_module`, with no `neoforge.mods.toml` / `mixins.json`) |
| NeoForge | 1.20.1 | ⚠️ no instance created (that version's scaffold has no build plugin, under investigation) | — |
| NeoForge | **1.21.11** | ⚠️ no instance created (**the bridge route ✅ works — see the right column**) | **✅ full village round passed** (2026-10-02): bridge mod + `kotlinforforge-6.3.0-all.jar` into `run/mods` → client start → bridge `join_world{worldName=playtest_demo}` enters the world (`state=in_world`, `creative`) → `locate` hits `-352,576` → flight arrival `arrived/onGround=true`, `groundY=97` → block evidence `dirt_path`+`cobblestone_stairs`+`mossy_cobblestone`+`oak_planks` (struct 2 / path 2 / block 4) + 1 villager + screenshot `001_bridge.png`; evidence `E:\MC_GAME\instances\neoforge-1.21.11\evidence-bridge\` |
| NeoForge | 1.21.3 / 1.21.5 / 1.21.8 / 1.21.10 | ⚠️ no instance created (**the rule trees are complete**: each of these four has 11 `00–10` rules + a `data/neoforge_<ver>` corpus + working `search_neoforge_docs`; "no instance" means the client was never launched, not a missing version) | — |
| NeoForge | **26.1 / 26.1.1 / 26.1.2 / 26.2 / 26.3** | ✅ **all five passed a full round (2026-10-03)**: through the **no-bridge in-process driver**, sharing `apply26xxShared` with fabric 26.x (event stack swapped to NeoForge 26.x: `NeoForge.EVENT_BUS` + `ClientTickEvent$Post` with no phase + `ClientChatReceivedEvent.getMessage()`), same 19-step script (`newworld name=…` to create the world → `/locate` → fly there → `forceload` → `land` → `scan` → `assert scan_blocks` → screenshot), **all green on round 1** (`exit-code=0`, each with one in-game screenshot). Per-version readings (`land y` / `entities hits` / `blocks hits`): `26.1` 96 / **12** / **2616** (`nearest=dirt_path@-223,95,272`, `first=oak_log@-253,104,293`); `26.1.1` 68 / 5 / 2234 (`first=oak_log@-11,84,-1032`); `26.1.2` 102 / 13 / 1567; `26.2` 107 / 12 / 1430 (`nearest=cobblestone@560,110,-1971`); `26.3` 108 / 4 / 1691 (`nearest=oak_planks@1926,104,1407`). Evidence `E:\MC_GAME\instances\neoforge-26.x\evidence\`. **Two prerequisites for these five**: ① upstream artifact anchors — `26.1.2 → 26.1.2.114` and `26.2 → 26.2.0.88` have releases, while **upstream only ships beta for `26.1 → 26.1.0.19-beta`, `26.1.1 → 26.1.1.15-beta`, `26.3 → 26.3.0.43-beta`** (each verified through the pom's `net.neoforged:neoform:<MC三段>-<n>` dependency); ② **26.2 / 26.3 need ModDevGradle ≥ 2.0.148** (the 2.0.144 pinned by this repo's scaffold fails `recompile` on those two versions — see the boundary entry below) | — (no bridge artifact for 26.x) |

````


#### T4.2 原英文「Verified boundaries (stated, not oversold)」36 条（并入前 README.en.md 第 179–219 行）

````markdown
**Verified boundaries (stated, not oversold)**:

- **With bridge** only covers versions where BlackBoxPro ships a prebuilt artifact; everything else goes **no-bridge** (in-process driver). The bridge has **no authentication** and binds to all interfaces ⇒ use it only on a trusted network and for short sessions; `playtest_bridge` only connects to `127.0.0.1`.
- **The bridge's `/status.ready` is not trustworthy** (measured 2026-10-02): it also reports `ready:true` on the main menu. The only way to tell "in a world or not" is `query_player_state` — success with `data` = in the world; `ok:false` + `"Player not available"` = not in the world. **A single timeout must not be read as "not in the world"**, or you will trigger a full world reload the way this round did, which did not come back for ~28 minutes on a slow drive.
- **The CLI's HTTP timeout for `status` / `execute` is hardcoded to 10s** (`DEFAULT_TIMEOUT_MS` in `playtest-bridge`; `timeoutMs` only applies to `await`): on a slow drive, while the integrated server is loading the world after `join_world`, **every** call times out at 10s (the game logs `Failed to write HTTP response` each time). On such a drive the bridge route either means **getting into the world first and then driving**, or budgeting the wait in minutes — do not read it as "the bridge is broken".
- **The CLI envelope is `{success, tool, result:{…}}`**: always unwrap `result` before reading fields (`st.ok` is always `undefined`; `ready` for `status` lives in `result.ready`). If a driver script's CLI path contains non-ASCII directory names, **build it with `String.fromCharCode`** — do not let file encoding turn it into U+FFFD (that makes every `node <path>` fail with MODULE_NOT_FOUND, which looks like "the CLI broke").
- **The "real code" versions for the no-bridge driver** follow `PLAYTEST_VERIFIED_TIER` (a table inside the generator) in `generate_playtest_driver`; versions not in that table only get a structural shell (`// TODO(未核实)`), and it **will not** silently compile a fake driver.
- **forge 1.16.5 / 1.17.1 / 1.18.2 / 1.19.4 are now in `PLAYTEST_VERIFIED_TIER` (2026-10-03, javac compile-verified; not yet run on a real machine)**: all jars come from the local `.gradle/caches/forge_gradle` (no download needed). The four boundaries differ from each other — ① **1.16.5 is "old mojmap"** (before the 1.17 rename wave): `net.minecraft.client.gui.screen.Screen` (singular) / `client.entity.player.ClientPlayerEntity` / `client.network.play.ClientPlayNetHandler` / `util.registry.Registry` / `util.ScreenShotHelper.grab(File,int,int,Framebuffer,Consumer)` / `Minecraft.options` typed as `GameSettings` / `Entity.yRot·xRot` and `PlayerEntity.inventory·abilities` are both **public fields**; ② **1.17.1 / 1.18.2** have no `WorldOpenFlows` ⇒ automatic world entry goes through `Minecraft.loadLevel(String)`, commands through `LocalPlayer.chat(String)` (`ClientPacketListener.sendCommand` only arrives in 1.19), and the registry is the `core.Registry` static fields; ③ **1.19.4 is basically the same shape as 1.20.1** (`createWorldOpenFlows().loadLevel` / `BuiltInRegistries` / `sendCommand` / the 7-arg `LevelSettings` are all there), the only difference being `Entity.isOnGround()` (`onGround()` is the name as of 1.20); ④ `newworld` (world creation) is implemented **only on 1.19.4**; 1.16.5–1.18.2 stay fail-closed.
- **forge 1.13.2 / 1.14.4 / 1.15.2 are now in `PLAYTEST_VERIFIED_TIER` (2026-10-03, javac compile-verified; not yet run on a real machine, tier 47 → 50)**: all jars come from the local `.gradle/caches/forge_gradle` (no download needed). Three boundaries, each different — ① **1.13.2 = the MCP naming layer** (a completely different source from the mojmap of 1.14+, dispatched by the dedicated `applyForgeMCP132()`): `net.minecraft.block.state.IBlockState` (`World.getBlockState()` returns an **interface**, not a `BlockState` class) / `client.gui.GuiScreen` / `client.gui.inventory.GuiInventory` / `client.entity.EntityPlayerSP` / `client.multiplayer.WorldClient`; `Minecraft.world/player/currentScreen/gameSettings/gameDir/mainWindow` are all **public fields** (**no `getWindow()`**); closing a screen is `GuiScreen.onGuiClosed()`; `KeyBinding` has **no `setDown`** ⇒ use the static `setKeyBindState(Input,boolean)`; screenshots go through `ScreenShotHelper.saveScreenshot(File,int,int,Framebuffer,Consumer)`; commands go through `EntityPlayerSP.sendChatMessage(String)`; entities in `WorldClient` are read from the public field `loadedEntityList` (no `getAllEntities()`); **`TickEvent` lives in `net.minecraftforge.fml.common.gameevent`** (it only moved to `net.minecraftforge.event` in 1.14). ② **1.14.4 = old mojmap with a wholesale older field-name set**: `world`/`currentScreen`/`gameSettings`/`gameDir`/**the `mainWindow` field**/`getFramebuffer()`/`displayGuiScreen`; `ClientWorld.getAllEntities()`; `PlayerInventory.getStackInSlot(int)`; `Entity.rotationYaw·rotationPitch·onGround` together with the **`posX/posY/posZ` position fields** (**no `getX/getY/getZ`**); `PlayerAbilities.isFlying` + `sendPlayerAbilities()` + **`sendChatMessage(String)` (no `chat`)** + `saveScreenshot` (**not** grab); `MainWindow.getScaledWidth/Height()` (no `getGuiScaled*`); BlockPos **`up()/down()/toImmutable()/add(int,int,int)`**. ③ **1.15.2 = same family as 1.16.5, differing in only three places**: `Minecraft.selectLevel(String,String,WorldSettings)` (no `loadLevel`); `Entity.onGround` as a public field; and **`Entity` has neither `blockPosition()` nor `getPosition()`** ⇒ build `new BlockPos(getX(),getY(),getZ())` on the spot (everything else matches: `yRot/xRot`, `PlayerInventory.getItem(int)`, `KeyBinding.setDown(boolean)`, `BlockPos.below()/immutable()/offset(int,int,int)`, `MainWindow.getGuiScaledWidth/Height()`, `WorldType.NORMAL` — only 1.14.4/1.13.2 call it `DEFAULT`). **Two self-inflicted defects found while refactoring**: ① moving `createWorldOpenFlows().loadLevel(null,WORLD)`→`loadLevel(WORLD)` and `sendCommand`→`chat` into the branch that serves only 1.17.1/1.18.2 turned 1.16.5 red immediately ⇒ they now hang off the shared old-mojmap block (**shared statements must attach to the innermost common ancestor**); ② the naive `player.getX()`→`player.posX` replacement also swallowed `bp.getX()` (BlockPos still uses `getX()`) ⇒ changed to a negative lookbehind.
- **`fabric 1.14.4` is still not implemented (root cause pinned 2026-10-03, three pieces of evidence)**: ① **the event surface has a different source** — `fabric/1.14.4/.cursor/rules/05-events.mdc:35,195` states verbatim that 1.14.4 uses `ClientTickCallback.EVENT` / `ServerTickCallback.EVENT` (FQCNs in the same version's `mc-capability.md:18`) and lists "copying 1.16+'s `ClientTickEvents`" as an anti-pattern ⇒ the template's registration style is wrong on 1.14.4; ② **no chat packet hook** — the driver's `cmd`-style assertions rely on `ClientReceiveMessageEvents.GAME` to catch the reply, and 1.14.4's Fabric API has no matching event, nor do the 05/06 rule pages mention any chat hook; ③ **no usable artifact** — the local `.gradle/caches/fabric-loom/` has no 1.14.4 (only 1.16.5 onwards), and the only path that would fetch it, `get_minecraft_source --version=1.14.4 --mapping=yarn`, is blocked by an in-repo gate (measured `MAPPINGS_CHECKSUM_MISSING`: upstream `yarn 1.14.4+build.18` has no `.sha256/.sha1` sidecar for `-mergedv2.jar`; `src/decompile/downloaders/yarn.ts:126`). **That gate was not bypassed** ⇒ no javac verification possible ⇒ not added to the tier (it stays a structural shell). Additional constraint: that version's scaffold `build.gradle` sets `sourceCompatibility = 1.8` ⇒ J11+ library APIs such as `Path.of(...)` in the driver would hit `NoSuchMethodError` at runtime on 1.14.4, which would need a separate J8 library rewrite.
- **The state of the ancient-version scaffolds is "by design", not an omission (full scan 2026-10-03, consistent with each version's `pack.meta.json`)**: forge `1.7.10 / 1.8.9 / 1.9.4 / 1.10.2 / 1.11.2` have **no scaffold** (each is `status:"ready"` with no `scaffold` field, and the note says "thin version: javadoc + `search_forge_docs`; only 00/01/09; neighbouring-version APIs forbidden"); liteloader `1.8.9 / 1.10.2` and modloader `1.2.5 / 1.5.2` are `status:"draft"` + `scaffold.mode:"source-only"` + `buildVerified:false`, and their gaps say verbatim "**no Gradle project form (MCP + Eclipse); fabricating a gradlew for it would be falsification**", "the rule files are unverified placeholders ⇒ demoted to draft", and "`download_official_mdk` → `MDK_NOT_PINNED` (LiteLoader must not be redistributed / there is no ModLoader MDK channel)" ⇒ **not fillable**; the two that could be filled have been: liteloader `1.12.2` (`scaffold/hybrid` is a real Gradle project applying `net.minecraftforge.gradle.liteloader`, because FG2.3 still supports 1.12.2) and modloader `1.6.4` (a source-only sample); rift `1.13.2` is a `mode:"reference"` **half** (`build.gradle` has no `buildscript{}`, no wrapper/settings, and `libs/` needs a rift dev jar the user supplies — `MDK_NOT_PINNED`) ⇒ only someone with the plugin coordinates can finish it, and this repo will not guess them.
- **`newworld` injection was entirely non-functional for a while (found and fixed 2026-10-03)**: in `rewriteForForge()`, the `s.replace(<fabric fail-closed text>, <forge createFreshLevel>)` call used a **search string that no longer matched the `javaSource` template verbatim** (the template now reads `本档（fabric 基表，≤1.21.x）…`) ⇒ `newworld` on forge 1.20.x / neoforge 1.20.x–1.21.x / fabric·neoforge 26.x all **fell back to the fail-closed stub**. After fixing the search string, the 26.x replacement block (`applyNewworld26xx`) ran for the first time and **failed to compile on the spot** — the `LevelSettings(String,GameType,LevelSettings$DifficultySettings,boolean,WorldDataConfiguration)` it assumed **does not exist** (javap on 26.1.2 shows it is still the 7-arg `(String,GameType,boolean,Difficulty,boolean,gamerules.GameRules,WorldDataConfiguration)`, and `gamerules.GameRules` has **no no-arg constructor** ⇒ you must pass `FeatureFlags.VANILLA_SET`). Both were corrected to the measured signatures and re-verified with javac (fabric 26.1.2 / neoforge 1.20.6 / 1.21.1 / 26.1.2 all green).
- **Automatic world entry** uses vanilla quick play (Loom/ForgeGradle `runClient` `programArgs "--quickPlaySingleplayer"`); on 1.20.4 / 1.21.1 / 1.21.3 the driver must **not** call `IntegratedServerLoader.start` itself (that freezes the client in a "waiting for the server to load" loop, confirmed by jstack).
- **On 26.1.2, quickPlay "looks broken" = two modal screens get in the way, not an unconsumed argument (root cause pinned 2026-10-03, which **overturns** the earlier conclusion here)**: the command line really does carry `--quickPlaySingleplayer playtest_demo` (read verbatim off the java command line containing `-Dfabric.dli.config`), and `Main.getQuickPlayVariant` really does parse it into `GameConfig$QuickPlaySinglePlayerData` (javap on `net/minecraft/client/main/Main.class`). What actually blocks it is **two screens that appear before the callback**: ① the **first-launch `AccessibilityOnboardingScreen`** ("Welcome to Minecraft! … Narrator") — `Minecraft.addInitialScreens` runs it first, and `buildInitialScreens` (which contains the `QuickPlay.connect` callback) only gets its turn once that screen is dismissed ⇒ as long as `run/options.txt` has `onboardAccessibility:true` (the default on a fresh instance) or **the key is missing entirely**, **no** quickPlay argument will do anything (which is exactly why the `--quickPlayMultiplayer` positive control also produced zero reaction at the time); setting `onboardAccessibility:false` makes quickPlay work immediately. ② After dismissing the onboarding screen, **"Create a backup before upgrading this world?"** appears (the confirmation `WorldOpenFlows.openWorld` raises for **older DataVersion saves**) — it waits for input just like the onboarding screen, so quickPlay stalls there; clicking "I know what I'm doing!" once (the save is upgraded in place, log shows `Starting upgrade for world "…"` → `Upgrade done`) brings that save to the game's version, and **every later entry goes straight in unattended** (measured `Starting integrated minecraft server version 26.1.2` → `Player744 joined the game`). ⇒ quickPlay **does work** on 26.1.2; "the argument is never consumed" is void. When reusing a save across versions, either upgrade the save to the target version first or accept one manual confirmation.
- **The prerequisite for the no-bridge driver on 26.1+ = the project ships fabric-api (measured 2026-10-03)**: the `fabric/26.1.2` scaffold does not include it, so the driver's `ClientTickEvents` / `ClientReceiveMessageEvents` do not compile; adding `implementation "net.fabricmc.fabric-api:fabric-api:0.155.3+26.1.2"` is enough (26.1 is the deobfuscated line, and the `+26.1.2` build of `fabric-api` exists on Modrinth, measured latest = `0.155.3+26.1.2`; **`implementation`, not `modImplementation`**).
- **"Gradle requires JVM 17 or later … configured to use JVM 8" can also mean a broken JDK install, not an unset JAVA_HOME (measured 2026-10-03)**: the `lib/` of `…\jdk25\…` had a single `modules` file left (no `jvm.cfg`) ⇒ `java.exe` itself reports `could not open …\lib\jvm.cfg` and Gradle falls back to JVM 8. The criterion is **run `%JAVA_HOME%\bin\java.exe -version` first** — if it prints `openjdk version "25…"` then talk about Gradle; re-extracting fixes it (this round it was fixed by re-extracting from the retained zip).
- **On the bridge route, enter the world with the bridge's own actions, not with program arguments**: BlackBoxPro provides `create_world(worldName, gameMode, difficulty, allowCommands, generateStructures, bonusChest, seed)` and `join_world(worldName)` (verbatim from the `register(...)` calls in `ActionCatalog.kt`). Measured on neoforge 1.21.11: switching to `join_world{worldName:"playtest_demo"}` returned `state=in_world` immediately and played fine ⇒ **the recommended way into a world on the bridge route is `join_world` / `create_world`** (the "quickPlay argument arrived but did nothing" reading from back then was an illusion caused by item ① above, and is **void**: that instance was equally affected by the first-launch onboarding screen).
- **KotlinForForge for the NeoForge bridge must be the `-all.jar` from Modrinth (measured 2026-10-02, easy to trip over)**: the maven coordinates `thedarkcolour:kotlinforforge-neoforge:5.8.0` and `thedarkcolour:kotlinforforge:5.8.0` are **byte-for-byte identical** (same `sha256 A5024435…`, 6 269 705 B) and **neither is a mod jar** — all 12 entries inside are `META-INF/jarjar/*.jar`, `MANIFEST.MF` only says `FMLModType: LIBRARY`, and there is **no `services/` language loader**; installed, FML refuses to start: `Missing language loader kotlinforforge wanted by jar(mods/BlackBoxPro-neoforge-1.21.11-2.2.4.jar)`. The real distribution artifact is on Modrinth (slug **`kotlin-for-forge`**, note it is not `kotlinforforge`), named `kotlinforforge-<ver>-all.jar`, containing `META-INF/jarjar/thedarkcolour.kfflang-*.jar` (the language loader); after installing `kotlinforforge-6.3.0-all.jar` the log shows `Found language provider kotlinforforge, version 6.3.0` + `KotlinModContainer … BlackBoxProNeoForge` + the full action registration, and the bridge answers HTTP 200 with `platform=neoforge, actions=116`.
- **The `type` semantics of `await entity_nearby` have to be used close to the target (re-measured 2026-10-02)**: `type` really is passed through (measured on the neoforge bridge instance: with `type` → `Found 0 entities`, without → `Found 20 entities`, and `lastDetail.typeCount` reflects it verbatim). But **client entities are only visible within the tracking range (≈48 blocks)** ⇒ when the target is not nearby, passing `type` will **correctly** time out (`PLAYTEST_TIMEOUT` + `typeCount:0`); do not read that as "type got lost again".
- **fabric 26.1.2 uses a different build toolchain (measured passing 2026-10-02; wrapper added 2026-10-03)**: `Loom 1.17.21`'s `runtimeElements` declares `org.gradle.plugin.api-version=9.5.0` ⇒ **Gradle 9.2.1 reports "no matching variant"**, so you need **Gradle ≥ 9.5**; `java.toolchain` needs **JDK 25** (the same requirement as the 1.21.11→26.1 entry in `develop_porting_index`). With all three in place, `gradlew build` gives `BUILD SUCCESSFUL in 2m52s`. **This repo's `fabric/26.1.2/scaffold` now ships the four wrapper files itself (Gradle 9.7.1, added 2026-10-03 from the upstream `fabric-example-mod` branch 26.1)** ⇒ copying the scaffold is enough to run `./gradlew build` with no borrowed wrapper; the pinned loom value was refreshed to the current upstream `1.18-SNAPSHOT`.
- **`scan` samples blocks in a thin layer from −4 to +8 blocks around the player's feet** (default `stride=4`): villages sit on the ground, so the plan must contain **`land max=<n>`** (waits for `isOnGround`) after `goto` and before `scan`; scanning the ground while the character hovers in the air **will always return 0 hits** (measured on quilt-1.21.10: hovering at y≈140 → `blocks hits=0`; after landing at the same spot, 13–17 hits). A `land` timeout (missing chunks, character falling forever) is judged red — that is **a failure signal, not a false red**.
- **One heavy job at a time per instance** (launching the game / building / replacing a save). Concurrency starves each other on USB-class I/O; the symptoms are a server logging `Can't keep up! … ticks behind`, chunks not ready at the destination, and the character falling into the void → `scan=0` (**not** a driver defect). Replacing `run/saves/<world>` requires confirming the instance has no java process first.
- **`newworld` (world creation) is now evidenced and replaces "create a save by hand first" (measured 2026-10-03, shared by the five fabric + neoforge 26.x versions)**: the step syntax is **`newworld name=<save directory name>`** (a **named parameter**; writing `newworld <name>` gives you `[QA] ERROR: newworld：既未给 name= 且 WORLD 也为空`). The implementation is `client.execute(() -> createWorldOpenFlows().createFreshLevel(name, new LevelSettings(name, GameType.CREATIVE, new LevelSettings.DifficultySettings(Difficulty.NORMAL,false,false), true, WorldDataConfiguration.DEFAULT), WorldOptions.defaultWithRandomSeed(), WorldPresets::createNormalWorldDimensions, null))` — it **must** go through `client.execute` onto the render thread on the next tick (`createFreshLevel` internally calls `loadWorldDataBlocking`, which blocks the render thread). It lets an **empty instance** (no `run/saves` at all) run the village script in one go; what stays fail-closed is the **fabric base table for ≤1.21.x / quilt / neoforge ≤1.21.x** (they lack the `LevelInfo` / `GeneratorOptions` constructor surface of `createAndStart`), so keep using `enterWorld=<name>` or `--quickPlaySingleplayer` on those. ⚠ **Do not carry saves across MC versions**: an old `DataVersion` save triggers `WorldOpenFlows.openWorld`'s "Create a backup before upgrading this world?" dialog, which blocks quickPlay (this version hit it on round 1 — see pitfall 41).
- **Both `<runId>` placeholders in the generated driver must be replaced (measured 2026-10-03, tripped once)**: besides `EVIDENCE_DIR` there is an **independent** `PLAN_FILE` (it is **not** derived from the former). Replacing only one ⇒ the driver enters the world and `state.json` lands in the right place, but the hot-loaded script reads the literal `playtest-evidence/<runId>/plan.txt` ⇒ `Path.of` throws `InvalidPathException: Illegal char < at index 18` on Windows, and then it **silently falls back to the built-in `PLAN`** (symptom: none of your 19 steps ran, yet the log says `mark: village:fly-and-probe`). The correct move is to pass **`evidenceDir=`** to `generate_playtest_driver` (both places are generated from the same source) instead of patching afterwards.
- **`FMLEnvironment` on NeoForge 26.x only has `getDist()` (javap on `fancymodloader:loader:10.0.36.jar`, 2026-10-03: the complete member list is `public static Dist getDist()` + `public static boolean isProduction()`)**: writing `FMLEnvironment.dist` **does not compile**; the correct form is `FMLEnvironment.getDist().isClient()` (the `CLIENT` / `DEDICATED_SERVER` constants and `isClient()` / `isDedicatedServer()` of `net.neoforged.api.distmarker.Dist` are all confirmed). Also note: `FMLEnvironment` / `Dist` / `Mod` are **not** in `neoforge-<ver>-universal.jar`, and neither are `SubscribeEvent` / `IEventBus` (those live in `bus-<ver>.jar`) — **javap not finding something does not mean the version lacks the class**.
- **Upstream only ships beta artifacts for NeoForge 26.1 / 26.1.1 / 26.3 (measured 2026-10-03)**: `https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml` **is reachable** (1 771 versions; older comments calling it a 404 are wrong). Checking each pom's `net.neoforged:neoform:<MC三段>-<n>` dependency gives: `26.1.2 → 26.1.2.114` (release), `26.2 → 26.2.0.88` (release), `26.1 → 26.1.0.19-beta`, `26.1.1 → 26.1.1.15-beta`, `26.3 → 26.3.0.43-beta`. ⇒ those three versions can only use beta; **this repo did not miss them**.
- **The "upstream artifact is missing" criterion requires curling that one URL on its own (measured 2026-10-03, nearly misjudged)**: building fabric 26.2/26.3 `fabric-api` submodules (`fabric-particles-v1` / `fabric-object-builder-api-v1` / `fabric-client-gametest-api-v1` / `fabric-sound-api-v1` …) reports `Could not GET …pom`, yet re-checking them one by one returns **HTTP 200** — those were **transient network errors** (reproduced on this machine whenever the game client is competing for bandwidth; a re-run passes). The same applies to `libraries.minecraft.net`'s `Remote host terminated the handshake` (a transient TLS failure). **Do not write transient failures into conclusions.**
- **MC 26.2 / 26.3 need ModDevGradle ≥ 2.0.148 (measured 2026-10-03)**: the **2.0.144** pinned by this repo's `neoforge/26.1/scaffold` **fails reliably** at `gradlew build` on MC 26.2 / 26.3 (`Node action for recompile failed` → `java.io.IOException: Compilation failed`, and scrolling up reveals a visibility error `HolderSet$1.contents()` while compiling MC's own source); five retries were all red. Switching to **2.0.148** (the `<release>` in `https://maven.neoforged.net/releases/net/neoforged/moddev-gradle/maven-metadata.xml`) **passed on the first try** (`BUILD SUCCESSFUL in 5m 50s`). `26.1 / 26.1.1 / 26.1.2` are fine on 2.0.144. ⇒ to run 26.2/26.3, bump MDG yourself (that scaffold is the 26.1 version and this repo did not change its pin).
- **When NeoForge instance creation fails with a configuration-cache serialization error, the real cause is in `Caused by` (measured 2026-10-03)**: the log is only 4 lines before `BUILD FAILED` (18 s), and the first line looks like `Configuration cache state could not be cached: field artifactManifestEntries of task :createMinecraftArtifacts …`, but the **real cause** is the `Caused by: Could not resolve all artifacts for configuration ':neoFormRuntimeDependenciesCompileClasspath'` right after it → `Could not download loader-11.0.5.jar` / `sponge-mixin-0.17.0+mixin.0.8.7.jar` / `jtracy-1.14.38.jar` (`Could not GET` / `Could not HEAD`). ⇒ **when MDG build fails, read the downloads listed under `Caused by:`**. 26.1 / 26.1.1 / 26.3 ride the beta line and need `fancymodloader:loader:11.0.5` (the already-cached 26.1.2 line uses `10.0.36`) ⇒ those three pull a batch of jars this machine never touched, which is where the network tends to fail; **retrying 3–5 times gets through**. Also, MDG's `:createMinecraftArtifacts` step taking 800+ seconds is normal (measured `downloadServer` 805 s) — do not call it hung just because it prints nothing for a while.
- **Force-killing a build leaves an "abandoned owner" lock in the `fabric-loom` cache, and the next build's daemon then parks on that lock forever (root cause pinned with jstack 2026-10-03)**: the symptom is the build log sticking after `FOUND existing cache lock file (ACQUIRED_PREVIOUS_OWNER_DISOWNED), rebuilding loom cache` with **no output for an hour**, while `jstack` shows the daemon main thread parked in `AbstractQueuedSynchronizer$ConditionObject` and the wrapper stuck in `DaemonClient.monitorBuild → SocketConnection.receive` (both waiting, nobody working). **Fix**: delete `C:\Users\<u>\.gradle\caches\fabric-loom\*.lock` (and `*.lock` under the instance's `.gradle`) before starting a build — that is how fabric-26.3 went from "stuck for 2 hours" to "6 minutes, BUILD SUCCESSFUL". ⇒ Conclusion: **do not kill the JVM mid-build**; if you do, clear the locks first.
- **26.1 Loom needs Gradle ≥ 9.7 (measured 2026-10-03)**: `net.fabricmc.fabric-loom:1.18.2`'s `runtimeElements` declares `org.gradle.plugin.api-version=9.7.0` ⇒ the cached Gradle **9.5.1** reports `No matching variant … consumer needed '9.5.1'`; switching to **9.7.1** (already cached on this machine) passes. ⤴ Read together with the "Gradle ≥ 9.5 + JDK 25" entry above: **9.5 is enough for the 1.17.x loom, 9.7 is what the 1.18.x loom needs**.
- **The fabric-api 26.1.x line shares one artifact (measured 2026-10-03)**: on Modrinth, `0.155.3+26.1.2` declares `26.1` / `26.1.1` / `26.1.2` in its `game_versions` at the same time ⇒ all three versions use the same coordinate; `26.2` uses `0.161.0+26.2` and `26.3` uses `0.161.0+26.3` (each re-checked on `maven.fabricmc.net`, 35 artifacts on the `<version>+26.2` / `+26.3` lines).
- **Both the driver's `shot` budget and the evidence flush have timing traps (measured 2026-10-03, both fixed)**: ① screenshots are written **asynchronously**, and the original `shot` step waited only **60 ticks (3 s)**, while a USB-class gameDir needs 4 s+ from request to disk ⇒ it reported `screenshot_timeout` even though the PNG was already written (measured on this version) — the generator now carries the budget as the constant **`SHOT_WAIT_TICKS = 200`** (10 s). ② The driver **prints `[QA] DONE/ERROR` first in `finish()` and writes `exit-code.txt` / `state.json` / `qa.log` / `rounds.jsonl` afterwards** ⇒ an orchestration script that kills the JVM as soon as it sees DONE interrupts the write, and the evidence you read back is still from the previous failed round (hit this round); **leave ~10 s before killing the process** so the evidence lands. ③ Also, `latest.log` is only truncated when a new client starts ⇒ clear that file before polling for rounds, or you will read the previous round's `[QA] ERROR`.
- **A `cmd` step overwrites "the most recent game message", so mind the ordering (measured 2026-10-03)**: `goto parsed` takes its coordinates from "the most recent `/locate` reply", and the driver keeps only **one** `lastGameMessage` ⇒ inserting **any** `cmd` between `cmd locate …` and `goto parsed` (this round it was `forceload`, so the reply became `Marked 35 chunks … to be force loaded`) makes the parse wait and then time out (`goto_parse_failed`). **Prescription: put every `cmd` such as `forceload` / `time set day` before `cmd locate`.**
- **Whether the character lands after flying there depends on chunk readiness: add `forceload` + `land` (measured 2026-10-03)**: if the destination chunks are **not loaded yet** when `goto` arrives by flight (slow drive + the integrated server catching up), the character **falls straight into the void** (measured `y` down to `-233`, with `state.json` reading back `y=-851`), and the following `scan blocks hits=0` is a false red. The prescription (from the script that went green) = `cmd forceload add <x1> <z1> <x2> <z2>` → `wait 800` → `cmd locate` → `goto parsed …` → **`land max=1200`** → `wait 200` → `look` → `scan`. Note that the `land` step's timeout text used to **hardcode "200 ticks"** even when `max=` was passed (the generator now echoes the actual value).
- **World supply**: a singleplayer save needs `allowCommands=1` (`/locate` requires it); across loaders you can reuse `run/saves/<name>` from the **same MC version** (the client upgrades older saves on demand).
- **Closing the client** means killing the real JVM precisely by command line (the java process whose arguments include `-Dfabric.dli.config` / `-Dneoforge...`); killing only the `gradlew` wrapper leaves a client behind holding the save lock (`session.lock`).
- **The playtest driver files must be removed after testing** (see `playtest/REVERT.md`); evidence stays only in the authorized root, never in a production instance or production branch.

[[Detailed single source of truth: `community_knowledge/authored/ingame-playtest-automation.md` (bridge contract, pitfall list, finalized intent space)]]

````

### T5 · 现行判据（2026-10-11 二次清理自根 `README.md` / `README.en.md` 并入；判据与读数 as-of 2026-10-08）

> **为什么并到这里**：2026-10-08 首并（T0–T4）之后，README 仍留着「一行一判据的紧凑矩阵 + 判据八条」——它们同属**状态表与判据副本**（`WRITING-FOR-AGENTS.md` §6「台账与实施状态：一史一处」：面上只留指针；**要再减账，先删坑位里的重复方，不要删归档**，同 T3 口径）。2026-10-11 用户指正后二次清理并入本节：**T5.1 = 中文原文逐字，T5.2 = 英文原文逐字**；根 README 两语各留指针块。
> 源 = 2026-10-11 改写前的根 `README.md` 第 160–196 行 / `README.en.md` 第 161–197 行；整份文件备份在 `temp/backup-ledger-20261011/`（该目录不入库）。归档里的自指（「判据 6」「见台账 T2」）在本文内可解；跨文件指针（「根 `AGENTS.md` 指向这一条」）按目标文件现行文本读。

#### T5.1 · 中文原文（逐字）

并入前原文标题行（已随二次清理改写为指针块）：

```text
### 后半 loop 真机矩阵（村庄测试：`newworld` 造世界 → `locate` 定位 → 飞抵 → `land` 落地 → 扫描 → 断言 → 截图；判据 as-of 2026-10-08）
```

并入前原文收尾指针行（同上）：

```text
[[详细口径单源：`community_knowledge/authored/ingame-playtest-automation.md`（桥契约、坑位清单、意图空间定稿、**§真机台账**）]]
```

> **这一节只记判据**（哪个 combo 绿、验证强度是哪一等、跑之前必须知道什么）。逐格真机读数（`land y=` / `blocks hits` / `nearest=` / 截图名 / 桥件 sha256）与取证过程、历史来回，全部在 `community_knowledge/authored/ingame-playtest-automation.md` **§真机台账**：T1 = 原 17 行矩阵逐字归档，T2 = 原 40 条「已核实边界」逐字归档，T3 = 并入时的去重判定（实测：40 条里 24 条与本文原有坑位逐字重复，16 条带独有 token，合计 50 个）。
> 图例：✅ = 整轮通过（`exit-code=0`；证据在授权根 `E:\MC_GAME\instances\<tag>\evidence{,-bridge}/`）；⚠️ = 该档或实例未建；`—` = 该档没有对应路线的可用件（**不是失败**）。

| 平台 | 版本 | 无桥 driver | 有桥 BlackBoxPro | 验证强度 |
| --- | --- | --- | --- | --- |
| Fabric | 1.20.1 / 1.20.4 / 1.21.1 / 1.21.3 / 1.21.4 / 1.21.8 / 1.21.11 | ✅ 各整轮（1.21.4 / 1.21.11 经 retry 轮） | ✅ 1.21.1 + 1.21.11 各整轮（纯桥路线）；其余 —（未装桥件） | 真机 |
| Fabric | 1.21.10 | ✅ 整轮（第 1 轮 17/17；「坠虚空」由 `forceload` + 加长等待计划解决） | — | 真机 |
| Fabric | 26.1 / 26.1.1 / 26.1.2 / 26.2 / 26.3 | ✅ 五档各整轮（2026-10-03，统一无桥进程内 driver；四档第 1 轮即绿） | —（无 26.x 桥件：BlackBoxPro 只覆盖 1.12.2 / 1.21.1 / 1.21.11） | 真机；26.x 的 `newworld` 造世界面有一条「待复跑确认」，见台账 T2 |
| Fabric | 1.14.4 / 1.16.5 / 1.17.1 / 1.18.2 / 1.19.4 | ✅ 五档真机整轮全绿（2026-10-04，各 15/15） | —（无 1.14.4–1.19.4 桥件） | 真机 + 编译验证分三档：1.14.4 / 1.16.5 = JDK 8 真构件；1.17.1 / 1.18.2 = 真 named jar + 两类 FAPI 替身；1.19.4 = 与 1.20.1 同表 |
| Quilt | 1.20.1 / 1.20.4 / 1.21.1 / 1.21.3 / 1.21.4 / 1.21.8 / 1.21.10 / 1.21.11 | ✅ 各整轮（1.21.3 / 1.21.4 / 1.21.8 经 retry 轮） | —（**桥无 quilt 构件** ⇒ 桥路线在 quilt 上结构不可用，不是「未测」） | 真机；**quilt 全族无 javac 编译验证**（本机无 quilt 的 yarn-remapped 模块件） |
| Quilt | 1.18.2 / 1.19.4 | ✅ 两档真机整轮全绿（2026-10-04，各 15/15） | — | 真机（无编译验证） |
| Forge | 1.20.1 | ✅ 整轮（18/18 `ok:true`） | —（BlackBoxPro 无 forge ≥1.20.1 件） | 真机 |
| Forge | 1.20.4 | ✅ 整轮（修复两个缺陷：FML 49 dev 合并块 + Forge 49 loot ISE；第 2 轮 17/17） | — | 真机 |
| Forge | 1.21.1 | ⚠️ **draft 档无规则树**（目录只有 `AGENTS.md` + `pack.meta.json`，无 `.cursor/rules/`；session `PACK_NOT_FOUND`、不在 `list_forge_versions`）⇒ 未建实例 | — | — |
| Forge | 1.13.2 / 1.14.4 / 1.15.2 / 1.16.5 / 1.17.1 / 1.18.2 / 1.19.4 | ✅ 七档真机整轮全绿（2026-10-04，各 15/15；统一 `gradlew runClient`） | — | 真机 + 9/9 真构件 COMPILE_OK（2026-10-03）；七档改写表**各不相同**，`newworld` 只在 1.19.4 已实现 |
| Forge | **1.12.2** | ✅ 真机整轮全绿（2026-10-04，14/14 步） | ✅ **村庄整轮通过（2026-10-04，桥路线，第三方发布件 2.2.4）**：自足件 ⇒ **不需要 KFF**（与 1.21.x 线相反）；该档 `newworld` fail-closed ⇒ 世界只能由桥 `create_world` 造 | 真机 + JDK 8 真构件 COMPILE_OK（tier 52）；**本仓自建桥模板真机未跑**，只有编译层证据（见判据 8） |
| LiteLoader | **1.12.2（hybrid）** | ✅ 真机整轮全绿（2026-10-04，16/16 步）；tick 只走工程 `LiteMod implements Tickable` 的转发（Forge `ClientTickEvent` 已摘，**不转发 = 永不 tick = 判红**） | —（无 LiteLoader 桥件） | 真机 + tier 53 编译验证；**产物零 `com.mumfrey.*` 依赖** |
| NeoForge | 1.20.4 / 1.20.6 / 1.21.1 | ✅ 各整轮（1.20.4 18/18；1.20.6 / 1.21.1 = 1206+ 新表首跑，经 retry 轮） | —（**1.21.1 不可用**：发布件不是 mod jar） | 真机 |
| NeoForge | 1.20.1 | ⚠️ 未建实例（该档 scaffold 无构建插件，待研究） | — | — |
| NeoForge | **1.21.11** | ⚠️ 未建实例（桥路线已跑通，见右列） | ✅ **村庄整轮通过（2026-10-02）**：桥 mod + `kotlinforforge-*-all.jar` 进 `run/mods` → `join_world` → `locate` → 抵达落地 → 方块 / 实体证据 + 截图 | 真机（桥） |
| NeoForge | 1.21.3 / 1.21.5 / 1.21.8 / 1.21.10 | ⚠️ 未建实例（**规则树齐备**：各 11 条 `00–10` + `data/neoforge_<ver>` 语料 + `search_neoforge_docs` 可用；「未建」= 没起过客户端，不是缺档） | — | — |
| NeoForge | **26.1 / 26.1.1 / 26.1.2 / 26.2 / 26.3** | ✅ 五档各整轮（2026-10-03，与 fabric 26.x 共用 `apply26xxShared`，**全部第 1 轮即绿**） | —（无 26.x 桥件） | 真机；前置见判据 6 |

**已核实边界 · 会改变决策的八条**（逐格读数、取证过程、历史来回都在台账 T2 / T3，细节以台账为准）：

1. **桥的 `/status.ready` 不可信**（2026-10-02 实测）：主菜单下它也报 `ready:true` ⇒ 判「在不在世界」只看 `query_player_state`（成功带 `data` = 在；`ok:false` + `"Player not available"` = 不在）。**一次超时不能当「不在世界」**——误判会触发全量世界重载，慢盘上 ~28 分钟不回来。
2. **CLI envelope 是 `{success, tool, result:{…}}`**：读字段一律先解 `result`（`st.ok` 恒 `undefined`；`ready` 在 `result.ready`）。驱动脚本的 CLI 路径含非 ASCII 目录名时**用 `String.fromCharCode` 拼**，文件编码不得让它变成 U+FFFD（那会让每次 `node <path>` 都 MODULE_NOT_FOUND，看起来像「CLI 退化」）。
3. **`scan` 的方块采样是「玩家脚边 −4..+8 格的薄层」**（默认 `stride=4`）：村庄在地面 ⇒ 剧本必须在 `goto` 之后、`scan` 之前写 **`land max=<n>`**（等 `isOnGround`）再扫；悬停空中扫地面**必然 0 命中**。`land` 超时（区块缺失、持续坠落）判红——那是**故障信号不是假红**。
4. **`cmd` 步会覆盖「最近一条游戏消息」**（驱动只保留一条 `lastGameMessage`）：`goto parsed` 靠最近一条 `/locate` 回执拿坐标 ⇒ 在 `cmd locate …` 与 `goto parsed` **之间插任何 `cmd`**（`forceload`、`time set day` 这类）都会让解析等到超时（`goto_parse_failed`）。**处方：这类 `cmd` 全部排在 `cmd locate` 之前。**
5. **客户端实体只在追踪范围（≈48 格）内可见** ⇒ `await entity_nearby` 带 `type` 而目标不在附近时**会正确地**超时（`PLAYTEST_TIMEOUT` + `typeCount:0`）—— 这不是 `type` 丢失；方块证据不受此限。
6. **26.x 走无桥 driver 的前置**：工程自带 fabric-api（**`implementation` 不是 `modImplementation`**；26.1 / 26.1.1 / 26.1.2 三档共用 `0.155.3+26.1.2`，26.2 用 `0.161.0+26.2`、26.3 用 `0.161.0+26.3`）；`run/options.txt` 需要 `onboardAccessibility:false` + `pauseOnLostFocus:false`（首次启动的无障碍引导屏会挡 quickPlay，台账 T2）。**26.2 / 26.3 要把 ModDevGradle 升到 ≥ 2.0.148**（本仓 scaffold 钉的 2.0.144 在这两档 `recompile` 必失败）。构件锚点：`26.1.2 → 26.1.2.114`、`26.2 → 26.2.0.88` 是正式版，**`26.1 / 26.1.1 / 26.3` 上游只有 beta**。
7. **NeoForge 桥的 KotlinForForge 必须取 Modrinth 的 `-all.jar`**（slug `kotlin-for-forge`，注意不是 `kotlinforforge`）：maven 的两枚坐标逐字节相同且**都不是 mod jar**（包内只有 `META-INF/jarjar/*.jar`、无 `services/` 语言加载器）⇒ 装上去 FML 直接拒启（`Missing language loader kotlinforforge`）。
8. **老平台「最小桥 mod」条（根 `AGENTS.md`「已核实边界」指向这一条）**：`generate_playtest_driver driverMode=external_bridge` 在 `(platform,version) ∈ BRIDGE_MOD_TARGETS`（**8 个** = `forge {1.7.10, 1.8.9, 1.9.4, 1.10.2, 1.11.2, 1.12.2}` + `rift 1.13.2` + `modloader 1.6.4`）时附赠 `playtest/bridge/**` 自建最小桥模板（生成器 `mcp-server/src/generators/playtest-bridge-mod.ts`；**不进 `PLAYTEST_VERIFIED_TIER`**，`temporary_client_tick_driver` 时不附赠 ⇒ 与 driver 链隔离）。**⚠️ 能力天花板 = 「命令级」，不能替代 driver**：桥发的是**聊天包**、不是键位输入 ⇒ 读数（位置 / 血量 / 方块 / 背包 / 实体列表 / 当前界面 / 截图）与 `/tp` `/setblock` 这类命令级操控可用（受实例 op / 开作弊约束），但**玩家物理路径测不了**（走位 / 跳跃 / 挖掘耗时 / 碰撞），**GUI 点击**也不可用。动作 **10 个**（名称与 `params` 键名如 `itemId` **以工具源码 `src/playtest-bridge/index.ts` 的 `probe()` 为准**），恰好覆盖 `playtest_bridge await` 的 5 个 condition；**不可用动作按档 fail-closed**（`1.7.10` 聊天、`1.9.4–1.12.2` `use_item`、rift 聊天 + `use_item`、modloader 全部）。**验证强度分两等**：`1.12.2` = JDK 8 `javac` 对真构件编译验证（该轮真构件编译揪出 `Item.getUnlocalizedName()` 在 stable_39 真 jar 里实名 `getTranslationKey()` —— **javadoc 与真构件不一致**）；**`1.7.10–1.11.2` 只有 javadoc 出处、未编译验证**。rift = **真模板**（MC 侧逐名有 1.13.2 MCP 快照出处）；modloader = **骨架**（缺出处就只出骨架，不猜名字）。字段名逐档不同（玩家 / 世界字段在 `1.10.2 → 1.11.2` 改名；游戏目录只 `1.12.2` 有「构件 `gameDir` ↔ javadoc `mcDataDir`」一处差异）⇒ 逐档读数见台账 T2。三平台生成物含中文注释 ⇒ 编译**必须** `-encoding UTF-8`。

#### T5.2 · 英文原文（逐字）

并入前原文标题行：

```text
### Second-half loop: real-machine matrix (village test: `newworld` to create the world → `locate` to find it → fly there → `land` on the ground → scan → assert → screenshot; criteria as of 2026-10-08)
```

并入前原文收尾指针行：

```text
[[Detailed single source of truth: `community_knowledge/authored/ingame-playtest-automation.md` (bridge contract, pitfall list, finalized intent space, **real-machine ledger**)]]
```

> **This section keeps only the decision criteria** (which combo is green, which verification tier it reached, what you must know before running it). Per-cell real-machine readings (`land y=` / `blocks hits` / `nearest=` / screenshot names / bridge jar sha256), the evidence-gathering process and the historical reversals all live in **§真机台账 (real-machine ledger)** of `community_knowledge/authored/ingame-playtest-automation.md`: T0 = the heading and pointer lines rewritten here, T1 = the original 16-row matrix archived verbatim, T2 = the original 40 "verified boundaries" bullets archived verbatim, T3 = the de-duplication verdict taken at merge time, T4 = the English originals archived verbatim.
> Legend: ✅ = the full round passed (`exit-code=0`; evidence under the authorized root `E:\MC_GAME\instances\<tag>\evidence{,-bridge}/`); ⚠️ = that version or instance was not created; `—` = that version has no usable artifact for this route (**not a failure**).

| Platform | Version | No-bridge driver | Bridge BlackBoxPro | Verification tier |
| --- | --- | --- | --- | --- |
| Fabric | 1.20.1 / 1.20.4 / 1.21.1 / 1.21.3 / 1.21.4 / 1.21.8 / 1.21.11 | ✅ each full round (1.21.4 / 1.21.11 via a retry round) | ✅ 1.21.1 + 1.21.11, each full round (pure bridge route); `—` elsewhere (no bridge jar installed) | real machine |
| Fabric | 1.21.10 | ✅ full round (round 1: 17/17; the earlier "fell into the void" was solved with `forceload` + a longer plan) | `—` | real machine |
| Fabric | 26.1 / 26.1.1 / 26.1.2 / 26.2 / 26.3 | ✅ five versions, each a full round (2026-10-03, all via the in-process no-bridge driver; four green on round 1) | `—` (no 26.x bridge artifact: BlackBoxPro covers only 1.12.2 / 1.21.1 / 1.21.11) | real machine; one "needs a re-run to confirm" note on the 26.x `newworld` path, see ledger T2 |
| Fabric | 1.14.4 / 1.16.5 / 1.17.1 / 1.18.2 / 1.19.4 | ✅ five versions all green (2026-10-04, each 15/15) | `—` (no bridge artifact for 1.14.4–1.19.4) | real machine; compile evidence splits three ways: 1.14.4 / 1.16.5 = JDK 8 against real artifacts; 1.17.1 / 1.18.2 = real named jar + two FAPI stand-ins; 1.19.4 = same table as 1.20.1 |
| Quilt | 1.20.1 / 1.20.4 / 1.21.1 / 1.21.3 / 1.21.4 / 1.21.8 / 1.21.10 / 1.21.11 | ✅ each full round (1.21.3 / 1.21.4 / 1.21.8 via a retry round) | `—` (**the bridge ships no Quilt artifact** ⇒ the bridge route is structurally unavailable on Quilt, not "untested") | real machine; **no javac compile verification for the whole Quilt family** (no quilt yarn-remapped module jars on this machine) |
| Quilt | 1.18.2 / 1.19.4 | ✅ both versions green (2026-10-04, each 15/15) | `—` | real machine (does not impersonate compile verification) |
| Forge | 1.20.1 | ✅ full round (18/18 `ok:true`) | `—` (BlackBoxPro has no forge artifact at or above 1.20.1) | real machine |
| Forge | 1.20.4 | ✅ full round (after fixing two real defects: the FML 49 dev merged-block issue + the Forge 49 loot ISE; round 2: 17/17) | `—` | real machine |
| Forge | 1.21.1 | ⚠️ **draft version, no rule tree** (only `AGENTS.md` + `pack.meta.json`, no `.cursor/rules/`; session returns `PACK_NOT_FOUND`, `list_forge_versions` omits it) ⇒ no instance | `—` | `—` |
| Forge | 1.13.2 / 1.14.4 / 1.15.2 / 1.16.5 / 1.17.1 / 1.18.2 / 1.19.4 | ✅ seven versions all green (2026-10-04, each 15/15; all via `gradlew runClient`) | `—` | real machine + 9/9 COMPILE_OK against real artifacts (2026-10-03); the seven rewrite tables **all differ**; `newworld` implemented only on 1.19.4 |
| Forge | **1.12.2** | ✅ full round (2026-10-04, 14/14 steps) | ✅ **village full round (2026-10-04, bridge route, third-party release 2.2.4)**: self-contained jar ⇒ **KFF not needed** (opposite of the 1.21.x line); `newworld` is fail-closed here, so the world can only come from the bridge's `create_world` | real machine + JDK 8 compile against real artifacts (tier 52); **this repo's own bridge template has never run on a real machine** — compile-level evidence only (see criterion 8) |
| LiteLoader | **1.12.2 (hybrid)** | ✅ full round (2026-10-04, 16/16 steps); ticking goes only through the project's own `LiteMod implements Tickable` forwarding (the Forge `ClientTickEvent` subscription is removed — **no forwarding = never ticks = budget exhausted = red**) | `—` (no LiteLoader bridge artifact) | real machine + tier 53 compile verification; **the artifact carries zero `com.mumfrey.*` dependencies** |
| NeoForge | 1.20.4 / 1.20.6 / 1.21.1 | ✅ each full round (1.20.4: 18/18; 1.20.6 / 1.21.1 = first run on the 1206+ table, via a retry round) | `—` (**1.21.1 unavailable**: the released jar is not a mod jar) | real machine |
| NeoForge | 1.20.1 | ⚠️ no instance (this version's scaffold carries no build plugin, still under study) | `—` | `—` |
| NeoForge | **1.21.11** | ⚠️ no instance (the bridge route does pass, see the next column) | ✅ **village full round (2026-10-02)**: bridge mod + `kotlinforforge-*-all.jar` into `run/mods` → `join_world` → `locate` → arrive and land → block / entity evidence + screenshot | real machine (bridge) |
| NeoForge | 1.21.3 / 1.21.5 / 1.21.8 / 1.21.10 | ⚠️ no instance (**rule trees are complete**: 11 rules `00–10` + `data/neoforge_<ver>` corpus + working `search_neoforge_docs`; "no instance" means the client was never launched, not that the version is missing) | `—` | `—` |
| NeoForge | **26.1 / 26.1.1 / 26.1.2 / 26.2 / 26.3** | ✅ five versions, each a full round (2026-10-03, sharing `apply26xxShared` with fabric 26.x, **all green on round 1**) | `—` (no 26.x bridge artifact) | real machine; prerequisites in criterion 6 |

**Verified boundaries — the eight criteria that change a decision** (per-version readings, the evidence-gathering process and the reversals are in ledger T2 / T3 / T4; the ledger is authoritative for details):

1. **The bridge's `/status.ready` is not trustworthy** (measured 2026-10-02): it reports `ready:true` even at the main menu ⇒ to decide "am I in the world", look only at `query_player_state` (success with `data` = in; `ok:false` + `"Player not available"` = out). **One timeout must not be read as "not in the world"** — that misread triggers a full world reload, which on a slow disk took ~28 minutes and never came back.
2. **The CLI envelope is `{success, tool, result:{…}}`**: always unwrap `result` before reading fields (`st.ok` is permanently `undefined`; `ready` sits at `result.ready`). If a driver script's CLI path contains non-ASCII directory names, **build it with `String.fromCharCode`** — file encoding turning it into U+FFFD makes every `node <path>` fail with MODULE_NOT_FOUND, which looks like "the CLI regressed".
3. **`scan` samples blocks only in a thin layer from −4 to +8 blocks around the player's feet** (default `stride=4`): villages are on the ground ⇒ the plan must put **`land max=<n>`** (waits for `isOnGround`) between `goto` and `scan`; scanning the ground while hovering **always yields 0 hits**. A `land` timeout (chunks missing, the character keeps falling) is judged red — that is a **fault signal, not a false red**.
4. **A `cmd` step overwrites "the most recent game message"** (the driver keeps exactly one `lastGameMessage`): `goto parsed` takes coordinates from the latest `/locate` receipt ⇒ inserting **any** `cmd` between `cmd locate …` and `goto parsed` (`forceload`, `time set day`) makes the parsing wait until timeout (`goto_parse_failed`). **Fix: put all such `cmd` steps before `cmd locate`.**
5. **Clients only see entities within the tracking range (≈48 blocks)** ⇒ an `await entity_nearby` with `type` while the target is far away **correctly** times out (`PLAYTEST_TIMEOUT` + `typeCount:0`); that is not `type` being dropped. Block evidence is not subject to this limit.
6. **Prerequisites for the no-bridge driver on 26.x**: the project must ship fabric-api (**`implementation`, not `modImplementation`**; 26.1 / 26.1.1 / 26.1.2 share `0.155.3+26.1.2`, 26.2 uses `0.161.0+26.2`, 26.3 uses `0.161.0+26.3`); `run/options.txt` needs `onboardAccessibility:false` + `pauseOnLostFocus:false` (the first-run accessibility onboarding screen blocks quickPlay — see ledger T2). **26.2 / 26.3 need ModDevGradle ≥ 2.0.148** (the 2.0.144 pinned by this repo's scaffold always fails at `recompile` on those two). Artifact anchors: `26.1.2 → 26.1.2.114` and `26.2 → 26.2.0.88` are releases, while **`26.1`, `26.1.1`, `26.3` are beta-only upstream**.
7. **KotlinForForge for the NeoForge bridge must be the `-all.jar` from Modrinth** (slug `kotlin-for-forge`, note: not `kotlinforforge`): the two maven coordinates are byte-identical and **neither is a mod jar** (only `META-INF/jarjar/*.jar` inside, no `services/` language loader) ⇒ installing it makes FML refuse to start (`Missing language loader kotlinforforge`).
8. **The "minimal bridge mod" entry for legacy platforms (root `AGENTS.md`'s verified-boundaries paragraph points here)**: `generate_playtest_driver driverMode=external_bridge` bundles the `playtest/bridge/**` self-built minimal bridge template when `(platform,version)` is in `BRIDGE_MOD_TARGETS` (**9 targets** = `forge {1.7.10, 1.8.9, 1.9.4, 1.10.2, 1.11.2, 1.12.2}` + `rift {1.13, 1.13.2}` + `modloader 1.6.4`); generator = `mcp-server/src/generators/playtest-bridge-mod.ts`, **not** part of `PLAYTEST_VERIFIED_TIER` (not bundled for `temporary_client_tick_driver`, so it is isolated from the driver chain). **⚠️ The capability ceiling is "command level" — it cannot replace a driver**: the bridge sends **chat packets**, not key input ⇒ reading state (position / health / blocks / inventory / entity list / current screen / screenshot) and command-level manipulation (`/tp`, `/setblock`) work, subject to the instance's op / cheats settings, but **physical player paths cannot be tested** (walking, jumping, mining duration, collision) and **GUI clicks are unavailable**. **10 actions** (names and `params` keys such as `itemId` **follow `probe()` in the tool source `src/playtest-bridge/index.ts`**) — exactly covering the 5 conditions of `playtest_bridge await`; **unavailable actions fail closed per version** (chat on `1.7.10`, `use_item` on `1.9.4–1.12.2`, chat + `use_item` on rift, everything on modloader). **Verification strength splits in two**: `1.12.2` = JDK 8 `javac` against a real artifact (that compile caught `Item.getUnlocalizedName()` being really named `getTranslationKey()` in the stable_39 jar — **the javadoc disagrees with the real artifact**); **`1.7.10–1.11.2` have javadoc provenance only and were never compile-verified**. rift = a **real template** (every MC-side name has a 1.13.2 MCP snapshot provenance); modloader = a **skeleton** (a skeleton is emitted instead of guessing names). Field names differ per version (player / world fields were renamed between `1.10.2` and `1.11.2`; only `1.12.2` has the "artifact `gameDir` vs javadoc `mcDataDir`" discrepancy) ⇒ per-version readings in ledger T2. Generated sources for all three platforms contain Chinese comments ⇒ compilation **must** pass `-encoding UTF-8`.

### quilt 1.21.11 档的四个硬约束（2026-10-01 实测）
1. **quilt 脚手架都不带 Gradle wrapper**：10 个 quilt 树实测 **0 个** `gradlew.bat`（fabric 树都带）⇒ 需要时从同代 fabric 脚手架借 `gradlew` / `gradlew.bat` / `gradle/wrapper/`。
2. **借 wrapper 要挑版本**：`org.quiltmc.loom:1.15.1` 声明 `org.gradle.plugin.api-version=9.2.0` ⇒ Gradle 8.8 / 8.10 直接 `No matching variant of org.quiltmc:loom:1.15.1`；实测 **Gradle 9.5.1** 可用（本机 `.gradle/wrapper/dists/gradle-9.5.1-bin` 已缓存，开箱即用；本机 `gradle-9.2.1-bin` 缓存是 0 MB 半成品，别信它的目录名）。
3. **QSL 没有 1.21.11 版本**：`https://maven.quiltmc.org/repository/release/org/quiltmc/qsl/maven-metadata.xml` 的 `<release>` / `<latest>` 至今 = **`10.0.0-alpha.5+1.21.1`**（匹配 1.21.11 的版本 **0 个**）⇒ 别在 1.21.11 档写"QSL 按模块引入"的教程。
4. **quilt-loader 0.31.0-beta.4 已删 `org.quiltmc.loader.api.entrypoint.ModInitializer`**：该 jar 的 `org/quiltmc/loader/api/entrypoint/` 只剩 `EntrypointContainer` / `EntrypointException` / `EntrypointUtil` / `GameEntrypoint` / `PreLaunchEntrypoint`；`net.fabricmc.api.ModInitializer`（`void onInitialize()`，标 `@Deprecated`，注释写着"Please migrate to using QSL entrypoints, or use your own mixins"）在。⇒ 本仓 quilt 脚手架那两行（`import org.quiltmc.loader.api.entrypoint.ModInitializer` ＋ `onInitialize(ModContainer)`）**编译不过**（实测 `找不到符号: 类 ModInitializer`）。**本轮通关写法**：工程改用 `fabric.mod.json` 的 `entrypoints.main` / `entrypoints.client` ＋ `net.fabricmc.api.*`（quilt-loader 的 Fabric 兼容层负责派发），并加 **dev-only** `net.fabricmc.fabric-api:fabric-api:0.141.6+1.21.11`（driver 的 tick/chat 钩子要用它）；测完按 `REVERT.md` 一并撤除。**【本仓现状更正，2026-10-05 实扫】**：`quilt/<ver>/scaffold` 的 **10 档 `ExampleMod.java` 现已全部 `import net.fabricmc.api.ModInitializer`**（逐档按 import 实扫，不是看注释里的旧名），各档 `00-project-setup.mdc` 与 `knowledge/common/qsl-verified.md` 也已改成「用 Fabric 兼容接口 ＋ ⚠️ 原生 `org.quiltmc.loader.api.entrypoint.ModInitializer` 0.31 起已删」⇒ **脚手架这处已修**，本条前半段的「编译不过」留档为**当时**的状态。

## 最小复现路径（三路线：A/B/C 三档 + D 意图会话，2026-09-30～10-01 本机实测走通；命令按"干净 clone"写，不含任何本机私有路径）

> 目标：**从零把一个档跑到"AI 在游戏里自己玩 + 有断言 + 有截图 + 有证据"**。A/B/C 各 ~7 步；先跑 A（1.20.1，最快），再跑 B（1.21.1，要拉资源）；**D 是意图会话**（LLM 实时下意图，前置同 C 的已验证档，2026-10-01 已跑通）——逐步教程的"人话版"见仓库根 `README.md`「后半 loop 教程」。
> 实现侧的改动清单另见下文「最小补法」一节；本节的每个坑都对应上文坑位编号。

### 共同前置（两档都要）
1. **JDK**：1.20.1 线用 **JDK 17**；1.21.x 线用 **JDK 21**（`JAVA_HOME` 指到对应版本，Gradle wrapper 在库里）。
2. **授权（三通道之一，缺一不可）**：`MC_SKILL_PLAYTEST_ALLOW=1` ＋ `MC_SKILL_PLAYTEST_ROOT=<绝对路径>`（该根之下才允许建工程 / 写证据）。
3. **MCP 侧**：`cd mcp-server && npm ci && npm run build`（`dist/` 是构建产物、不入库；`get_server_status.buildStatus` 会在 src 比 dist 新时提示）。

### A. fabric 1.20.1（无桥路线；最快，实测驱动整轮 17/17 `ok:true`）
1. **建工程**：把 `fabric/1.20.1/scaffold` 整个拷到 `<ROOT>/fabric-1.20.1`（**工程目录即游戏根**：`run/` 就是 gameDir，不必改 runDir DSL）。
2. **钉值**：`gradle.properties` 的 `loader_version` = 发布下限（**不动**）；要加 Fabric Language Kotlin 就在**文件末尾**追加 `loader_version_dev=0.16.9`（FLK 1.13.4 地板；取 0.19.5 则支持最新的 1.14.1）——`build.gradle` 的 fabric-loader 行已写成"有 dev 用 dev、没 dev 用发布值"。
3. **（可选）装库**：把 `fabric-language-kotlin-<ver>.jar` 放进 `<ROOT>/fabric-1.20.1/run/mods/`。
4. **关失焦暂停（必做，坑位 22）**：`<ROOT>/fabric-1.20.1/run/options.txt` 写 `pauseOnLostFocus:false`（**强杀进程时 MC 不会自己写这份文件，得手建**；只有这一行也能跑）。
5. **生成驱动**：`generate_playtest_driver{platform:"fabric", version:"1.20.1", driverMode:"temporary_client_tick_driver", enterWorld:"playtest_demo", budgetTicks:30000, evidenceDir:"<绝对路径>", plan:[…]}` ⇒ 把产出的 `PlaytestQaDriver.java` 放进 `src/main/java/<pkg>/playtest/`，并在客户端入口（`*Client.java` 的 `onInitializeClient`）加一行 `PlaytestQaDriver.register();`。
6. **世界**：`<ROOT>/fabric-1.20.1/run/saves/playtest_demo` 必须**已有** `level.dat`（本档无造世界钩子；最省法见 B-3，同版本世界可跨加载器复制）＋ `allowCommands=1`（否则 `cmd` 类步骤全被判 `Unknown or incomplete command`）。
7. **跑与判读**：`gradlew build` ⇒ `gradlew runClient`；读数看 `<evidenceDir>/qa.log`（中文原文）+ `state.json` + `exit-code.txt`（0/1），截图在 `<ROOT>/fabric-1.20.1/run/screenshots/`；汇总用 `inspect_playtest_evidence{evidenceDir, screenshotsDir:"<…>/run/screenshots"}`。测完按 `playtest/REVERT.md` 删驱动与调用行。

### B. forge 1.20.1（无桥路线；**同时覆盖 neoforge 1.20.1**——兼容层别名，见下节）
1. **建工程**：`download_official_mdk{platform:"forge", minecraftVersion:"1.20.1"}`（或直接用 `forge/1.20.1/scaffold`）。
2. **钉值**：同 A-2（`loader_version_dev=0.16.9`）。
3. **世界供给（本档的关键差异）**：用**同版本 vanilla 服务端**造一次世界 —— 下载 1.20.1 `server.jar`（45.6MB，sha256 `3AF73A9D…79E0`）→ `eula=true` + `server.properties` 写 `level-name=playtest_demo`/`gamemode=creative`/`online-mode=false` → 起服到 `Done (…)` 后发 `stop` → 把生成的 `playtest_demo/` 复制进 `<ROOT>/forge-1.20.1/run/saves/`。**并把 `allowCommands` 改 1**：`level.dat` 是 gzip 的 NBT，按"名字前 3 字节是 tag 类型、前 2 字节是长度"定位 `allowCommands`，把载荷字节 0→1（等长改写）；**改完先确认没有客户端持有该世界**，否则旧客户端退出时会把值写回 0。
4. **关失焦暂停（必做）**：同 A-4。
5. **生成驱动**：`generate_playtest_driver{platform:"forge", version:"1.20.1", …}`（计划里 `newworld name=playtest_demo` 可以留着 —— `level.dat` 在时会**自动跳过**；`enterWorld:"playtest_demo"` 走自动进世界）。
6. **跑与判读**：同 A-7（证据/截图路径换成 forge 工程）。
7. **最小断言组合**（两档通用，实测有效）：`assert moved`（真游玩：按前键 + 最小水平位移）→ `cmd locate structure minecraft:village_plains` → `goto parsed tol=24 fly=1 max=9000`（驱动内建**巡航高度 140 + 防卡抬升 + 到位落地**）→ `scan radius=160 blocks=…` → `assert scan_blocks` → `shot` ⇒ 结尾 `[QA] DONE`、`exit-code=0`。

### C. fabric 1.21.1（**桥进世界 + driver 驱动**；2026-09-30 实测 17/17）
与 A 的差别只有一处：**该档不要让 driver 自己进世界**（`enterWorld` 留空）——`IntegratedServerLoader.start(...)` 这条在 1.21.1 会把客户端**冻在世界载入里**（详见坑位 25）。改成：
1. 装桥（`BlackBoxPro-fabric-1.21.1-2.2.4.jar`，sha256 `E4CBA8F5…3827`）+ FLK `1.14.1`；起客户端（`runClient`）；
2. `playtest_bridge status` 确认 `platform=fabric`、`ready`、`actions`（该档实测 **114**）；用 `execute create_world`（或 `join_world`）把客户端送进世界 —— 建世界要几十秒，**响应超时 ≠ 失败**（实测 `BRIDGE_UNREACHABLE` 之后世界里其实已经建好了）；
3. driver 的"需要世界"步骤会自动等世界 ⇒ 之后按 A 的第 7 步跑（实测读数：`assert moved PASS delta=27.13` → `goto unstick` 自救一次 → `arrived dist=23.57` → `scan 9 村民 / 44 方块` → `assert scan_blocks PASS` → 两截图 → `[QA] DONE`）。


**C-2. 纯桥路线（全程 `playtest_bridge` 驱动，无进程内 driver）—— 2026-10-02 `fabric-1.21.1` 整轮通过**：
不装 driver，全部动作走桥：`status`（判就绪）→ `query_player_state`（判在不在世界；`ready` 不可信，见坑 35）→ `chat_command gamemode creative` → `player_abilities flying=true` → `chat_command locate structure minecraft:village_plains` → 轮询 `query_chat_history` 剖坐标 → `chat_command tp @s x 140 z` → 轮询 `query_player_state` 直到到达 → `player_abilities flying=false` → 等 `onGround` → `query_block_state` 网格采样 + `query_nearby_entities` + `screenshot`。
实测读数（`fabric-1.21.1` / 存档 `bridge_demo`）：村庄 `-1280,-1520`、`arrived=true`、`onGround=true`、`y=63`、`biome=plains`、`gameMode=CREATIVE`；方块证据 **`oak_log` + `dirt_path` + `farmland` + `beetroots` + 4×`cobblestone`**；截图 854×480 / 298 KB；判绿 `BRIDGE_VILLAGE_DONE`。证据：`E:\MC_GAME\instances\fabric-1.21.1\evidence-bridge\{verdict.json,bridge-trace.jsonl,calls.jsonl}`。
三个必须避开的坑：① 驱动脚本里的 CLI 路径不能含被写坏的非 ASCII（用 `String.fromCharCode` 拼，坑 31）；② 读字段先解 `result` 信封（坑 35）；③ 坐标采样要自适应——先沿玩家所在列**向下探地面层**（山丘上固定带会全是 air；实测 `fabric-1.21.11` 河谷边站在 y=100.5、采样 y=99–104 全 air）。
### D. in_jvm 意图会话（LLM 实时下意图；2026-10-01 `quilt 1.21.11` 四会话已跑通）
1. **工程/钉值/失焦暂停**：同 A-1～A-4（1.21.11 线用 JDK 21）；进世界按坑位 25/26 的配方 —— 冻结族（`fabric 1.20.4 / 1.21.1 / 1.21.3`）用 vanilla quick play 且 `enterWorld` 留空，1.21.11 线可直接 `enterWorld:"<存档名>"`。
2. **生成驱动**：`generate_playtest_driver{driverMode:"in_jvm_player_agent", platform:"quilt", version:"1.21.11", capabilityProfile:"operator", evidenceDir:"<授权根内绝对路径>", budgetTicks:36000}` ⇒ 与 A 相同的五件产物 ＋ **`playtest/intent-menu.json`**（菜单契约）；默认剧本 = `mark in_jvm:intent-session` ＋ `waitintent max=6000`（守候环）。**非已验证档只出菜单契约 + 结构壳**（不假装能跑）。
3. **装 + 跑**：同 A-5；日志里程碑 `[QA] driver registered` → `[QA] client ready（尚未进世界）—— 剧本开跑` → `[QA] ROUND 1 START（steps=2）`；进世界后第一条 `waitintent` tick 补种 `state.json`（观测面）。
4. **会话循环**（一条意图一轮）：`playtest_intent action=read`（观测面 + `nextSteps`）→ `action=write`（扁平 `{"intent":…, 参数…}`；写侧六段校验，非法在写侧拒）→ driver 消费（`intent.json` → `intent.done.json`）→ 展开原语子计划 → 判唯一一条类型化后置条件 → `intents[]` + `state.json` 刷新 → 回守候；**失败不得自动重试**，按 `nextSteps` 换意图；收尾 `{"intent":"stop"}`（不关游戏）。
5. **验收**：`exit-code=0`；`rounds.jsonl` **每行一条合法 JSON**、`intents[]` 条目形状 `{intent,params,ok,postcondition|failure,detail}`（`ok:true` 只带 `postcondition`、失败带 `failure`）；截图判据带新鲜度 `ageMs`；`inspect_playtest_evidence` 三态 `present`。
6. **本路线专属坑**：邮箱**单槽**（未消费时再写被拒 `MAILBOX_BUSY`，除非 `overwrite=true`）；单次守候 5 min（`waitintent max=6000`）、整轮默认 30 min（`budgetTicks=36000`）；`goto` 无寻路（直线 + `fly` + 巡航 140/防卡；复杂地形超时 ⇒ 换意图）；`structure` 形态需开作弊（`allowCommands=1`）；`block` 形态垂直薄层 `-4..+8`（先落到目标高度附近）；`entity` 只覆盖追踪 ≈48 格；村内扫不到村民先怀疑废弃村；`x=abc` 这类参数判红 `param_not_number`（不静默）。
7. **读数口径**：四会话真机读数见上文「意图空间 · 执行器落地面」（换意图链 / `entity:villager dist=0.62` / `block:hay_block onGround=true` / `ageMs` / `walk_to{x:abc}` 负例）；**去混淆档（fabric 26.1.2）真机链**见坑位 60（`observe`→`walk_to`→`screenshot`→`stop` 五条全绿、`exit-code=0`，含三条会把会话搞红的真坑：`observe` 必给扫描谓词 / `menuPath` 默认查找落空 / `state.json:at` 不是写入时间）；逐步教程见仓库根 `README.md`「后半 loop 教程」。

### 五个"一定会撞"的坑 → 处置（↔ 坑位编号）
| 现象 | 处置 | 坑位 |
|---|---|---|
| 按键位移**恰好 0.00**（驱动照跑） | `<gameDir>/options.txt` 写 `pauseOnLostFocus:false` | 22 |
| 首跑死在 mixin prepare（fabric 1.20.1 / 1.20.4 / 1.21.1） | scaffold 的 `filesMatching` 补 `examplemod.mixins.json`（**已在库修**；老 clone 请自行补或把 json 占位符落成真值） | 23 |
| `:downloadAssets` 整任务失败 / 卡死（无单件重试） | 两端缓存互借；缺版本时按官方 manifest→`assetIndex.id`→index 放位→比大小补件（**三段修法**） | 24 |
| `loadLevel`：`IOException: 另一个程序正在使用此文件` | 起新实例前杀干净残留 JVM（世界锁）；查 `java.exe` 命令行 | 21 |
| `cmd` 类步骤全被判 `Unknown or incomplete command` | 世界 `allowCommands=1`（见 B-3）；且改完别让持锁客户端回写 | 18 + B-3 |
| `goto` 差 200+ 格判红 | 巡航高度/防卡/到位落地（**驱动侧已内建**；仍红就把 `goto … tp=1` 或加大 `max`） | 18–19 |

### 版本钉速查（引用前按官方发布复核）
- **fabric loader**：本仓各档 `loader_version`（发布下限）与可选 `loader_version_dev`（仅 Loom）——要 FLK 就把 dev 提到地板，别抬发布下限。
- **FLK 地板**：`1.13.4+kotlin.2.2.0` → `fabricloader >=0.16.9`；`1.14.1+kotlin.2.4.20` → `>=0.19.5`（**全 MC 线只发一个 jar**）。
- **桥（有桥路线）**：BlackBoxPro `v2.2.4-dev` 有预编译件的组合 = fabric/neoforge **1.21.11 + 1.21.1**、forge **1.12.2**；其余组合走本节的无桥路线。

## 意图空间（任务 B 设计定稿 v2，2026-10-01 用户审改）

> 适用：`generate_playtest_driver` 的 `in_jvm_player_agent` 真件（LLM 只选意图，执行确定）。
> 粒度守则：**一条意图 = 3–30 秒内可完成、可断言的状态变迁**。
> **判定/失败语义分两种形态（2026-10-01 与交接验收对齐；原「失败一律 fail-closed 判红」只对脚本形态成立）**：① **邮箱形态**（`waitintent`，LLM 逐条下发）——后置条件失败**不改会话状态**，记进 `intents[]` / `intentLog`（`ok:false`）后继续守候下一条；**失败不得自动重试**，只许按菜单 `fallback` 换意图（`playtest_intent read` 落成 `nextSteps`）。只有**协议违规**（禁列 / 不在菜单 / 档位不符）与**预算耗尽**才判红停轮。② **脚本形态**（外层 `plan` 里的 `intent <name> k=v` 步骤）——失败**判红停轮**（fail-closed）。两种形态都绝不静默放行。
> 预算列为**单意图 tick 上限**（超限判红），全局预算仍由驱动的 `budgetTicks`（tick + 意图数 + 总时长）兜底。
> 幂等列里的「一次性」= 重试会重复消耗方块/触发副作用 ⇒ 失败后**不得自动重试**，只许换意图。

| 意图 | 参数 | 前置 | 类型化后置条件（只判这一条，fail-closed） | 危险级 | 预算(tick) | 幂等 | 失败 → 建议替代意图 |
|---|---|---|---|---|---|---|---|
| `walk_to` | `x,z,tol=3`（默认 3–4，目标里显式给）,`max=1200` | 有世界 + 玩家 | 水平距离 ≤ tol **∧** 移动量 ≥ (起点→目标距离 − tol)（后半条防「本来就在那」假绿） | 低 | 1200 | 可重试 | `find_and_goto{fly=1}` ／ `look_at{target}` 换向后重试 |
| `look_at` | `{yaw,pitch}` 或 `{target=pos\|block\|entity,tol=2}` | 有玩家；`target` 形态需目标可解析 | `{yaw,pitch}` 形态 = 两轴误差 ≤ 2°（绝对值设置 ⇒ 几乎必成、信息量低）；`{target}` 形态 = 目标可解析 **∧** 朝向到目标的角误差 ≤ tol **∧** 目标在视距内(≤128) | 低 | 60 | 可重试 | `observe{radius}` 确认目标是否存在 |
| `find_and_goto` | `what=structure\|block\|entity`,`id`,`radius`,`tol=24`,`fly=1`,`max=9000` | 有世界；`structure` 形态需**该世界开作弊**（单机 = `level.dat.allowCommands=1`；服务端 = op。没开时服务器回 `Unknown or incomplete command` ⇒ fail-closed 判红）；`block`/`entity` 形态**无需 op** | 按形态三选一：`structure` → 到达解析坐标 tol 内（复用 `goto parsed` 的 arrived 判定，kind=`reached_parsed_tol`）；`block` → 最近命中 ∧ 到位 ∧ onGround ∧ 目标位仍是该方块（kind=`block_found_and_reached`）；`entity` → 最近命中 ∧ 到位（kind=`entity_found_and_reached`）——**三形态落地状态见下** | 中（structure 需作弊） | 9000（实测 2000+ 格飞掠 ≈90 s） | 可重试（每轮重新解析最近目标） | `tp{x,z}`（仅 op/creative）／ `look_at{target}` + 重试 |
| `mine` | `blockId`,`count=1`,`radius`,`pos`? | 有世界；**目标选择 = 最近匹配优先且限 radius**；**执行前快照**（同 id 命中数，scan 计数） | ① `block_at(目标pos) != blockId`（**单点**）**∧** ② 同 id 命中数较执行前**减少 count**（**集合**，scan 计数） | 中 | 600/个 | 一次性 | 找不到目标 → `find_and_goto{block}`；工具缺失 → `inventory{contains}` |
| `place` | `blockId`,`pos` | 背包含该方块 **∧** 目标位置可替换（空气/水） | `block_at(pos) == blockId` | 中 | 200 | 一次性 | 没方块 → `inventory{contains:id}`；位置不可替换 → `stop` |
| `interact` | `target`,`pos`,**`expect=screen_present:Class\|entity_gone:id\|block_changed:pos,id`（必填）** | 目标在范围内 | **只判 expect 指的那一条**（必填 ⇒ 无「什么都没发生也算过」的松口） | 中 | 200 | 一次性 | `observe{radius}` 看目标当前状态后换意图 |
| `open_gui` | `how=inventory`（自定 GUI 名 ⇒ **待实现**） | 有世界 | `screen_present` **∧** `clicked=true` **∧** `closed=true`（与 `state.json` 的 `gui.{opened,class,clicked,closed}` 字字对应） | 低 | 100 | 可重试 | `screenshot{testId}` 取证后 `stop`／换 `how` |
| `inventory` | `slot=n` **或** `contains:id`（**二选一必填**，都不给 = 无意义断言） | 有世界 | 断言成立（slot 的 `itemId` 匹配 / contains 命中） | 低 | 60 | 可重试 | `screenshot{testId}` 取证，交 LLM 换意图 |
| `observe` | `radius`,`entities`,`blocks` | 有世界 | 结果写进证据 `scan.entities` / `scan.blocks`（**类型化读数**）；既是 LLM 的感知入口，也是 `find_and_goto{block\|entity}` 的实现底座（复用现有 `scan`） | 低 | 60 | 可重试 | 缩小 `radius` 重试 |
| `screenshot` | `testId` | 有世界 | 文件落在 `<gameDir>/screenshots` **∧** >0 B（**大小门只防空文件**；视觉判据另列，标「待选」= 像素非单调检查） | 低 | 60 | 可重试 | 无（本身是取证手段） |
| `wait` | `ticks` 或 `until=chunk\|daylight` | `until` 形态需有世界 | 经过指定 tick ／ 条件成立（区块就绪 / 白天） | 低 | ticks+60 | 可重试 | `stop` |
| `tp` | `x,z,tol=4` | 有世界 + **仅 `capabilityProfile=operator/creative` 列出；`strict_survival` 禁列** | 到达 x,z tol 内（dist ≤ tol） | 中（作弊类） | 200 | 可重试 | `find_and_goto` |
| `stop` | — | — | 驱动器停接新轮（**不关游戏**，与长驻热重载设计一致） | 低 | 0 | — | — |

**`find_and_goto` 三形态的落地状态（以现有 driver 代码为准，2026-10-01 实装 + 真机核）**：三形态**均已接线**（`structure` → `goto parsed`；`block` / `entity` → `scan` **最近命中** → `goto nearest` → `land`），未命中一律 `failIntent(goto_target_missing)` 判红不静默。
- `structure` → **已实现**：`cmd locate structure …` → `goto parsed`（解析聊天回执坐标）。前置 = 该世界开作弊（单机 `level.dat.allowCommands=1` / 服务端 op）。真机正例（quilt 1.21.11 两会话各一次）：`village_plains` `arrived=true dist=23.38 tol=24`。
- `block` → **已实现**：`scan blocks=` → **最近命中**（已由「扫描序 `first`」改为最近优先）→ `goto nearest` → 到位落地。实测 miss 路径：`diamond_ore radius=48` → `goto_target_missing` 判红 → nextSteps 给替代；正例（村 #2，2026-10-01）：`hay_block radius=48` → `block_found_and_reached`（`found=true` / `onGround=true` / `dist=22.73`）。已知限制：垂直采样只有 `-4..+8` 薄层（要先落到目标方块高度附近）；`stride` 默认粗采，小目标（按钮/告示牌）可能漏。
- `entity` → **已实现**：`scan entities=` → 最近命中（客户端实体只在**追踪范围 ≈48 格**内可见；`radius>48` 会打提示）→ `goto nearest`。实测 miss 路径：`ender_dragon` 判红；`villager` 首次 miss 属**废弃村**所致（出生点旁村 #1 到达后 `radius=48` 空扫、无村民无钟），`tp` 到 3126 格外的村 #2 后命中，正例 `entity_found_and_reached`（`found=true` / `dist=0.62`）。⇒ 村内扫不到村民**先怀疑废弃村**，换个村再扫，别把 miss 读成「实体形态不可用」。边角：扫 `minecraft:player` 会**把自己数进去**（循环未排除本地玩家，未修）。
- **三形态共通（已落地）**：命中坐标落 **`state.json` 结构化字段** —— `scan.nearest{found,id,x,y,z}` 与 `goto{x,z,arrived,arrivedDist}`；缺命中时 `goto_target_missing` 的 detail 带「先 scan entities= / blocks=」提示（LLM 可直接据此换意图）。

**执行器落地面（v1 实况，2026-10-01 实装 + `quilt 1.21.11` 三会话真机核）**：
- **已实现意图**（有 `name.equals` 分支）：`walk_to` / `look_at`(yaw|target) / `find_and_goto`(structure|block|entity) / `observe` / `open_gui` / `inventory` / `screenshot` / `wait`(ticks) / `tp`(op/creative) / `stop`；**`mine` / `place` / `interact` 不在 v1**：命中即 `intent 未实现（v1 白名单外）` 判红（不静默）；`wait until=` 同属未实现（`wait_until_unimplemented` fail-closed）。
- **失败语义（邮箱 = 记数据续守候；脚本 = 判红停轮）**：步级失败（goto/land/assert/gui 失败、参数缺、形态不满足、单意图预算耗尽）统一走 `failIntent` —— **邮箱形态** = 记 `intentLog{ok:false}` + 刷新观测 + **继续守候下一条**（会话不死，「选错→判红→换意图→成功」链的底座）；**脚本形态**（`intent` 作为剧本步骤）= `finish(false)` 判红停轮。协议违规（禁列/不在菜单/档位不符）在**写入侧**就被 `playtest_intent` 拒（工具错误码），不进执行器。
- **邮箱协议**：写 `<evidenceDir>/intent.json`（扁平 JSON `{"intent":…, 参数…}`）→ 驱动消费后**改名** `intent.done.json`；`stop` = 收尾（写 rounds + exit-code，**不关游戏**）。写侧六段校验：confirmed → 禁列 → 菜单（13 意图）→ 参数白名单 → 必填 → 邮箱占用（`MAILBOX_BUSY` / `overwrite`）。参数键白名单必须覆盖菜单声明的全集（实测踩过：`observe` 的 `blocks`/`entities` 缺键被静默滤掉 ⇒ 误判「空扫无判据」；现按菜单驱动对账）。
- **证据面**：`rounds.jsonl` **每行一条合法 JSON** —— intentLog 条目**不得**用换行拼接（实测踩过：`"," + nl()` 会把一行拆成多行、判读器整行解析挂）；条目 = `{intent,params,ok,postcondition|failure,detail}`（2026-10-01 质量批拆字段：`ok:true` ⇒ `postcondition` 非空且 `failure` 空；`ok:false` ⇒ 二者恰一非空 —— 判过后置条件没过 = `postcondition` 非空；步级失败 = `failure` 非空，如 `goto_timeout` / `param_not_number`。失败原因**不再挤占** `postcondition`；`state.json.lastIntent` 同形状）。所有进证据的字符串过统一 `jsonEsc`（`\` `"` `\n` `\r` `\t` —— 不转 `\n` 会把 JSONL 一行劈成两半）；邮箱读取用容错解码（`readAllBytes`，非 UTF-8 的 GBK/BOM 变体不再 `MalformedInputException` 断协议，实测 GBK 字节邮箱被正常消费）。截图后置条件带**新鲜度**：只认本条意图起点后落盘的新图（`newestShotMillis` 助手 + shot 步等落盘 ≤60 tick + 判据 `newest ≥ intentStartMillis − 1500`，detail 落 `ageMs`；实测踩过：目录里有 3 小时旧图也会 PASS。真机 `ageMs` 读数为小负值属时钟抖动，按 `-?\d+` 读）。
- **观测契约的刷新三时刻**：会话起步 / 进世界**晚补种**（起步可能早于世界载入，坐标恒 0）/ **每条意图跑完（成败都刷）** —— 缺任一时刻 LLM 会读到陈旧坐标。
- **已验证档**：真执行器覆盖 = `PLAYTEST_VERIFIED_TIER`（`mcp-server/src/generators/playtest-driver.ts`，**唯一真源、随逐档 javap 取证扩面——正文与本节都不数档，逐版本清单直接读该数组**；`generate_playtest_driver` 两条结构壳 warning 也按该数组现算）。**26.x 十档（`fabric` / `neoforge` × `26.1`/`26.1.1`/`26.1.2`/`26.2`/`26.3`）在表内**、出真 driver（26.1+ 官方 jar 已是 Mojang 名、免 remap），表外档才是结构壳。真机读数（as-of 2026-10-01）：会话 1 八意图 —— diamond miss FAIL → 村庄结构 PASS（换意图链）/ `walk_to` 复杂地形 `goto_timeout`（还差 8.31 格，v1 goto 无寻路，nextSteps 给 `find_and_goto{fly=1}`）/ 两张新图 `ageMs=-126/-542`；会话 2 观察反应链八意图 —— `observe{entities}` 空命中判红（参数形态真机走通）/ `ender_dragon`+`villager` miss 判红 / 结构形态 PASS / `look_at{yaw}` PASS（dYaw=0.00）/ `wait{ticks}` PASS / 新图 `ageMs=-1239`；**会话 3（村中寻人，`entity`/`block` 正例补取）** 九意图全 PASS —— 村 #1 到达后 `observe{entities:villager,…}` 空扫（**废弃村**）→ `tp` 3126 格（dist=0.71）→ 村 #2 结构 PASS（dist=22.44）→ `observe` 命中 → `find_and_goto{entity:villager}` PASS（`found=true dist=0.62`）→ `find_and_goto{block:hay_block}` PASS（`onGround=true dist=22.73`）→ 新图 `ageMs=-911` → `stop`；**会话 4（质量批复验：负例 + 证据形状 + GBK 邮箱）** 五意图 —— `walk_to{x:abc}` **FAIL**（`failure=param_not_number`，旧版会静默塌成当前位置判 PASS）→ GBK 字节邮箱 `wait` **被正常消费** → 合法 `walk_to` PASS → `screenshot` PASS（`ageMs=-1870`）→ `stop`；证据双类形状（成功带 `postcondition` / 失败带 `failure`）与 `rounds.jsonl` 单行全验，`exit-code=0`；四会话 `exit-code=0` 且 `rounds.jsonl` 单行可 parse。
- **v1 已知限制**：`goto` 是直线行走 + `fly` 选项，**无寻路** —— 复杂地形可能 1200 tick 超时判红（上面 `walk_to` 实测即此形），靠 nextSteps 换意图兜底；`walk_to` 的「移动量 ≥ 起点→目标距离 − tol」防假绿照旧。

**禁列（不提供）**：`kill` / `tnt` / `fill` 等破坏性动作；`strict_survival` 下不列出 `tp` 与任何 creative-only 意图。

**每轮喂给 LLM 的观测契约（与意图表同等重要；输入封闭 ⇒ 可复现）**：
`player{pos,yaw,pitch,health,food,gameMode,selectedSlot,mainHand}` ＋ `inventory`（摘要 + 命中）＋ **最近一次 `scan`** ＋ **上一步** `{intent,ok,postcondition,detail}` ＋ **剩余预算** ＋ **可用意图列表（按 capabilityProfile 过滤）**。

**实现次序（任务 B）**：⑴ 本表 → ⑵ Java 意图执行器（`intent` 步骤族，复用 `move/goto/scan/gui/shot/assert` 原语；每个意图 = `preflight → 执行 → 后置条件判定 → 写证据`）→ ⑶ `playtest_intent` 工具 + 文件邮箱（`state.json` 观测段 / `intent-menu.json` / `intent.json`，与 `plan.txt` 同形态）→ ⑷ 白名单 + 预算（本表预算列即落点）+ 危险动作禁列 → ⑸ 真机验证（`operator` 档跑「找房子 / 清地 / 试 GUI」+ 一条「选错→判红→换意图」回灌链）→ opt-in 门（默认跳过）。

## 平台降级矩阵（全平台口径）

| 平台档 | 驱动面 | 观察面 | 口径 |
|--------|--------|--------|------|
| 现代 Java：Forge 1.17.1+ / NeoForge / Fabric / Quilt | **桥路线（主）**：装 BlackBoxPro 对应端即可，无需驱动代码（预编译件只覆盖 fabric/neoforge 1.21.11+1.21.1、forge 1.12.2）；**driver 路线（备用）**：Fabric 侧 tick 钩子本仓①级出处 = `data/fabric_1.21.11/reference/1.21.11/src/client/java/com/example/docs/keymapping/ExampleModKeyMappingsClient.java:35`（`ClientTickEvents.END_CLIENT_TICK.register(client -> …)`）；**fabric/quilt 1.21.11 档已签名实证 + 真机跑通**；Forge/Neo 等价钩子未核实 | 桥：截图 + query 响应 + calls.jsonl；driver：framebuffer 截图 + `state.json` + `qa.log` + `exit-code.txt` | 主路线 = 桥（有预编译件时）；无桥档走 driver（覆盖 = `PLAYTEST_VERIFIED_TIER` 现读，**含 26.x 十档与 1.14.4–1.21.11 各档**；表外档待取证） |
| **Quilt（全档）** | **只能走 driver**：BlackBoxPro 源码 `mod/` 只有 `fabric` + `neoforge`（+ 1.12.2 的 `forge`），grep `quilt` **0 命中**；发布件 10 个无 quilt 件；上游 README 自述五平台不含 Quilt ⇒ **桥在 quilt 上结构不可用**（不是"未测"） | 同上一行的 driver 面 | **结构性降级**：quilt 档一律无桥。本仓 quilt 10 档的村庄整轮已由 driver 跑绿（1.21.11 为签名实证档） |
| **NeoForge 1.21.11** | **桥路线 ✅ 真机跑通（2026-10-02）**：桥件 + `kotlinforforge-6.3.0-all.jar` 进 `run/mods`（**必须带语言加载器**，见坑位 40）；进世界用桥的 `join_world`（坑位 39；该档 quickPlay 无效，坑位 41） | 截图 + query 响应 + `calls.jsonl` + `join-trace.jsonl`；证据落 `E:\MC_GAME\instances\neoforge-1.21.11\evidence-bridge\` | 村庄整轮 `BRIDGE_VILLAGE_DONE`（`groundY=97`，struct 2 / path 2 / block 4，村民 1） |
| **NeoForge 1.21.1** | **桥不可用**：发布件 `BlackBoxPro-neoforge-1.21.1-2.2.4.jar` 实测**不含** `neoforge.mods.toml` / `mixins.json`（不是 mod jar，见坑位 44） ⇒ 该档桥覆盖待上游重修，先走 driver | driver 面 | 降级：桥缺件 |
| 老加载器：LiteLoader 1.12.2 / Rift 1.13.2 / ModLoader 1.6.4 | 无现代 tick 钩子面（未核实）；**禁止照搬现代 driver** | 日志 + 用户手动截图 | **降级**：用户操作 + 日志断言；driver 形态留 TODO(未核实) |
| 基岩 Add-On | 无 Java driver；GameTest 框架 + Script API（另体系） | 行为包自检 + 手动 | **降级**：不塞进同一 driver |
| 服务端插件（Bukkit/Paper，非本仓主线） | 黑盒桥（BlackBoxPro 形态）或无头 mock（MockBukkit，750★ MIT：API mock，**不跑 tick/世界**） | 服务端日志 +（需真实客户端时）截图 | 独立面 |

## 受控启动治理（方向已由用户裁定；实现随 AGENTS.md「三通道」落）

- 用户**一次性授权**某个 dev 实例路径（复用 `mc-ingame-iterate` 步骤 1–3 的路径确认，见 `templates.ts:94-117`）；授权原文 + realpath + 时间戳记仓外。
- **允许**：启动 / 关闭该实例、写该实例 evidence 目录、读该实例日志、**装第三方桥及其依赖**（记账 来源 URL + 版本 + sha256）。
- **禁止**：进正式实例；把 jar 拷进未授权目录；代用户接受 EULA（仅 `eula.txt` 已 `eula=true` 才运行）。
- 既有铁律按"授权根内例外"处理："不代跑 Gradle"仍适用于未授权工程；沙箱 / 授权实例内可跑。
- 证据：driver 模式 = 截图 + `[QA]` 段 + 状态 json；**桥模式 = 截图 + `calls.jsonl` + query 响应 + 日志**（`wait_until` 不存在，超时语义由调用侧映射）。
- 桥的安全边界（源码级）：**无鉴权 + 0.0.0.0 通配绑定** ⇒ 只在可信网络、短会话；门在调用侧（localhost + 动作白名单 + 授权校验）。

## 最小补法（2026-09-29 起开工）

1. 新工作流 `mc-ingame-playtest`（挂在 `mc-ingame-iterate` 第 3 步之后；不改造现有工作流）。
2. **`playtest_bridge`（首选手脚）**：封装桥 HTTP（`/execute`、`/status`）+ `await` 轮询（条件成立或超时 ⇒ `PLAYTEST_TIMEOUT`）+ `calls.jsonl` 证据；只连 `127.0.0.1`。
3. `generate_playtest_driver`（只吐文本）：默认 `driverMode=external_bridge`（动作序列 + 后置条件 + 证据约定）；**`temporary_client_tick_driver` / `in_jvm_player_agent` 在 `PLAYTEST_VERIFIED_TIER` 列出的档出真代码**（参数 `expectItem` / `expectSlot` / `enterWorld`；产物含 driver + `plan.json` + `REVERT.md` + 无桥 README，已验证档另带 `intent-menu.json`）；**表外档**仅留结构壳（`// TODO(未核实)`，并点名已核实档可作对照但**不得跨版本照抄**）。
4. `inspect_playtest_evidence`：读两种证据布局（driver 自产 / 桥模式），三态 `present|absent|unreadable` 不塌陷。
5. 治理：三通道授权（沙箱 / 授权 dev 实例 / 桥安装）。
**不动**：`mc-build-mod` / `mc-gametest` / `mc-server-multiplayer-test` / `authored/testing-automation` / crash 分诊链。

## 来源台账（引用前按此复核）

| 条目 | 许可 | as-of | 证据形态 |
|------|------|-------|----------|
| grabartley-plugins `automated-qa` | MIT | 2026-09-17 最后推送 | 技能文档全文（第三方案目录页）；未在本机复跑 |
| BlackBoxPro | MIT | 2026-09-29 源码级 | dev-2.0 源码包 + jar 元数据（契约/依赖/绑定/超时/截图实核）；产物 sha256 记仓外 preflight |
| ModPC-MCP-Tool | 无 license | 2026-09-28 API | 官方新闻页 + GitHub API |
| cuspymd/mcp-server-mod | CC0 | 2026-09-28 | 仓库页 |
| chapmanjw 插件 | MIT | 2026-09-28 | 仓库页 |
| mc_aiplayer | MIT | 2026-09-28 API | README |
| mindcraft | MIT | 2026-09-28 API | GitHub API |
| ModCrafting | 未声明 | 2026-09-28 API | API + 三方页（自动测试细节未证实） |
| player.games | 闭源 | 2026-05-17 页注 | 官网自报 |
| MockBukkit | MIT | 2026-09-25 推送 | GitHub API |

## 相关

- `authored/testing-automation`（JUnit / GameTest 选型；本文补它"客户端渲染类无官方自动化框架"之后的那一段）
- 工作流：`mc-ingame-iterate`、`mc-build-mod`、`mc-gametest`、`mc-server-multiplayer-test`
- `authored/crash-reports`

## 不清楚时

- 官方测试框架：`get_workflow_template name=mc-gametest` + 该档 `search_*_docs`（别用本文当 API 规范）
- 候选仓库原文（引用前提是打开核对）：
  - https://github.com/YsGqHY/BlackBoxPro
  - https://github.com/zoyluoblue/mc_aiplayer
  - https://github.com/cuspymd/mcp-server-mod
  - https://github.com/chapmanjw/minecraft-java-fabric-claude-plugin
  - https://github.com/newstarbar/ModCrafting
  - https://github.com/mc-agents
  - https://www.player.games/

## 作业规则的原生细节与取证史（2026-10-09 自根 `AGENTS.md` 并入）

根纲「游玩自测作业规则」只留规范句（要做什么 / 判红 / 撤除纪律）；**为什么这样规定、怎么操作、哪一轮验的**归档在本节。

### 规则生效日期与起因

- 四条作业规则（常驻会话 + 剧本热载 / fail-closed 证据三件 / 关游戏先问用户 / 撤除纪律）**自 2026-09-29 起生效**（原小节标题即写「2026-09-29 起」）。
- 起因：执行面此前「改一次动作就重启一次游戏」，时间大多花在世界加载上；同一批代码改动的验证被拆成多轮，每轮都要重进世界。

### 常驻会话与剧本热载的实现细节

- 无桥 driver（`generate_playtest_driver` 的 `driverMode=temporary_client_tick_driver`）是**长驻解释器**：进世界后守候 `<evidenceDir>/plan.txt`，**文件一变就在同一游戏进程内开新一轮**。
- 每轮开始打日志 `[QA] ROUND n START`；历史轮次记 `<evidenceDir>/rounds.jsonl`（`qa.log` 只含本轮 `[QA]` 段）。
- 判 verdict 必须读 `rounds.jsonl` —— 只看最后一轮的 `qa.log` 会把历史轮误读成「没跑过」。
- 只有两类改动需要重启游戏：① driver 生成物 / 被测 mod 的 **Java 源码**变了（JVM 不能热换类）；② 会话崩了，或世界被 `session.lock` 占住。

### 关游戏的操作细节

- 要关就**精确杀真身 JVM**：命令行特征含 `-Dfabric.dli.config`（按命令行过滤，不要只 `taskkill /IM java.exe`）。
- **别只杀 `gradlew` wrapper**：wrapper 退出后真身客户端还在，残留会占住世界 `session.lock`，下一轮进世界直接报「另一个程序已锁定文件的一部分」。
- 强杀构建/游戏还可能留下 loom 弃主锁 ⇒ 清 `~/.gradle/caches/fabric-loom/*.lock` 才能重建。

### driver / 桥的逐轮取证史

- driver 真代码覆盖 = `PLAYTEST_VERIFIED_TIER`（`mcp-server/src/generators/playtest-driver.ts`）。as-of 2026-10-04 记 **53** 项 = `fabric` 18 / `neoforge` 14 / `quilt` 10 / `forge` 10 / `liteloader` 1；**该字数是当时快照，正文与本档都不作真源 —— 以生成器那张表为准**。
  - `fabric` 含去混淆档 `26.1` / `26.1.1` / `26.1.2` / `26.2` / `26.3`（需 fabric-api）与低版本 `1.14.4` / `1.16.5` / `1.17.1` / `1.18.2` / `1.19.4`；`neoforge` 含去混淆档同五档；`forge` 含早期 8 档 `1.12.2` / `1.13.2` / `1.14.4` / `1.15.2` / `1.16.5` / `1.17.1` / `1.18.2` / `1.19.4`。
  - 逐档改写表都不同：1.12.2 = MCP 命名层**再退一层**（Forge 三包在 `fml.common.*` 旧位置 / 无 `Minecraft.getInstance()` / 无 `mainWindow` / 截图无 Consumer 变体 / `ITextComponent` 无 `getString()` / `Entity.getName()` 返 String / `EntityList.getKey(Entity)` / `capabilities` / `GuiScreen.mouseClicked` 是 **protected+void** ⇒ 点击证明降级走 `PlayerControllerMP.windowClick` 后端）；1.13.2 是 MCP 命名层；1.14.4 / 1.15.2 / 1.16.5 属旧 mojmap 族但字段名各异；1.19.4 仅 `isOnGround` 差一处。
- **验证强度三等**：① 真机跑通 = 26.x 十档（fabric 5 + neoforge 5）；② 真构件编译验证（javap 取证 + `javac` 对**真** jar：JDK 8 腿含 `fabric 1.14.4` / `1.16.5` 与 `forge 1.12.2` / `1.13.2` / `1.14.4` / `1.15.2` / `1.16.5`）——**编译验证 ≠ 真机验证**；③ 替身腿 = `fabric 1.17.1` / `1.18.2`（真 named jar + 两类 FAPI 替身，本机没有这两档的 yarn-remapped 模块件）。
- `liteloader 1.12.2` = hybrid（`liteloader_forge`）档：vanilla/Forge 面与 `forge 1.12.2` 同表，再叠 `applyLiteLoader1122`（**只改 tick 挂接** —— 摘掉 Forge `ClientTickEvent` 订阅、换成静态转发 `onLiteLoaderTick(Minecraft)`，由工程自己的 LiteMod 实现 `com.mumfrey.liteloader.Tickable` 后转发；不转发 = 永不 tick = 预算耗尽判红）；产物对 LiteLoader 零类型依赖（不 import `com.mumfrey.*`）⇒ 与 forge 1.12.2 共用同一套真构件 classpath 编译验证通过；LiteLoader 侧那两个名字出自该档核实表 `liteloader/1.12.2/knowledge/common/verified-api.md`（该 loader 许可证禁止再分发 ⇒ 本仓不内置其 jar）；纯 litemod（无 Gradle、无 Forge）不在本链。
- `quilt` 全族只有 javap / 派生面、无编译验证（本机没有 quilt 的 yarn-remapped 模块件），且 quilt 工程须自备 dev-only `fabric-api`。
- **「替身只证签名形状，不证类存在」** —— 判某类在该版存不存在必须拿真构件。
- 桥路线现成件下限的两批扩面（2026-10-04）：`generate_playtest_driver driverMode=external_bridge` 在 `(platform,version) ∈ BRIDGE_MOD_TARGETS`（8 个 = `forge {1.7.10,1.8.9,1.9.4,1.10.2,1.11.2,1.12.2}` + `rift 1.13.2` + `modloader 1.6.4`）时附赠自建最小桥模板 `playtest/bridge/**`（生成器 `mcp-server/src/generators/playtest-bridge-mod.ts`，**不进 `PLAYTEST_VERIFIED_TIER`**、`temporary_client_tick_driver` 时不附赠 ⇒ 与 driver 链隔离）。线协议逐键对齐 BlackBoxPro（`GET /status` → `{status,version,platform,httpPort,actions,ready}`；`POST /execute` → `{id,status,message,data}`，HTTP 恒 200；超时串逐字 `Timeout after 10000ms` ⇒ 工具侧照常映射 `PLAYTEST_TIMEOUT`）。
- 桥件验证强度两等：`1.12.2` 已 JDK 8 `javac` 对真 `forgeBin-1.12.2-14.23.5.2847.jar` 编译验证（**这轮真构件编译揪出 `Item.getUnlocalizedName()` 改名 —— stable_39 真 jar 是 `getTranslationKey()`，javadoc 骗人**）；`1.7.10–1.11.2` 只有 javadoc 出处、未编译验证；`rift 1.13.2` = 真模板（MC 侧逐名有 1.13.2 MCP 快照出处 —— 与 rift scaffold 的 `snapshot_20180921` 同快照，且 2026-10-06 起已对本机真构件 `forgeBin-1.13.2-25.0.223_mapped` 逐名 javap 核过：43/43 在盘，`Minecraft.getInstance()` 的 static 性**已证出** —— 旧「证不出」作废；右键入口实名 `PlayerControllerMP`、`EntityType` tsrg 成员 122 行 —— 旧「不在 tsrg / m·f 皆 0」两处陈述作废）。仍为缺口：`block_at` 只回 translation key、实体 `type` 只回类简单名（升级走 `EntityType.getId`，需改模板重编译）。
- 桥件版本支持（2026-10-06 用户裁定 + GitHub API 同日核）：原生线只到 MC 1.13（最终原生 `1.0.4-105`），1.13.1/1.13.2 = Chocohead 社区分支 `newerer`/`newerest`。**2026-11-03 更新**：rift **1.13** 已用原生 `1.0.4-106` + **生产（混淆）客户端 + reobfJar** 达成**驱动面**（`dz=+12.800`；dev 环境反而 42 个 mixin miss）；**1.13.2 仍未达成** —— Chocohead `newerest` 分支的构建卡在精确映射件与 Mixin AP 无 MCP 支持（详见「编号 97」后那条缺口留档）。
- `modloader 1.6.4` = **不可行（不是骨架问题）**：Risugami 自 MC 1.6.2 起停更，**1.6.4 无官方 ModLoader 发布物** ⇒ 载体不存在。
- `modloader 1.2.5 / 1.5.2 / 1.6.2` = **已有真二合一 mod 且真机达成驱动面**（2026-11-03）：走「默认包 + 直接对官方混淆 client.jar 编译」，**不需要映射、不需要 reobf**；读数见上「编号 91–97」节。桥侧注意：这三个档的 mod 类**必须在默认包**（`BaseMod`/`ModLoader` 与 MC 类都在默认包）⇒ 桥模板里 `package net.minecraft.src` 的写法在本路线下**不成立**。
- 字段名逐档不同（玩家/世界字段在 `1.10.2 → 1.11.2` 改名；游戏目录只 `1.12.2` 有「构件 `gameDir` ↔ javadoc `mcDataDir`」一处差异）。
- `/locate` 实测 ≈2.5 秒且结果落 `<gameDir>/logs/latest.log` 的 `[CHAT]` 行。

### 老平台（ModLoader / Rift）真机做「驱动面」：七个坑（编号 91–97，2026-11-03 · 本机真机实测）

**场景**：把 **Risugami's ModLoader 1.2.5 / 1.5.2 / 1.6.2** 与 **Rift 1.13** 从「平台集成能跑」推到**驱动动作真的驱动玩家**（判据 = `open_world` → `press forward` → `query_player_state` **坐标真的变**）。四档全部达成，读数：rift 1.13 `dz=+12.800`；1.6.2 `dz=+4.2000`；1.2.5 `dz=+0.2000`（四向 back 4.5050 / forward 5.4000 / left 2.2000 / right 2.4000）；1.5.2 `dz=+0.2000`。

**先记一条路线（不是坑，是方法）**：这三档 ModLoader 的 **MCP named conf 根本取不到**（`mcp/1.6.2/*` 与 `mcp_snapshot/2013*-1.6.2` 全 404；`Aizistral-Studios/MCP-Archive` 的 2600 个快照最早只到 2014-09/1.7.10）⇒「写可读名 + reobf」**此路不通**。可行路线 = **默认包 + 直接对官方混淆 client.jar 编译**：写的本来就是混淆名 ⇒ **不需要映射、也不需要 reobf**。

- **91 · 「按结构反推」定成员身份，在本项目错了 5 行**（javap 实测）
  拿「字段类型/顺序像」去猜哪个是 `thePlayer`/`posX`/`GameSettings`，在 1.6.2 上**连错 5 行**（`avg`/`aul`/`ats.r` 全是错的）。**处方**：改**调用点锚定** —— 找**语义上必须用该字段**的方法当锚。已验证有效的锚：
  · `posX/Y/Z` ← 距离函数（`nm.f(DDD)`/`g(DDD)`）**读三个 double 做差再算平方和**；
  · `rotationYaw/Pitch` ← `setAngles` 里只有 pitch 被夹到 ±90、`moveFlying` 把 yaw 喂 `sin/cos`、存档写出里字面量 `"Rotation"` 紧跟 `float[]{yaw,pitch}`；
  · `thePlayer` ← ModLoader 自己的 `onTick(float, <Mc>)` 里 `getfield <Mc>.h; getfield <Player>.q:<World>; invokevirtual <World>.J()J`。
  ⚠ **同一版本内 `posX` 与 `prevPosX` 是相邻的同类字段**，光看布局必错；只有「谁会用它」能分辨。

- **92 · `open_world` 不先装 PlayerController ⇒ 进世界第一帧 NPE 崩客户端**（ModLoader 1.2.5 · 真机 crash）
  集成服起来了、世界也加载了，但第一帧 `Minecraft.k()`（`SourceFile:1354`，用 `javap -c -l` 映到**字节码偏移 150**）执行 `getfield c:<PlayerController>; invokevirtual <PC>.c()` ⇒ **NPE 直接崩客户端**。
  **处方**：`open_world` 里**先装**那个字段再进世界。**怎么找到「该怎么装」**：全 jar 常量池扫描 `putfield <Mc>.c` 的**全部**调用点 —— 本档只有 `GuiSelectWorld` / `GuiCreateWorld` 两处写它 ⇒ **照抄那两条调用点**即可（这就是「调用点锚定」的用法，不是猜）。

- **93 · 照抄邻档实例的 `libraries` ⇒ 集成服 `InternalError`（外部 bcprov 与客户端自带的混淆 BC 打架）**（ModLoader 1.5.2 · 真机 crash）
  报错：`kl.<clinit>` 抛 `InternalError: cannot create instance of org.bouncycastle…GOST3411$Mappings : ClassCastException … cannot be cast to aso`。
  **根因**：1.5.2 的 client.jar **自带已混淆的** BouncyCastle（`aso`/`asp`/`asq`）；外部 `bcprov-jdk15on-1.47.jar` 被它的 provider 按**类名反射**到并**强转失败**。而**官方 1.5.2 的 library 清单里根本没有 bcprov**（抓 Mojang version JSON 逐条核实：只有 `lwjgl`/`lwjgl_util`/`jinput`/`jutils`）。
  **处方**：**照抄 Mojang version JSON 的 libraries，别照抄别的实例的**。老版本尤其如此 —— 相邻档的库清单会带进对方年代才有的东西。

- **94 · 键位表在运行期出现「重复项」⇒ 按名字判唯一会失败**（ModLoader 1.5.2 · javap 实证）
  `avy`（= `GameSettings` 形）的**两个构造器各 `new` 一遍全部绑定** ⇒ 运行期 `ava.a`（键位表）里每条描述串出现**两次**（`rawKeyCount=28` / 描述串仅 **14 种**）。原来「段名必须全局唯一」的判据因此退回完整串 `key.forward`，与 `press` 传的名字对不上。
  **处方**：判据改成「按**描述串种类**判唯一」（1.2.5 的 `rawKeyCount=13` 不受影响，两种口径都过），并**加 `rawKeyCount` 自证**。⚠ 这类「同版本不同补丁的加载器把同一张表建两遍」的差异，**只有运行期读数能发现**。

- **95 · 自造 tick 代理的**构造**需要 GL 上下文**（ModLoader 1.6.2 · 真机异常）
  在**看门狗线程**里 `new` 那个 `bfb`（= `EntityRenderer` 形）子类 ⇒ `No OpenGL context found in the current thread`。
  **处方**：在 **`BaseMod.load()` 里构造**（`load()` 跑在 MC 线程，且 `Display.create()` 早已执行），看门狗线程只做赋值。
  **另记一条同源事实**：1.6.2 的 `ModLoader.onTick` 由 `EntityRendererProxy` 调，而它**只在 `IntegratedServer` 构造器里装** ⇒ **进世界前没有任何 MC 线程 tick**，自造代理才有 `open_world` 可用。**但 1.2.5 / 1.5.2 不需要** —— 它们的 `ModLoader.init()` 在 Minecraft 构造器里就装了 `EntityRendererProxy`，进世界前 `onTick` 已在跑（**同族平台不同档，结论不能互搬**）。

- **96 · ModLoader 的 modDir 逐档不同：1.6.2 优先 `versions/<ver>/mods`，1.2.5/1.5.2 只看 `mods/`**（真机实测）
  1.6.2 上把 jar 放进 `<gameDir>/mods/` **会被无视**（它优先 `<gameDir>/versions/<ver>/mods`，存在就用它）；1.2.5/1.5.2 的 `modDir = new File(Minecraft.b(), "/mods/")`（字节码实证）**没有**这个前缀。
  **另**：1.2.5/1.5.2 的 main 是**旧式（无 `--gameDir`）** ⇒ gameDir 取 `%APPDATA%\\.minecraft`；做自包含实例要**进程级覆盖 APPDATA**（别动系统设置）。

- **97 · reobf 不改反射字符串 ⇒ 反射找 MC 字段在生产环境必然失败**（Rift 1.13 · 真机实测两连）
  ① `GameSettings.class.getField("keyBindForward")` ⇒ `未知按键：forward`；② `KeyBinding.class.getDeclaredField("keyCode")` ⇒ `NoSuchFieldException: keyCode`。
  **根因**：**reobf 只改写字节码里的字段引用，不改反射用的字符串** ⇒ 生产（混淆）环境里那些名字不存在。而且 1.13 的 `keyCode` 是 **private**（`javap` 实测 `private cfd$a h;`），公开可取的是 `getDefault()`。
  **处方**：**生成器层面禁掉反射访问 MC**（本仓已加 `assertNoReflectiveMcAccess(files)`：生成期扫所有产出的 `.java`，命中反射即**拒绝产出**）；必须用直接字段/方法访问，reobf 才会正确改写。⚠ 这类 bug **编译期完全看不出来**，只有真机跑才暴露。

- **（附）Rift 1.13.2 的构建阻塞**（不是坑，是缺口，留档免得重走）：Chocohead `newerest` 分支需要**精确的 `mcp_snapshot:20181106-1.13.2`**（Forge maven 与 Central 均 **404**；MCP-Archive 只有 `20181106-1.13.1` 与 `20190311-1.13.2`，两种替代都在 `:compileJava` 失败）。绕过 MixinGradle 后（手动给 Mixin AP 传 `-AoutRefMapFile` / `-AdefaultObfuscationEnv=notch` / `-AreobfNotchSrgFile` / `-AoutSrgFile`）AP **能跑并写出 refmap**，但 **Mixin AP 0.7.11 只支持 `searge`/`notch` 两个环境、没有 MCP 支持**（78 个 class 全扫：`mcpConfDir`/`methods.csv`/`fields.csv` 零命中）⇒ 而 fork 源码是 **MCP 名** ⇒ **refmap 为空**。缺的正是 MixinGradle 的合成步骤（把 MCP conf 并进 SRG）。

### 「第二客户端（真·第二玩家）」路线：四个坑（编号 98–101，2026-11-01 真机实测 · neoforge 1.21.11）

**为什么走这条路**：`FakePlayer` 架构下「AI 捡东西」是**设计边界**（NeoForge 把 `FakePlayer.tick()` 置空 ⇒ 玩家逻辑永不运行，只能手动喂它）。换成**第二客户端**后这条边界整个消失 —— AI 侧是真客户端里的真玩家，**捡拾 / 挖掘 / 放置 / 物品栏 / GUI / 聊天全部走原版逻辑**。

**开局三步（人在环：①②由人做）**：① 主客户端进世界 → ESC →「对局域网开放」；② 开第二客户端（独立工作区 + 独立用户名 + 独立 HTTP 端口）；③ 从主客户端 `latest.log` 读局域网端口 → 主机 `set_auth {online:false}` → bot `join_server 127.0.0.1:<port>`。

**实测读数**（判据原文）：`PlayerList: AIBot[/127.0.0.1:65409] logged in with entity id 881` ✓；真物理走路（位移 1.20 格后撞方块停住，逐 0.7s 采样）✓；`data get entity AIBot Inventory` → `[{count: 1, Slot: 0b, id: "minecraft:wheat_seeds"}]`（**真捡起了丢的种子**）✓；聊天双向可见 ✓。

- **98 · 局域网世界的认证是**构造器里硬开的**⇒ 离线会话必然 `Failed to log in: Invalid session`**（javap 字节码）
  `IntegratedServer` 的构造器里 `iconst_1; invokevirtual setUsesAuthentication:(Z)V` ⇒ **局域网世界强制要求正版会话认证**，而开发环境是离线会话（无有效 access token）⇒ 连接**必然**被拒，且客户端只在**断开界面**显示原因（模组读不到 ⇒ 当时只能回头问人）。
  **处方**：主机侧 `MinecraftServer.setUsesAuthentication(false)`（javap 实测 **public**）⇒ 做成 `set_auth {online:false}` 动作；另给游戏内 `!offline` / `!online` 与 `!join <地址:端口>` 便于人手动用。
  ⚠ **诊断缺口**：模组当时没有「读当前界面文字」的动作 ⇒ 断开原因只能靠人念。**处方**：补 `query_screen_text`（返回当前界面标题与可见文本），这类问题以后自己就能读。

- **99 · 两个客户端的模组列表不一致会被联机校验拒**（NeoForge）
  主实例 `run/mods` 有 `bandd_playtest + BlackBoxPro + kotlinforforge`，bot 侧只留了 `bandd_playtest` ⇒ 联机校验可能因此拒。**但本例的真因是 98**（认证），模组列表是**首要怀疑但被证否**。
  **处方**：先按 98 修；模组列表不一致**先对齐再说**（本仓另有「桥件固定占 38081」的端口冲突要处理 ⇒ 冲突件挪 `mods-disabled/`，要恢复移回去）。
⚠ **该「固定占 38081」只对第三方件（BlackBoxPro）成立**；本仓**自建**桥模板 2026-11-04 起改为**递减扫描 38081–38071**（见坑位 107）。

- **100 · 离线会话发不出「玩家聊天」**（服务端日志 `Ignoring chat session … missing Services public key`）
  离线会话签不了名 ⇒ AI 用**玩家聊天**发的话会被服务端**静默忽略**（人看不到）。
  **处方**：`chat_say` 走 **tellraw**（系统消息，不受签名约束）⇒ 实测人能看到 `[AI] …`；要让发言显示成 `<AIBot> …`，需服务端 `enforce-secure-profile=false`。

- **101 · `bot_*` 系列对**真客户端**不适用（`bot_look` 返回 `NO_BOT`）**
  `bot_*` 是给**假玩家化身**用的；真客户端的「身体」就是 `mc.player` 本身 ⇒ 面向本机玩家的动作**必须另立**（`look {yaw,pitch}` 等）。
  **处方**：照 driver 里既有的 `look` / `lookat` verb 形状补一个面向本机玩家的 `look`。⚠ 这条在 2026-11-03 的 ModLoader 四档复查里再次确认：core 的 27 个动作里**只有 `bot_look`**，**没有本机玩家的 `look`**。

**移植状态（2026-11-03）**：本路线**只在 neoforge 1.21.11 一档做成过**；rift 1.13 与 modloader 1.2.5/1.5.2/1.6.2（这四档已达成 L-b 驱动面）**尚未移植**。移植时的逐档实名取证见 `temp/port/artifacts/第二客户端-setAuth-joinServer-取证.md`（三档 `joinServer` 均 **javac rc=0**；`set_auth`：1.2.5/1.5.2 可换 public Session 字段，**1.6.2 不可行**（`Session` 是 private final 无 setter）⇒ 走启动参数 `--username/--session`；1.2.5 **无集成服** ⇒ 必须专用服务端 + `online-mode=false`）。

### 命令回执（真值通道）+ 两个截图假阴性坑（编号 102–106，2026-11-04 · 本机 javap + 真 javac 实测）

**这一节的中心命题**：**「命令发出去了」与「效果发生了」必须可区分**。旧实现把前者当后者报（桥回 `{"sent":…}`、driver 的 `cmd` 步只 `sendCommand` 然后 `next()`）⇒ 判读侧只能读到「成功」，这是**假绿**的源头。

**回执字段形状**（driver 与桥同词表；`cursor` 只在有控制台游标概念的实现里出现，本仓两条路线都没有 ⇒ 不生成该键）：

| 字段 | 类型 | 语义 |
| --- | --- | --- |
| `success` | boolean | 分发器回报的成功位（`ReturnValueConsumer.onResult(boolean,int)` 的第一个参数） |
| `result` | number | 命令返回值（`onResult` 第二个参数）；`-1` = 未观测（不是 0！） |
| `error` | string \| null | 失败原文（parse 异常原文 / 分发异常 `toString()`） |
| `errorType` | `parse` \| `runtime` \| `safety` \| `skipped` \| `unobserved` \| null | 见下 |
| `executedAs` | string | 以什么身份跑的（`server_player` / `server` / `client_chat`） |
| `observed` | boolean | **`false` = 投递了但没观测到效果**（判读侧**不得**读成通过） |
| `command` / `messages` / `note` | string / string[] / string | 原文、反馈消息、补充说明 |

- **102 · `errorType` 四态要分清（这是「跑没跑」「成没成」的分界）**
  - `parse` = **没进分发器**（brigadier 解析失败）⇒ 命令根本没跑；看 `messages` / `error` 原文。
  - `runtime` = **跑了但没成功**（分发抛异常，或 `onResult(false, r)`）。与 `parse` 是两回事，**别合并**。
  - `success:true && result:N` = 真成功（`N` 可为 0 —— 那表示「跑成功了但什么都没改」，**不是失败**）。
  - `unobserved` = **通道不存在或超时**（多人档没有集成服务端 / 本档未取证 / 服务端 100 tick 未回报）⇒ **既不是成功也不是失败**，判绿必须另有独立观测。
  - `safety` / `skipped` 留给「被禁列拦下」「被预算/档位跳过」两类，本仓当前实现未产生（词表先留位，防以后改形状）。
  - **判读侧消费点**：`inspect_playtest_evidence` 的 `artifacts.commandReceipt`（driver 侧，读 `state.json.lastCommand`）+ `failures.fromCommandReceipts`（parse/runtime 条数）+ `failures.fromUnobservedCommands`（`calls.jsonl` 的 `observed:false` 条数，桥侧）；`playtest_bridge action=execute` 的响应带 `observed` / `errorType` + note。

- **103 · driver 的 `cmd` 步真回执：必须在集成服务端线程分发（2026-12-09 已覆盖全部 54 个已验证档）**
  **为什么不能在客户端线程直接分发**：客户端 tick 与服务端 tick 是**两个线程** ⇒ 直接调分发器会与服务端世界状态竞态；正确姿势是 `MinecraftServer.execute(Runnable)`（= `ThreadExecutor.execute(Runnable)`；MCP 1.12.2/1.13 用 `addScheduledTask(Runnable)`）。
  **取玩家源**：Yarn `1.21.3+` 用 `ServerPlayerEntity#getCommandSource()`（`1.20.1/1.20.4/1.21.1` 用 `MinecraftServer#getCommandSource().withEntity(sp)`，`1.14.4–1.19.4` 另构造 `ServerCommandSource`）；Mojmap/Forge/NeoForge `1.17.1+` 用 `sp.createCommandSourceStack().withSource(sink).withCallback(...)`（`1.15.2–1.16.5` 构造 `CommandSource`，`1.13/1.13.2/1.14.4` 构造 MCP `CommandSource` + `withResultConsumer(...)`，`1.12.2` 用 `ICommandSender` wrapper + `executeCommand(...)`）。玩家实体按名查找，取不到 ⇒ `unobserved`。
  **档位覆盖表**（逐条 javap + 108 次 `javac` 编译实测；**表外一律 `unobserved` 结构壳，fail-closed**）：`PLAYTEST_CMD_RECEIPT_TIERS` 自 2026-12-09 起已对齐 `PLAYTEST_VERIFIED_TIER` **全部 54 档**（Fabric `1.14.4–26.3`、Quilt `1.18.2–1.21.11`、Forge `1.12.2–1.20.4`、NeoForge `1.20.1–26.3`、LiteLoader `1.12.2`、Rift `1.13`）。（注：2026-11-04 初版曾仅含 Fabric/Quilt 1.21.x 六+六档，现已全线补齐。）
  **表外未取证档**：`cmd` 步照旧投递，但回执恒 `{success:false, errorType:"unobserved"}` —— **不假装成功**。

- **104 · PauseGuard：`pauseOnLostFocus` 不关掉，截图与屏幕读取会同时失真**
  切窗口 / 切输入法 / 焦点被抢 ⇒ 原版立刻弹**暂停菜单**，它**盖住画面**：① 截图里是暂停菜单不是被测画面；② 屏幕读取（`currentScreen` / GUI 断言）一起失真。症状「操作对了、证据却是暂停菜单」极难归因。
  **处方**：driver 启动时 `client.options.pauseOnLostFocus = false`（MCP 1.12.2/1.13/1.13.2/1.14.4 为 `client.gameSettings.pauseOnLostFocus`，已按正则 `/client\.options(?![\w$])/g` 同步改写，使 `client.options == null` 守卫亦正确转成 `client.gameSettings == null`），并在 `[QA]` 日志里写**为什么**与**怎么回退**（删该行 / `PAUSE_GUARD=false`）。回退后截图前必须先确认窗口有焦点。

- **105 · 截图等帧：`mtime` 检查**不防**「新文件里是旧帧」**
  `case "shot"` 已有的「等出现 mtime ≥ 请求时刻的 .png」只防**读到旧文件当新证据**（实测 2026-10-01 读到 3 小时前的图仍 PASS）。它**不防**另一类：`setScreen(null)` / 改视角只改了「下一帧画什么」，**当前帧缓冲里还是上一帧**（含 GUI / 改视角前的画面）⇒ 立刻抓 = 「新文件 + 旧内容」，mtime 完全正常。
  **处方**：关屏与抓帧之间等够 `SHOT_SETTLE_TICKS`（本仓 5 tick ≈ 至少 5 帧）。⚠ **仍不覆盖**「长距离传送后区块还没渲染完」——那类要在剧本里补 `wait`。

- **106 · 三条 javap/编译坑（都踩过，别再踩）**
  ① **`CommandDispatcher.parse(String,S)` 不声明 `throws`**（brigadier-1.0.17/1.0.18 javap：`public ParseResults<S> parse(java.lang.String, S)`）⇒ 解析失败只能从 `ParseResults.getExceptions()` 读；写成 `try/catch(CommandSyntaxException)` 会 **javac 报「exception is never thrown」**（真编译实测）。
  ② **`ServerPlayerEntity#getCommandSource()` 在 1.20.1 / 1.21.1 不存在**（javap 七档横扫：1.21.3 起才有）。
  ③ **`ServerCommandSource#withReturnValueConsumer` 的参数在 1.20.1 是 `java.util.function.IntConsumer`**（该档**没有** `net.minecraft.command.ReturnValueConsumer` 类）⇒ 2026-11 初版未走通该签名曾暂不出回执；2026-12-09 已改用 `ServerCommandSource#withConsumer((ctx, success, value) -> ...)` + `executeWithPrefix` 补齐 `1.20.1`（`1.19.4` 同）。
  ④ **bridge 侧最低线**：`chat_command` 的返回体必须带 `observed:false` + `reason`（旧版只回 `sent` 就是「只报已投递」的反模式）。要判「命令真的生效」，必须**再发一条独立观测**（`await condition=chat_message_matches` / `query_*`）。

### 桥的端口区间与形状握手（编号 107，2026-11-04 · 冻结协议；本仓桥模板已实现）

- **107 · 自建桥「固定占 38081」的假设作废：端口要**递减扫描**，全占用必须 fail-closed（附：顺带揪出一个编不过的语法错）**
  **背景**：坑位 99 的处方写着「桥件固定占 38081」—— 那是**第三方件（BlackBoxPro）**的性质。本仓
  `generate_playtest_driver driverMode=external_bridge` 附赠的自建桥模板（`mcp-server/src/generators/playtest-bridge-mod.ts`，三套 = forge / rift / modloader）
  此前也照抄常量 `PORT = 38081`：两台实例同时开（或上次会话的残留进程没退）时，第二座桥**直接起不来**，而调用侧只看到「连不上」，
  分不清是「没起」还是「端口被占」。
  **处方（冻结协议；三套模板逐字同形）**：
  - 常量 `BRIDGE_PORT_BASE = 38081` / `BRIDGE_PORT_MIN = 38071`（共 11 个）；起 HTTP server 时**从 38081 递减**逐个试 bind，
    **第一个可用端口胜出**；实际端口存进 `actualPort` 字段，`/status` 的 `httpPort` 回**实际值**（不再回常量）
    ⇒ **38081 空闲时行为与旧版逐字一致**（旧客户端只读 `httpPort` ⇒ 不受影响）。
  - **11 个端口全被占 ⇒ 打一条含区间的日志并 `return`：桥不启动**（fail-closed）。**不静默降级到随机端口、不假装成功** ——
    调用侧连不上就是连不上；扫完一个都没命中 ⇒ `BRIDGE_NOT_FOUND` + `scanned:[{port,reason}]`
    （`reason ∈ refused|timeout|wrong_shape|protocol_too_new`），**不得返回空结果**。
  - **形状握手**：`/status` 在**逐字保留全部旧键**（`status` / `version` / `platform` / `httpPort` / `actions` / `ready`）的前提下
    **追加** `"type":"mc-skill-playtest-bridge"` 与 `"bridgeProtocol":1`。严格档判据 =
    `status=="success"` ∧ `type=="mc-skill-playtest-bridge"` ∧ `typeof bridgeProtocol=="number"` ∧ `bridgeProtocol<=1`；
    旧桥（无 `type`）按 **legacy 档**接受但**必须显式披露**（`handshake:"legacy"` + note），**不得静默当严格档**；
    `bridgeProtocol > 1` ⇒ **拒绝**（`BRIDGE_PROTOCOL_TOO_NEW`）。客户端**显式给 `port` 时只探该端口、不扫描**（向后兼容）。
    桥无鉴权、只绑 `127.0.0.1` ⇒ 只在本机短会话用。
  - **掉线自愈有界**：`status` / `await` 的轮询探针对已解析端口失败（`BRIDGE_UNREACHABLE`）⇒ 重新解析一次 + 重试一次；
    **`execute` 不得自动重试**（可能重复施加副作用），失败照实报错。
  - **验证读数（2026-11-04，本机 JDK 8 `javac 1.8.0_504`）**：三套模板**整文件**对签名替身 COMPILE_OK；
    HTTP 半边抽出来**真跑**三场景 —— ① 端口全空 ⇒ bind `38081`；② `38081` 被另一座桥占 ⇒ bind `38080`；
    ③ 11 个全占 ⇒ `server == null` 且日志打 `端口区间 [38071, 38081] … 桥不启动（fail-closed）`。
    三套模板的 `startServer()` 归一化 platform/version 后**逐字相同**。⚠ **替身只证签名形状、不证类存在**
    （本机无 1.12.2 / 1.13.2 / 1.6.4 构件；`~/.gradle/caches/fabric-loom/minecraftMaven` 只有 1.18.2–1.21.11）。
  - ⚠ **顺带揪出一个既有语法错（A1 引入，同轮修掉）**：给 `chat_command` 加回执时返回体收尾的 `}` **漏转义** ——
    Java 里写成 `。"}";`（应为 `。\"}";`）⇒ 生成的 Java **编不过**（`error: unclosed string literal`），
    影响 forge `1.8.9 / 1.9.4 / 1.10.2 / 1.11.2 / 1.12.2` 与 rift `1.13 / 1.13.2` 两处模板（forge 1.7.10 无聊天分支 ⇒ 不受影响）。
    **教训**：模板生成器里的**转义层数**（TS 模板字面量 → Java 字符串 → JSON）最容易漏，**改动后必须真 javac 一遍**。

### 二合一 mod 形态（`bandd_playtest`）：能力面 + 发射闸三表 + 八条坑（编号 108–115，2026-11-12 回灌 · 证据等级逐条标死）

> **来源与性质**：本段**回灌**自 `F:\B AND D MOD\STATUS.md` / `交付底稿.md` 的 T12–T27 轮（2026-11-10～11-11 真机与磁盘读数），
> 叠加本仓生成器源码 `mcp-server/src/generators/playtest-mod-core.ts` / `playtest-mod-adapters.ts` / `playtest-driver.ts`。**不是新取证** —— 原文读数在哪一级，就照哪一级写。
>
> **证据等级四档**（本仓口径，本节逐条必标）：**真机验证过** / **只到编译 + 单测** / **仅文本对齐（未真机验、未编译）** / **未取得读数**。
> ⚠ **单测过 ≠ 真机过**；⚠ **文本对齐 ≠ 真机验证** —— 这两个不等号是本段最容易被读糊的两处。

#### 能力面（13 条；每条标证据等级）

| 能力 | 关键形状 / 参数（照磁盘回执） | 证据等级 |
| --- | --- | --- |
| 地图网格**定宽高度**（`query_state` / `query_map`） | `stateVersion=6`；`cellWidth == 1 + heightWidth`（实测 4 = 1 + 3）；每行长度恒 `cols × cellWidth`（48×4 = 192）；分帧每 tick ≤128 格 ⇒ 48×48 = 2304 格约 21 tick；`sinceVersion` 只回 `{schema,unchanged,stateVersion,tick}`；fail-loud 截断（`maxChars=300` ⇒ `truncated:true`、`totalChars=587`、`shownRows=6`） | **真机**（fabric 1.21.11 `:38085` / neoforge 1.20.1 `:38090`） |
| 纵层 `yMode`（`surface` 默认 / `player` / `absolute`）+ 地下自动切层 | 旋钮 `yModeAuto`（默认 true）/ `yModeAutoDepth`（默认 3）/ `yLayerMax`（默认 8、硬上限 16）/ `yAutoRange`（默认 2）；回 N 张**同几何**层网格、每层标绝对 y；要 65 层 ⇒ `requested=65 scanned=8 shown=8 dropped=57 truncated=true` 并列出实采 Y 列表；`yMode=surface` 与改动前存档**逐字相同**（1039 字符） | **真机**（自动切层：fabric `depth=10.0` / neoforge `depth=22.0`；层与 `query_column` 8/8 对上） |
| `query_column` 纵剖面 | 参数 `x`/`z`（必填）、`y1`/`y2`（缺省 = 玩家 Y −32..+16）、`maxBlocks`（默认 96、硬上限 512）；逐行 `{y,id}` **降序**，空气也如实出现 `minecraft:air`（`id == null` 才表示取不到）；错误码 `STATE_MAP_UNSUPPORTED` / `MISSING_REQUIRED_PARAM` / `BAD_REQUEST` / `NO_PLAYER` | **真机**（`firstNonAirY` 与地图 `h` / `topSolidY` / `mapHeightAtColumn` 四方相等；挖掉命中坐标后再搜该坐标消失，stone 命中 9 → 8） |
| `query_blocks` 按条件搜 | 参数 `filter`（必填、id 数组、支持 `*`）、`radius`（默认 8、硬上限 32）、`y1`/`y2`、`maxMatches`（默认 64、硬上限 512）、`refresh`；**只回命中坐标** `matches[{x,y,z,id,dist}]`；分帧 `SEARCH_BLOCKS_PER_TICK=256` | **真机**（一步找到全部树 + 120 铁矿 + 2 钻石矿；`matched=200` 撞上限、`truncated=true`） |
| `playerDepthBelowSurface` | 公式 = **地表平面 Y − 玩家 Y**（地表平面 Y = `topSolidY + 1`）⇒ **正值 = 在地下**；取不到一律 `null` + 人话（不填 0 冒充） | **真机** |
| 实体叠加层 `entityGrid`（**平行层，不覆盖方块层**） | 与 `grid` 同 cols/rows/step/origin；**实体标记是独立命名空间，方块码只出现在 `grid` 里**；独立 `entityLegend` + `entities[]`（按距离近到远）；无实体 ⇒ 如实给空层；不支持的档 ⇒ `entitiesIncluded:false` + note | **真机**（开与不开实体，`grid` 与 `legend` 逐字相同、各 1039 字符）⚠ 其余标记种类只在单测（`A18` 钉牛格 = `a`） |
| 读背包 `query_inventory` / `query_inventory_slot` | `{size, slots:[{slot,empty,itemId,idKind,count}]}`（**跳过空格子**）+ `mainHand` / `selectedSlot` / `hotbar`（9 格含空格）；`idKind` 现代口径 = `registryName`（如 `minecraft:stone`），桥路线 = `unlocalizedName`（如 `item.stone`）⇒ **别拿同一个串直接比** | **真机**（`give` 后 fabric `stone` 64；neoforge `stone` 64 + `rotten_flesh` 1） |
| 界面 / 容器五动作 `query_slots` / `click_slot` / `click_widget` / `use_on` / `place_block`（DRIVER + 子表 `GUI_ACTIONS`） | `query_slots` 由 `SlotRoles` 按 menuType + 下标补 `role`（11 类）；`click_slot` 照原版语义（`button=0` 左 / `1` 右 ⇒ `PICKUP`；`shift=true` ⇒ `QUICK_MOVE`）；`click_widget` 与控件树共用同一次遍历（下标不漂移）；失败码 `NO_SCREEN_OPEN` / `SLOT_OUT_OF_RANGE` / `WIDGET_OUT_OF_RANGE` / `WIDGET_NOT_CLICKABLE` / `WIDGET_CLICK_REJECTED` / `GUI_ACTIONS_UNSUPPORTED` | **只到编译 + 单测**（`GuiActionsTest` 75）—— **真机 L4 未做** |
| `select_slot{slot}`（DRIVER + 子表 `HOTBAR`） | `slot` 必填**整值**（`8` / `8.0` / `"8"` 都收，`8.7` 一律拒）；回执 `previousSlot` / `selectedSlot`（**切换后复读**）/ `mainHand` / `consistent`（两边都读到数字才给布尔，否则 `null`）；越界不静默当切 0 号槽 | **只到编译 + 单测**（`T22ActionsTest` 43） |
| `drop_item{slot?,count?,all?}` | 复用 `click_slot` 通路 + 原版 `SlotActionType.THROW`；`all=true`（或缺省 count）⇒ 整叠（`button=1`）；`count=1` ⇒ 一个（`button=0`）；`1<count<叠` ⇒ 连点 count 次；**丢空格不是错误**（`status=ok` + `count=0`） | **只到编译 + 单测** |
| `query_player_state` 补 `gameMode` / `flying` / `canFly` / `cheats` | 走**新 default 方法** `playerMetaJson()`（默认 `null` = 本档不报；只喂 `query_player_state` 一条动作 ⇒ `query_state` / `query_map` 回执逐字不变）；拿不到一律 `null` + note | **只到编译 + 单测** |
| `query_blocks` 截断契约 | 顶层新增 `complete` / `stoppedBy` / `remainingBlocks` / `completeNote` / `completeReasonNote`；`complete=true` **仅当**「本轮起了 + 整盒扫完 + 没提前停」；`stoppedBy ∈ maxMatches / scanning / aborted / notStarted / null` | **只到编译 + 单测**（事故原形是真机：`maxMatches=128` 时 `doneBlocks=32783 < totalBlocks=266175`） |
| 设置面 17 键（`settings_set` / `settings_save` BRIDGE + `open_settings` DRIVER） | 白名单 = `StateConfig` 的 17 个旋钮；`settings_save` **幂等**（连存两次 `changedKeys` 为空且文件 sha 不变）；无 GUI 的 54 档如实回 `SETTINGS_GUI_UNSUPPORTED` | **真机**（两档 `open_settings` 都开出 `ClothConfigScreen`、`query_widgets` 见 5 个 `ClothConfigTabButton`）⚠ 54 档未逐一真机 |

#### 发射闸三表（代码落点 = `mcp-server/src/generators/playtest-driver.ts`）

`generate_playtest_driver` 在闸内档**额外**发「二合一 mod 形态」产物（`playtest/core/**` 18 类 + `playtest/mod/**` 适配层 + 产物头 `EVIDENCE-HEADER.md`），**与默认的单文件解释器 `PlaytestQaDriver.java` 并存、互不替代**。三张表的语义**各不相同，别混**：

| 表 | 落点 | 语义 | 档数（as-of 2026-11-11） |
| --- | --- | --- | --- |
| `PLAYTEST_MOD_ADAPTERS` | `mcp-server/src/generators/playtest-mod-adapters.ts` | 逐档适配层**源码字面量**（逐档一条、**无共享模板**） | 53 条 entry / 110 个 `.java` 字面量（其中 `*Adapter.java` 53 个） |
| `PLAYTEST_MOD_VERIFIED_TIER` | `mcp-server/src/generators/playtest-driver.ts` | **真机验证过**：每条带 `route` / `reading` / `asOf`，判据 = 驱动动作真的驱动玩家 | **11 档**（as-of 2026-12-14 补记 ＝ 原 4 档 rift 1.13 / modloader 1.2.5 / 1.5.2 / 1.6.2 ＋ 本轮 T3 绿 7 档 fabric 1.20.1 / quilt 1.20.1 / fabric 1.21.11 / fabric 26.2 / forge 1.20.1 / neoforge 1.21.1 / neoforge 26.2；**以生成器内表现读为准**） |
| `PLAYTEST_MOD_GENERATOR_READY` | `mcp-server/src/generators/playtest-driver.ts` | **新增**（2026-11-11 立）：语义**只有一个** = 「表内适配层字面量已与磁盘真值逐字符相等（diff −0/+0）」⇒ 发射只是**搬运**磁盘上已有的文本 | **53 档**（= 适配层全集） |

- **发射判据 = `verified || generatorReady`**（`playtestModTier()`）⇒ `reason ∈ real_machine_verified | text_aligned_only`；返回 `null` = 该档没有适配层。**取并集的理由**：两张表回答不同问题，各自都足以支持「发射」这个动作；真机事实不该被日后的磁盘变更撤销。
- **产物必须能一眼区分证据等级**：每档产物头 `EVIDENCE-HEADER.md`（落在 `playtest/mod/**`，写在 `files` 键序**最前**）+ 响应 warning + 机读字段 **`emissionEvidence`** ∈ `real_machine_verified` / `text_aligned_only`；中文面另有 `PLAYTEST_MOD_MARKER_VERIFIED` / `PLAYTEST_MOD_MARKER_ALIGNED` 两个标记。
- **本仓复核读数**（2026-11-12，用现 `mcp-server/dist` 复跑；分母 = 表内 entry / 文件数）：`PLAYTEST_MOD_ADAPTERS` 53 条 / 110 件，对 `F:\B AND D MOD\mod\**` 逐文件字节比对（磁盘去 BOM）⇒ **53/53 档相等、0 mismatch、0 missing**；表内字面量 **1,394,315 B** = 磁盘 **1,394,315 B**；core **18/18** 相等（**428,524 B** = **428,524 B**）；`PLAYTEST_MOD_GENERATOR_READY`(53) 与适配层集合**逐一相等**；发射冒烟 fabric 1.21.11 ⇒ 25 文件（`playtest/mod/` 5 + `playtest/core/` 18 + 2）、`emissionEvidence=text_aligned_only`，rift 1.13 与 modloader 1.6.2 ⇒ `real_machine_verified`。

#### 坑位 108–115

- **108 · 挖矿返回值误判：破坏延迟未到的分支也回 `true` —— 当成「已挖穿」会第一 tick 清空目标（全档 47 处）**
  **根因**：`continueDestroyBlock`（mojmap）/ `updateBlockBreakingProgress`（yarn；1.14.4 档叫 `method_2902`）/ `onPlayerDamageBlock`（MCP）在**破坏延迟 / 冷却未到**的分支里**也回 true**。javap 实证：`MultiPlayerGameMode#continueDestroyBlock` 在 `destroyDelay--` 之后仍 `iconst_1; ireturn`（fabric 1.21.11 的 `blockBreakingCooldown` 分支同形）。
  **真机铁证**（neoforge 1.20.1 **生存**）：`mine` 40 次 / 22 秒、`press attack` 按住 12 秒 ⇒ 方块**纹丝不动**；同实例 `bot_break` 能挖穿 ⇒ **排除世界 / 服务端问题**。
  **全档清单 47 处 / 47 文件（修复前口径，磁盘未留修复前快照）**：A `continueDestroyBlock` 20 · B `updateBlockBreakingProgress` 21 · C `method_2902` 1 · D `onPlayerDamageBlock` 5。
  **处方**：**不看返回值**；**唯一完成判据 = 目标格变空气**（`beginTick(targetIsAir) ⇒ MINE_BROKEN`）；返回值**只记账**（`noteContinueReturnedTrueCount`）**绝不据此收工**；超时 600 tick ⇒ `MINE_TIMEOUT`（fail-loud，不无限空转）；`aim` 对同一目标回 false ⇒ **绝不重发 START**（重发会清零进度）。实现落 `MiningTracker.java`（core 面、可离线单测）。
  **诚实边界**：**46 个非参照档只做了机械替换 + 源码门**（`T20CorrectnessTest` 扫 56 个适配层源文件，旧写法 0 残留、48 个带 `[T20-①]` 标记）—— **未编译、未运行**；**D 组未做 javap 复核**（1.12.2 映射件不在本机）。
  **证据等级**：真机（两个参照档 + 事故读数）/ 磁盘原件（实现与门）。

- **109 · 「在创造模式跑真机 L4 = 假绿」—— 它同时遮住挖矿缺陷与合成能力缺失**
  **读数**：fabric 那台基线是**脏世界**（`diamond×7` + `beef×2`）且 `gamemode survival` 回 `result=1` ⇒ **此前不是生存**；两台卡点一致 = 卡在「原木 → 木板」（**没有格子交互 ⇒ 合不了成**）。
  **处方**：**玩家可见行为**的 L4 **必须至少有一次生存模式走通主链**；世界基线要**声明**（`clear @s` 属世界设置、可用于诚实从零，但**必须声明**）。
  **证据等级**：真机（T18 fabric / T18b neoforge 两头独立实测）。

- **110 · 并发重建会让 jar 的 `sha256` 漂 ⇒ 合并验收看开包内容，别比 sha**
  **现象**：同一档多次重建，jar 的 `sha256` 每次漂（neoforge 另因 `Implementation-Timestamp` + mtime **不可字节复现**，三跑三 hash）。
  **处方**：合并验收的正确判据 = **打开 jar 验 class / 方法**（本仓验收读到两个 jar **同时含** `GuiResult` / `SlotRoles` / `MiningTracker`；`GameBridge` 7 项、`GameStateService` 3 项、`PlaytestCore` 9 项、两档适配层 5 项特征）；**`sha` 只作台账、不作判据**。
  **证据等级**：磁盘原件（jar 大小 + 开包读数）。

- **111 · 同一工作树并发构建互相破坏；并发测试抢同一 HTTP 端口（两条环境红，别读成代码缺陷）**
  **构建**：一方报「程序包 `com.bandd.playtest.core` 不存在」**153 错**（`BUILD FAILED in 3m 50s`；同类还有 **56 错 / 5m 41s**），另一方 clean build 撞 **`Failed to clean up stale outputs`**（`1m 27s`）。
  **测试**：`[FAIL] HTTP: 端口被占用自增到 39182`（同轮 `core tests: PASS=123 FAIL=1`）—— **环境红**；**独占重跑即绿**（`PASS=124 FAIL=0`）。
  **处方**：同一工作树同一时刻**只跑一个构建 / 一套测试**；终局验收**独占该卷**（与 `CONTRIBUTING.md` §验证纪律「`npm test` 不与语料/文档抓取并发」同源）。
  **证据等级**：磁盘原件（三份构建日志 + 测试日志）。

- **112 · 异步面必须轮询到 `active=false` 再下结论（查询是分帧 job）**
  **真机**：`query_blocks` 与纵层扫描都是**分帧 job** ⇒ 查询**立刻返回**时 `scan.complete=false` / `layers` 为空是**正常半途读数**（`layerScan.active=true` + `layers=[]`）。
  **处方**：**判据必须等 `scan.active` 为假再读**；本轮两次差点把半途读数当结论（一次空循环得**假绿**、一次 `scanned=0`）。
  **证据等级**：真机。

- **113 · 错误响应没有 `data` 字段（别按 `data.*` 解析）**
  **形状**：禁列 / 拒答走**顶层**错误体 `{status:"failed", code, message, parsed:false, sent:false}` —— **`data` 不存在**。
  **处方**：解析脚本**不能假设 `data` 恒有**（按 `data.sent` 取 ⇒ 取到 `undefined` ⇒ 脚本抛错一次）。
  **更正留痕**：曾误记「拒答回执含 `sent:false` 与真机不符」—— **该说法本身是错的**（顶层确有 `parsed:false` / `sent:false`）；本条的正当内容只剩「**不能假设 `data` 恒有**」。
  **证据等级**：真机（完整响应体）。

- **114 · `query_blocks` 换条件不带 `refresh` 会拿旧结果冒充新条件**
  **真机原形**：点名 `iron_ore` 却回 **11 条 `minecraft:air`**（顶层 `filter` 回显**新**条件，`matched` / `matches` 仍是**上一次**的；唯一诚实字段是 `scan.filterApplied`）。
  **处方**：**条件变即自动重扫** —— 条件签名含 `filter` / `radius` / `y1` / `y2` / `maxMatches`；回执新增 `restarted` / `restartedReason` / `conditionChanged` / `previousCondition`（条件逐字相同 ⇒ `restarted:false` + `reused:true`；显式 `refresh=true` ⇒ 无条件重扫）。
  **证据等级**：真机。

- **115 · `press` 失焦会静默失效却报 `down`**
  **真机**：窗口**失焦**时 `attack` / `use` 不生效，而旧回执照样写 `down`。
  **处方**：**诚实回执但照发按键** —— 回执补 `windowFocused`（`Boolean`，取不到留 `null` = 未知、**不假装已聚焦**）与 `mayTakeEffect`；`down=false`（释放）恒为 true。
  **边界**：「不依赖聚焦」在**不做宿主级输入注入**的前提下**无解**（GLFW 焦点回调 + 单人世界 `pauseOnFocusLost` 默认 true 会弹暂停屏）；且**未擅自改用户 `options.txt`**。
  **证据等级**：真机。

- **116 · `drop_item` 在没有容器界面开着时**静默无效**：回执照报 `count` / `droppedId`，物品栏纹丝不动，且不 fail-loud**
  **真机原形**（neoforge 1.20.1 **生存**，2026-11-12）：`close_screen` 之后 `drop_item{slot:8,count:1}` 回执 `{"count":1,"remaining":3,"droppedId":"minecraft:birch_planks"}` —— `remaining` 恰等于**丢前**计数；隔 3 s 复读 `{"count":3,"empty":false}` 完全没变；`all:true` 同样。**开屏时同一动作是真的**（丢出的 4 个木板在玩家回原坐标后被自动拾回、1+3=4 逐一吻合）⇒ 不是状态回滚，是**这一击根本没落到菜单上**。
  **根因（反编译源逐行核过）**：原版点击有守卫 —— `MultiPlayerGameMode#handleInventoryMouseClick`（neo 1.20.1，`t35/src/.../MultiPlayerGameMode.java:492`）/ `ClientPlayerInteractionManager#clickSlot`（fabric 1.21.11，`t35/src/.../ClientPlayerInteractionManager.java:491-492`）：`containerId` / `syncId` 与 `player.containerMenu` / `player.currentScreenHandler` **不等时只记一条 `LOGGER.warn("Ignoring click in mismatching container…")` 就把这一击丢掉**。而 `close_screen` **只 `setScreen(null)`、不重置 containerMenu**（`NeoForgeAdapter.java:360-366` / `FabricAdapter.java:429-435`）⇒ 旧代码在无屏时改用 `inventoryMenu`（`containerId=0`），实际 `containerMenu` 是 `1` ⇒ **静默丢弃**。
  **处方**：目标菜单**必须取 `player.containerMenu` / `player.currentScreenHandler`**（**与判据同源**，不可能再错配）；按下标找格要用 **`Slot` 的容器同一性**（`s.container == inv && s.getContainerSlot() == slot`），别按槽号硬编码；回执补 `menuSlot` / `containerId` / `menuSource`（`menuSource` 逐字写死来源字段名）；该格在**当前菜单**里找不到 ⇒ `SLOT_OUT_OF_RANGE` 并**教用户先 `press inventory`**。
  **仍缺（本仓口径：未取得读数 ✗）**：点击后的**落地校验**（一格都没少时 fail-loud）**正在收尾中**。实现痕迹已在盘上（`// [T36]` 标记 + `GuiResult.DROP_ITEM_NOT_APPLIED` / `DROP_ITEM_VERIFY_UNREADABLE`），但**该臂的绿灯运行没拿到读数**：`t36/poison-run.log` = `PASS=60 FAIL=2`、`t36/poison2-run.log` = `PASS=58 FAIL=4`，**两份都是投毒负控**（FAIL 行正是被投毒的那两三条）。
  **证据等级**：真机（缺陷现象）/ 反编译源（根因）/ 编译 + 单测（修复本体：两档 `BUILD SUCCESSFUL`、13 套 **706 条** `FAIL=0`）/ **未取得读数**（落地校验的绿灯臂、修复后的真机复验）。

- **117 · `mine` 是跨 tick 的，且 `progress.lastStopReason` 是**粘滞**字段 —— 拿它当循环出口会首发就退出**
  **真机原形**（2026-11-12，同一台 neoforge 1.20.1）：把「`lastStopReason == MINE_BROKEN`」当挖穿判据 ⇒ **第一发就退出**（B5 首发那条 `MINE_BROKEN` 是**上一轮砍树留下的历史值**）；另一头 `query_column` 在 `mine` 后**立刻**读，仍可能读到**原方块**（B6 第一轮就撞上，`b6-oak.json` 留作对照）。
  **处方**：**唯一循环出口 = 轮询目标格的真实方块 id**（变空气 / 变别的方块才收工）；`lastStopReason` 只作**记账**，不当状态机；`query_column` 复查要**等跨 tick 生效**（判据里给足采样或轮询，别读一发就下结论）。
  **证据等级**：真机。

- **118 · 跨维度传送期间会给未同步的垃圾读数（`ReceivingLevelScreen`）**
  **真机原形**：`execute in minecraft:the_nether run tp @s …` 之后，客户端停在 `ReceivingLevelScreen`（「正在接收地形」）时，`query_player_state` 读到 **`y=-377.7000139791515`**（原始回执 `t32/b6-oakscan.json`，同一条 `screen=ReceivingLevelScreen`）—— 那是**读数没同步**，不是世界异常。
  **处方**：**界面没消失就不下结论** —— 先按 `screen` 判「还在接收地形」，等它变 `null` 再读位置 / 背包 / 方块；判据里凡跨维度传送，前后各留一次「等界面消失」的采样。
  **诚实边界**：同一条记录里 `query_inventory` 的 **`slotCount=0`** 那半，**本轮未在盘上找到同一窗口的原始回执**（`slotCount:0` 只出现在空背包的**正常**读数里）⇒ 该半条**照信口径、未复核**。
  **证据等级**：真机（`y=-377.7` 那半）/ 未复核（`slotCount=0` 那半）。

> **本组（116–118）的来源与边界**：回灌自 `F:\B AND D MOD\STATUS.md` / `交付底稿.md` 的 **T29–T36 轮**（2026-11-12 真机 L4 与 2026-11-18 文档轮），原始回执在 `D:\mc-skill-temp\t32\`（**42 个 json + `report.md` 207 行 + `progress.md` 331 行**）、门修复在 `t33` / `t34`、修复与测试在 `t35`（`run13.txt` 774 行 / 13 套）、判据原文在 `t36` 与 `D:\mc-skill-temp\l4\`（11 条）。**本组不改任何代码**，只把「现象 → 根因 → 处方 → 证据等级」写死；**未取得读数**的项一律照上面点名，不写成通过。


- **119 · `walk_to` 写 `Input.forwardImpulse` / `ClientPlayerEntity.input.playerInput` 在真机零位移（`KeyboardInput#tick` 每 tick 覆写）**
  **真机原形**（2026-11-19 T40，neoforge 1.20.1）：调 `walk_to` 连续 12 个 tick 玩家坐标逐字不变；`javap -c` 证实运行时 `LocalPlayer.input` 实为 `KeyboardInput`，其 `tick()` 每帧按 `options.keyUp/keyDown/keyLeft/keyRight/keyJump.isDown()` 重算并覆写 `forwardImpulse` / `leftImpulse` / `jumping`。
  **处方**：适配层 `walkDrive` 改驱动原版移动键（NeoForge 1.20.1 `KeyMapping#setDown(boolean)`；Fabric 1.21.11 `KeyBinding#setPressed(boolean)`；`screen != null` 返回 `false`；`walkHeld[5]` 记账式释放），同时由 `PlaytestCore` 将活跃移动键同步进 `Arbitration.owned`（防止 `AUTO` 自我让位；真人按任意未持有键立刻让位并收口 `stopReason=YIELDED`，且绝不覆盖真人键；`DUAL` / `!aiOwns` 挡实际走动、放行 `plan_only`）。`javap -c` 实测两版 `KeyboardInput.getMovementMultiplier(left, right)` 均为 `left=+1 / right=-1`（顺手修正 Fabric 1.21.11 原 `strafe` 左右反向）。`WalkTo.receipt` 补 `startPos` / `actualDisplacement` / `moved` / `alreadyWithinTolerance`，使初始已在容差内（`ticks=0`）诚实标明「未发生位移」，杜绝假到达。
  **对坑 115 边界的补充实证**：2026-11-20 在**未置前后台窗口**（`pauseOnLostFocus=false`、`mc.screen == null`）下，基于 `KeyMapping#setDown` 的 `walk_to` 实测 6 格平走（`ticks=34, actualDisplacement=5.99, yields=0`）、上 1 格台阶跳跃（`ticks=47, actualDisplacement=6.31`）及整轮生存钻石镐全通；窗口失焦导致静默失效的边界在 GLFW 点击计数依赖项（`attack`/`use`）或未关 `pauseOnLostFocus` 弹出暂停屏，而非 `KeyMapping#setDown` 移动本身。
  **证据等级**：NeoForge 1.20.1 真机验证；Fabric 1.21.11 仅编译 + 离线单测（未真机运行）。

- **120 · `close_screen` 只调 `setScreen(null)` 导致容器菜单协议脱节（坑 116 的根源，真机生存合成复现并根治）**
  **真机原形**（2026-11-20，neoforge 1.20.1 生存）：在 `CraftingScreen` 合成石镐后调 `close_screen`，再开 `InventoryScreen` 将石镐移入槽 1；客户端 `query_inventory` 显示槽 1 为 `stone_pickaxe`，但服务端仍为 `tomato_seeds`（挖石耗时 `7549 ms` 空手速度且零掉落）。
  **根因（`javap -c` 字节码实证）**：旧 `closeScreen()` 仅调用 `mc.setScreen(null)`，从未向服务端发送关闭容器包，导致服务端 `ServerPlayer.containerMenu` 停在 `CraftingMenu(containerId=1)`；随后打开 `InventoryScreen(containerId=0)` 的所有点击与 `drop_item` 均命中 `ServerGamePacketListenerImpl#handleContainerClick` 偏移 `19..33` 的静默丢包守卫（`if (player.containerMenu.containerId != packet.getContainerId()) return;`），无任何错误日志。
  **处方**：NeoForge 1.20.1 在 `mc.player != null && (mc.player.containerMenu != mc.player.inventoryMenu || mc.screen instanceof AbstractContainerScreen)` 时调 `mc.player.closeContainer()`（字节码实证发送 `ServerboundContainerClosePacket`、重置 `containerMenu = inventoryMenu` 并清屏）；Fabric 1.21.11 同步改为 `c.player.closeHandledScreen()`（发送 `CloseHandledScreenC2SPacket`、重置 `currentScreenHandler = playerScreenHandler` 并清屏）。
  **真机复验**：修复后（`T41b`）`CraftingScreen → close_screen → InventoryScreen` 移物完毕，只读 `/data get entity AIBot Inventory` 与客户端 `query_inventory` 逐格 100% 吻合，石镐挖石 `746 ms`；同轮生存模式从头合成铁镐与钻石镐全程零脱节。
  **证据等级**：NeoForge 1.20.1 真机验证；Fabric 1.21.11 仅编译 + 离线单测（未真机运行）。

- **121 · `Pathfinder.standable()` 误拒脚部格非实心危险（`minecraft:fire` / `sweet_berry_bush` / `powder_snow` / `wither_rose` 位于 `y` 而非 `y-1`）**
  **真机原形**（2026-11-20，neoforge 1.20.1 生存）：在 1 格宽密封深板岩走廊用自制打火石于 `(53,-23,-27)` 点燃 `minecraft:fire` 后，`walk_to` 误报 `stopReason="BLOCKED"`（而非 `DANGER`）。离线单测 L8 当初之所以通过，是因为旧单测把 `minecraft:fire` 嵌在了地板格 `y-1`（空气在 `y`），而真实 Minecraft 中火 / 甜浆果丛 / 粉雪 / 凋零玫瑰占据**脚所在格 `y`**（坐落在 `y-1` 实心块上），旧 `standable()` 仅放行 `PASSABLE | WATER`，在 `relax()` 调 `hazardKindOf()` 之前就将其拦截。
  **处方**：在 `DangerTable` 新增 `isWalkableHazardFeet(int)`（仅放行非实心可进入的 `FIRE` / `SWEET_BERRY` / `POWDER_SNOW` / `WITHER_ROSE`；不含整块实心 `MAGMA` 与 14/16 碰撞柱 `CACTUS`），并在 `Pathfinder.standable()` 放行，使 `relax()` 交由 `hazardKindOf()` 按 `allow` 裁决。
  **真机复验**（`T41c`）：无 `allow:["fire"]` 时 `walk_to(55,-23,-27)` 诚实返回 `WALK_BLOCKED` + `stopReason="DANGER"` + `dangerKind="fire"` + `dangerAt=(53,-23,-27)` + `dangerBlock="minecraft:fire"` + `detourAvailable=false` + `riskRouteLength=4` + `riskRouteDangerCount=1` + `riskRouteDamage=4` + `needAllow=["fire"]` + `moved=false`（实测 `posDelta=0, hp=20`）；`plan_only:true` 同报 `planStopReason="DANGER"`；灭火复查 `minecraft:air` 后正对照 `walk_to(55,-23,-27)` 返回 `REACHED`（`ticks=28, moved=true, actualDisplacement=3.63, distance=0.37, hpAfter=20`）。离线单测补 L18（5 条密封走廊回归用例）。
  **证据等级**：NeoForge 1.20.1 真机验证；Fabric 1.21.11 仅编译 + 离线单测。

- **122 · `walk_to` 的末段 `(tolerance, 1.15]` 路点跳过陷阱与 5 s HTTP 超时截断**
  ① `PlaytestCore.advanceWalk` ④ 步原循环 `idx < s.route.size()` 在真实 MC 步速（~0.215 格/tick）下，距离终点落在 `(tolerance, 1.15]` 环内时会把终点格本身跳过，导致紧容差（如 `tolerance=0.45`）误报 `BLOCKED-at-end`。改为 `idx < s.route.size() - 1` 后真机平滑收敛（`d=1.11 → 0.89 → 0.75 → 0.61 → 0.46 → REACHED`）。
  ② `PlaytestCore.timeoutMsFor("walk_to")` 原走默认 `5000 ms`，与 `DEFAULT_MAX_TICKS=600`（30 s）不匹配，超过 ~15 格的正常行走在 HTTP 层会误报 `PLAYTEST_TIMEOUT`（游戏内仍在正常走动）。已提升至 `35000 ms` 并纳入单测 L17-8。
  **证据等级**：真机（neoforge 1.20.1）+ 离线单测（L16 / L17）。

- **123 · 掉落物拾取疑似回退的 A/B 排查与 `select_slot` 非 0 槽端到端证通**
  ① T40 曾怀疑新 jar 破坏掉落物拾取。2026-11-20 在同一存档备份下做严格 A/B 对照：`preT40`（`192,048 B`, SHA `E656DEB1…`）与 `T41`（`236,844 B`, SHA `7E9B9F1E…`）在同一坐标 `(34,64,5)` 挖沙均耗时 `757 ms` 且背包 `minecraft:sand` 均由 `2 → 3`（存档基线已有 `sand×2`，`qa.log` 只打 `slotCount` 不打堆叠 `count` 导致误判）⇒ 排除拾取回退。
  ② `select_slot` 非 0 槽实机证通：槽 0 为 `sand×3`、槽 2 为 `wooden_pickaxe`；`select_slot{slot:2}` 回 `serverSynced=true` / `packetSent=true` / `packetClass="ServerboundSetCarriedItemPacket"`，`1548 ms` 挖 `(51,67,-24)` `minecraft:stone` 后走近拾得 `minecraft:cobblestone 0→1`（`requiresCorrectToolForDrops` 端到端闭环）。
  **证据等级**：真机（neoforge 1.20.1）。

- **124 · 模组非实心植物与悬边站位触发 `walk_to` 起点 `WALK_BLOCKED`，以及 `mods/` 同 modid 双 jar 误载**
  ① `DangerTable` 保守将未知模组方块归类为 `SOLID`，若玩家站在模组非实心植物（如 `farmersdelight:wild_tomatoes`、`biomesoplenty:bush`）内或脚悬出方块边缘（`floor(x)` 落在空气格但 `onGround=true`），`Pathfinder` 会以起点站不住拒绝；行动脚本应先清理脚下模组草丛或挪回完整方块中心。
  ② 部署新 jar 到游戏实例 `mods/` 时，若旧 jar（如 `bandd_playtest-0.1.0-forge-1.20.1.jar`）与新拷入 jar（`bandd_playtest-0.1.0.jar`）文件名不同并存，Forge 按文件名序加载旧 jar 会导致「改了源码但跑着旧字节码」；部署后务必确认 `mods/*bandd*.jar` 唯一且 SHA256 与最新构建一致。
  **证据等级**：真机（neoforge 1.20.1）。

> **本组（119–124）的来源与边界**：来自 2026-11-20 `bandd_playtest` T40–T41 轮真机验证（`F:\MC_GAME\forge-1.20.1-AIBot`，世界 `新的世界 (12)`，全程 `survival`、0 死亡、0 作弊，最终以 `iron_pickaxe` 掘取 3 颗钻石合成 `minecraft:diamond_pickaxe` 并由只读 `/data get entity AIBot SelectedItem` 证实服务端真值），离线纯 JDK 单测 14/14 套 **853/853 PASS, 0 FAIL**（`WalkToTest` 133/133）。NeoForge 1.20.1 `T41c` 已真机验证；Fabric 1.21.11 `T41c` 为编译 + 离线单测通过（未做 Fabric 实机运行）。可读 `.java` 单一真值源已落地 `mcp-server/playtest-mod/` 并由 `assert-playtest-mod-sync.mjs` 防漂移守护。

### 本轮真机复跑 · T2：`in_jvm_player_agent` + `playtest_intent` 扩面（三档真机绿，2026-12-14）

> ⚠ **T4e 复算（2026-12-15）**：判读器修好（改读 intent 级 `ok`）后，本节的 **fabric 1.21.11 与 forge 1.20.1 两档在工具口径下读 `fail`**（末轮各含未恢复的 intent 失败：`wait:budget_exhausted` / `open_gui:budget_exhausted`；实质核验意图 `walk_to`/`observe`/`inventory` 全 PASS）⇒ 按**坑位 153** 这两档**不满足绿口径**，绿标注待更正或重跑。详见 **T4e 节**。

**路线**：单文件解释器（`PlaytestQaDriver.java` / `BaseModClient.java` / `BaseMod.java`）装入 dev 实例 + `playtest_intent` 邮箱投递（`driverMode=in_jvm_player_agent`）。

**逐档真机读数（2026-12-14 本机实测）**：

| 档 | exit-code | `qa.log` | rounds | `walk_to` 硬证据 | 截图 |
| --- | --- | --- | --- | --- | --- |
| forge 1.20.1 | `0`（文件 3 字节，内容 `"0\r\n"`，字节 `30 0D 0A`） | 66 行；`[QA] DONE` 1 / `[QA] ERROR` 0 | round 1 `ok=true` | detail=`dist=2.27 tol=3.00 traveled=7.58 min=6.85`；坐标 `47.16646789169165 → 59.082836509116454`；`goto.arrived=true` | 137,148 B |
| fabric 1.21.11 | `0`（`"0\r\n"`） | `[QA] DONE` 1 / `[QA] ERROR` 0 | round 1 `ok=true` | detail=`dist=2.25 tol=3.00 traveled=7.60 min=6.85`；坐标 `47.16646789169165 → 59.09748432171852`；`goto.arrived=true` | 134,800 B |
| neoforge 1.21.1 | `0`（`"0\r\n"`） | `[QA] DONE` 1（round 6）/ `[QA] ERROR` 0 | `count=6`、`failedRounds=0`、`lastRound=6`、`lastOk=true` | detail=`dist=2.84 tol=3.00 traveled=7.43 min=7.27`；坐标 `−490.2648649487883 → −482.53774003218984`；`goto.arrived=true` | 311,992 B |

三档共同达成：`inspect` verdict = `pass`、截图存在；观察面读数对得上 —— fabric 1.21.11 的 `observe` = `entities hits=2 nearest=basemod:example_entity@49.17,140.91,739.48 d=2.00`、`inventory` = `slot 0 expect=basemod:example_item got=basemod:example_item`；neoforge 1.21.1 的 `observe` = `entities hits=2 nearest=basemod:example_entity@-495.50,62.00,154.50 d=6.36`。

**六拒绝码齐（`playtest_intent` 面）**：`CONFIRMATION_REQUIRED` / `INTENT_FORBIDDEN` / `INTENT_NOT_IN_MENU` / `PARAM_NOT_DECLARED` / `MISSING_REQUIRED_PARAM` / `MAILBOX_BUSY`（码表见 `doc/tool-error-codes.md` §2「游玩自测类」行）。

**⚠ 这三档的「绿」当初是带着缺陷取得的 —— 该缺陷已于 2026-12-14 修复（追认见下）**：客户端单文件驱动模板的 `goto` 超时 / 失败分支 `failIntent(...); return;` **不调用 `next()`**，而 `gotoTargetSet` 的唯一复位点在 `next()` 内 ⇒ 后续 `walk_to`（展开为 `goto` 原语）会**复用旧目标坐标**，失败文案报的是旧目标的距离；`gotoArrived` / `gotoLastX` 在失败路径同样不复位。影响面 = **所有 `in_jvm_player_agent` 档**（`playtest-mod/**` core 侧无此问题 —— 缺陷只在客户端单文件驱动模板里）。逐条见坑位 125。

**追认（2026-12-14）**：该缺陷**已修**（仓库 commit `1b4f42161`）—— 新增 `resetGotoState()` 并在 `failIntent()` 出口调用；`next()` 只复位游标与防卡计数、**刻意不再清** `gotoArrived` / `gotoArrivedDist`（`find_and_goto` 的 `verdictFor` 在 `next()` 之后才读它）。⇒ 本节三档的「绿」**自此不再附带该缺陷**（缺陷只存在于修复前的运行）。

**档数口径**：真源 = 生成器内表 `PLAYTEST_VERIFIED_TIER`（**当前生成器内表为准**；as-of 2026-12-14 现读为 54 档）；本轮真机只跑了 **3 档** ⇒ 其余 **51 档未跑**（**absent**，不是 0）。正文不数档，逐版本清单直接读那张表。

**撤除复核**：本轮**未取得新的撤除读数** ⇒ 撤除纪律仍以坑位 80（只注释 `register()` 一行不够）为准，本节**不给撤除结论**。

**其余同轮已知坑**（均归入下方编号清单）：失焦残留屏 ⇒ 移动输入全哑（坑位 126）；存档是 void 世界 ⇒ `observe` 只能用 `entities=` 谓词（坑位 127）；`wait ticks=200` 必 `budget_exhausted`（单意图预算 60 tick，设计如此，坑位 128）；驱动只在空闲态按 mtime 重载 `plan.txt`（改剧本 = 先写 plan、再 stop 上一轮，坑位 129）；neoforge 1.21.1 档出生点 (−497.5, 62.0, 154.5) 是坑 ⇒ 第 1 轮 3 条 `walk_to` 全红（坑位 130）。

### 本轮真机复跑 · T3：编译矩阵 48 档 + 二合一 mod 形态真机（绿 7 + 阻塞 1，2026-12-14）

**步骤 A · 编译矩阵（48 档）—— 只编译 ≠ 真机验证**：

| 批 | 覆盖 | 结果 |
| --- | --- | --- |
| T3a | fabric 15 + quilt 10 = **25 档** | **25/25 COMPILE_OK** |
| T3b | forge 10 + neoforge 11 + liteloader 1 + rift 1 = **23 档** | **22 COMPILE_OK / 0 源码级 FAIL / 1「无构件，未编译」** |

那一档「无构件，未编译」= **`neoforge-1.20.4`**：本机没有 major ≤ 61 的 NeoForge FML 构件 ⇒ **未放宽 `--release`、未造桩**（该档读数 **absent**，不是 0，也不算源码级 FAIL）。

**非严格档 caveat（必须连读，否则会把「编过」读成「对得上」）**：

- `neoforge-1.20.6` —— loader / bus / earlydisplay / mergetool **全为邻近版本**；
- `neoforge 1.21.1 / 1.21.3 / 1.21.5 / 1.21.8 / 1.21.10 / 1.21.11` —— mergetool `2.0.0-api → 2.0.7-api`；
- `forge-1.15.2` 与 `1.16.5` —— eventbus `→ 1.0.0-service`；
- `forge 1.17.1–1.19.4` —— FML 构件**取自 1.20.1 档**；
- JDK8 七档 —— 在 `-source 8 -target 8` 与 `--release 8` **双姿势**下均 0 错 ⇒ core 未用 JDK11+ API。

**54 档全集口径**（真源 = 生成器内表，正文不数档）：

| 类别 | 档数 | 说明 |
| --- | --- | --- |
| 真机实跑过 | **8** | T3 步骤 B 的 8 档（绿 7 + 阻塞 1）；其中 forge 1.20.1 / fabric 1.21.11 / neoforge 1.21.1 三档**同时**有 T2 的解释器路线真机读数 |
| 只编译（54 表内） | **38** | 只到 `COMPILE_OK` —— **只编译 ≠ 真机验证** |
| 未编译 | **1** | `neoforge-1.20.4`（本机无 major ≤ 61 的 NeoForge FML 构件）—— **absent** |
| 从未覆盖 | **7** | neoforge 1.20.1、fabric 26.1 / 26.1.1 / 26.3、neoforge 26.1.1 / 26.1.2、rift 1.13 |
| 合计 | **54** | = 生成器内表 `PLAYTEST_VERIFIED_TIER` 的当前档数（**以生成器现读为准**） |

⚠ **`rift-1.13.2` 属矩阵内、54 档表外**（表内那一档是 `rift 1.13`）⇒ **不是同一档**，别混。

**步骤 B · 二合一 mod 形态真机（绿 7 + 阻塞 1）**：

| 档 | press forward ⇒ Δz | walk_to | 判定 |
| --- | --- | --- | --- |
| fabric-1.20.1 | +4.2000（press3 配对，同秒相邻、无 tp） | `reached=true`，位移 1.75 | **PASS** |
| quilt-1.20.1 | +1.2184（配对两帧 `screen=ExampleScreen` 全程开屏） | `reached=true`，位移 1.75 | **PASS**（附注） |
| fabric-1.21.11 | +33.4871（≈11 格/秒） | `reached=true`，位移 1.75 | **PASS** |
| fabric-26.2 | +2.2（dy=-3.5，Δx=0 ⇒ 纯水平） | `reached=true`，位移 1.68 | **PASS**（附注：Gradle 9.7.1 代替悬空的 9.8.1） |
| forge-1.20.1 | +93.0046（10 秒、yaw=0、无 tp） | `reached=true`，位移 1.75 | **PASS**（附注：`press` 回执 `windowFocused=false` 属判焦误报） |
| neoforge-1.21.1 | +11.3428（12 秒仅 11.3 格 ≈0.94 格/秒，**原因未查明**） | `reached=true`，位移 0.63 | **PASS**（附注：非严格 mergetool 2.0.0 → 2.0.7） |
| neoforge-26.2 | +5.2（Δx=+14.2，dy=-3.5；记录 yaw 恒为 -24.13°，按 MC 朝向公式 (-sin yaw, cos yaw) 应偏 +z，与实测位移方向不自洽（反推约 -69.9°），原因未查明；press 窗口内无 tp） | `reached=true`，位移 4.33 | **PASS**（附注：`look` 回执 `LOOK_UNSUPPORTED` = 实测调用时玩家尚未进场（`mc.player` 为空）⇒ 本次拿不到视角；仓内适配层**已实现** `look`，此非适配层缺陷） |
| **forge-1.12.2** | +11.70（伴随坠落 28 格致死） | **`reached=false`、`DANGER_RETREAT`、`hp=0`** | **FAIL / 阻塞**（见坑位 131） |

**forge-1.12.2 的失败原委**：该档 `open_world` 新建存档返回 `{"status":"failed","code":"EXEC_FAILED","message":"java.lang.NullPointerException"}` —— 适配层给 `WorldSettings` 传了 `null`；**客户端没崩**（`latest.log` 在 NPE 之后仍持续输出到 `00:47:32`）。**失败真因不是这条 NPE**：玩家从出生点 **y=110 坠落 28 格摔死**（`hp=0`、`screen=GuiGameOver`）⇒ `walk_to` 被**模组自身的安全闸**拦下。

**mod 形态 ≠ 解释器路线**：本轮 T3 的 8 档走的是「二合一 mod 形态」（`playtest/core/**` + `playtest/mod/**` 适配层），**不是** `in_jvm_player_agent` 的单文件解释器 ⇒ **不得**用 T3 扩 `PLAYTEST_VERIFIED_TIER`（那张表管的是解释器档）。T3 的真机档由**另一张表** `PLAYTEST_MOD_VERIFIED_TIER` 承载（模组形态真机表，每条带 `route` / `reading` / `asOf`）—— **本节不改那张表**。

### 本轮新增坑位（编号 125–135，2026-12-14 · 本机真机实测）

- **125 · `goto` 失败路径不复位 `gotoTargetSet` / `gotoArrived` / `gotoLastX`（已修；影响所有 `in_jvm_player_agent` 档）**
  **缺陷**：客户端单文件驱动模板里，`goto` 的超时 / 失败分支是 `failIntent(...); return;` —— **不调用 `next()`**；而 `gotoTargetSet` 的**唯一复位点**在 `next()` 内 ⇒ 失败后仍留着旧目标坐标 ⇒ 随后的 `walk_to`（展开为 `goto` 原语）**复用旧目标**，失败文案报的也是**旧目标**的距离。
  **影响面**：**所有 `in_jvm_player_agent` 档**（`playtest-mod/**` core 侧无此问题 —— 缺陷只在客户端单文件驱动模板里）。⚠ T2 那 3 档的「绿」就是**在带此缺陷的驱动上**取得的 —— 别读成无条件通过。
  **处方（已实施）**：失败路径显式复位状态 —— 新增 `resetGotoState()`（清 `gotoTargetSet` / `gotoArrived` / `gotoArrivedDist` / `gotoLastX` / `gotoLastZ` / `gotoStuckCheck` / `gotoClimb`）并在 `failIntent()` 出口调用；`next()` 改为只复位游标与防卡计数、**刻意不清** `gotoArrived` / `gotoArrivedDist`（`find_and_goto` 的 `verdictFor` 在 `next()` 之后才读它）。`failIntent()` 另清 `shotSettleAt` / `newworldFoundAt`，邮箱意图下再 `releaseAll()`。回归断言见 `mcp-server/test-auto-mode.mjs`（fabric 1.21.11 / forge 1.20.1 / neoforge 1.21.1 / forge 1.12.2 四档）。
  **状态**：**已修**（2026-12-14，仓库 commit `1b4f42161`）⇒ T2 那 3 档的「绿」**自此不再附带本缺陷**。
  **证据等级**：源码读数（客户端单文件驱动模板）。

- **126 · 失焦残留屏 ⇒ 移动输入全哑（forge / neoforge 系）**
  **真机**：forge / neoforge 系实例失焦后会留下**残留屏** ⇒ **移动输入全哑**，`walk_to` 必红（坐标不动）。
  **处方**：**先 `screenshot` 把残留屏清掉再走**（顺序不可颠倒）。⚠ 与坑位 47（`pauseOnLostFocus` 要关）、104（暂停屏遮画面）、115（`press` 失焦静默失效）是**不同面**，别互相代换。
  **证据等级**：真机。

- **127 · void 世界存档 ⇒ `observe` 只能用 `entities=` 谓词**
  **真机**：dev 实例的存档是 **void 世界**（没有地形）⇒ 靠方块找目标的路子不可用，`observe` 只能走 **`entities=` 谓词**。
  **处方**：目标断言写实体谓词，别写方块 / 地形类断言。
  **证据等级**：真机。

- **128 · 单意图预算 60 tick ⇒ `wait ticks=200` 必 `budget_exhausted`（设计如此，不是缺陷）**
  **真机**：`wait ticks=200` 在单意图预算（**60 tick**）下必然 `budget_exhausted`。
  **处方**：把等待拆成多条意图，或改用「等条件」而非「等时间」（`waitfor` = 等条件不等时间，见坑位 88）；别把这个红当驱动坏了。
  **证据等级**：真机。

- **129 · 驱动只在空闲态按 mtime 重载 `plan.txt`（改剧本 = 先写 plan、再 stop 上一轮）**
  **真机**：单文件解释器**只在空闲态**按 `plan.txt` 的 mtime 决定是否热载 ⇒ 改了剧本但上一轮还在跑 ⇒ 新剧本不生效。
  **处方**：**先写 `plan.txt`，再 stop 上一轮**（顺序不可颠倒）。
  **证据等级**：真机。

- **130 · neoforge 1.21.1 档的出生点 (−497.5, 62.0, 154.5) 是坑 ⇒ 第 1 轮 3 条 `walk_to` 全红**
  **真机**：该档出生点 **(−497.5, 62.0, 154.5)** 落在坑里 ⇒ 玩家掉到 **y=59** 卡死 ⇒ 第 1 轮 **3 条 `walk_to` 全红**。
  **处方**：剧本加 **goto tp 兜底**（该档实跑的 7 步剧本里就有这 1 步兜底）。
  **剧本变更留痕**：原 6 步中 **5 步逐字保留**、**1 步（`wait 40`）被放长为 `wait 120`**，并**新增** 1 步 goto tp 兜底 ⇒ 实跑 **7 步**（原脚本备份 `_work\plan-neoforge-1.21.1.original.txt`）。
  **证据等级**：真机。

- **131 · forge 1.12.2 适配层的 `open_world` 传 `null` WorldSettings ⇒ NPE（客户端不崩）**
  **状态**：**已修**（2026-12-14，仓库 commit `1b4f42161`）—— forge 1.12.2 / 1.13.2 / 1.14.4 / 1.15.2 与 liteloader 1.12.2 五档适配层的 `openWorld` 不再给 `launchIntegratedServer` / `selectLevel` 传 `null` 的 `WorldSettings`（那是新建存档时 NPE 的直接原因），改为构造创造模式 `WorldSettings`，并在 `level.dat` 已存在时返回 `null` 以复用旧存档；5 档已用真构件 javac 复编译通过（exit 0）并经 `javap` 确认 `newWorldSettings` 进了字节码。**运行期行为仍需真机跑一次 `open_world` 才闭环。**
  **真机**：forge 1.12.2 的 mod 形态 `open_world` 新建存档返回 `{"status":"failed","code":"EXEC_FAILED","message":"java.lang.NullPointerException"}` —— 适配层给 `WorldSettings` 传了 `null`。
  **边界（重要）**：**客户端没崩** —— `latest.log` 在 NPE 之后仍持续输出到 `00:47:32`。
  **失败真因不是这条 NPE**：该档真正失败点是玩家从出生点 **y=110 坠落 28 格摔死**（`hp=0`、`screen=GuiGameOver`）⇒ `walk_to` 被**模组自身的安全闸**拦下（`reached=false` / `DANGER_RETREAT`）。
  **证据等级**：真机。

- **132 · forge / neoforge 的 `press` 回执 `windowFocused=false` 属判焦误报（实测仍有位移）**
  **真机**：forge / neoforge 档 `press` 回执给 `windowFocused=false`，但同一次调用**实测真的产生了位移**（forge 1.20.1 档 `press forward` 10 秒 `Δz=+93.0046`，`yaw=0`、无 tp）。
  **处方**：**别拿 `windowFocused=false` 判「按键没生效」** —— 判据看**坐标真的变了没有**。⚠ 与坑位 115（失焦时 `attack` / `use` 静默失效）**不是同一动作面**：那条讲的是依赖 GLFW 点击计数的动作。
  **证据等级**：真机。

- **133 · neoforge 26.2 档的 `look` 在玩家尚未进场时拿不到视角（`mc.player == null` ⇒ 回执 `LOOK_UNSUPPORTED`）**
  **真机**：neoforge 26.2 档调 `look` 的回执是 `{"status":"failed","code":"LOOK_UNSUPPORTED","message":"本档未实现本机玩家转视角"}` —— message 是 core 的固定文案，**不是**该档缺能力的证据。
  **根因**：仓内适配层**已实现** `look` —— `mcp-server/playtest-mod/adapters/neoforge-26.2/com/bandd/playtest/neoforge262/NeoForgeAdapter.java:432-438` 的 `look(double yaw, double pitch)` 走 `mc.player.setYRot`（yaw）与 `mc.player.setXRot`（pitch），**仅当 `mc.player == null` 时返回 false**；`LOOK_UNSUPPORTED` 的唯一产生点是 `mcp-server/playtest-mod/core/com/bandd/playtest/core/PlaytestCore.java:2174`（`if (!bridge.look(ly, lp)) return error("LOOK_UNSUPPORTED", ...)`）⇒ 语义是「**本次调用拿不到视角**」。本次失败的真实原因是**调用时玩家尚未进场**（`mc.player` 为空）。
  **时序证据**：`F:\mc-skill-temp\t3\b\mod-neoforge-26.2\status.json`（mtime 00:56:27）`ready=false` / `clientPhase="connecting"` → 同目录 `look.json`（00:56:35）失败 → 首份 `player.present=true` 是同目录 `state-before.json`（00:57:08）⇒ 失败时玩家确实还没进场。
  **副本一致性**：实跑用的生成副本 `F:\mc-skill-temp\t3\b\src\neoforge-26.2\com\bandd\playtest\neoforge262\NeoForgeAdapter.java` 与仓内副本 **SHA256 相同**（`7C8AB24F…C957`，57,549 B）⇒ 「实跑那份没实现 `look`」不成立。
  **边界**：该档的 `walk_to` 仍然 `reached=true`（位移 4.33）⇒ **朝向不是位移的前提**，别因为这一次 `look` 拿不到视角就判整档红。
  **处方**：调 `look` 前先确认玩家已进场（`player.present=true`）；收到 `LOOK_UNSUPPORTED` 先按时序核对，再判断是不是真缺能力。
  **证据等级**：源码读数 + 真机（时序）+ 字节级副本比对。

- **134 · 26.2 档的 Gradle wrapper 钉的 9.8.1 dist 悬空 ⇒ 实跑改用 9.7.1**
  **事实**：`fabric/26.2/scaffold/gradle/wrapper/gradle-wrapper.properties` 的 `distributionUrl` 钉的是 **`gradle-9.8.1-bin.zip`**（该 dist **悬空**，取不到）。
  **实跑**：fabric 26.2 档的真机跑的是 **Gradle 9.7.1**（代替悬空的 9.8.1）；26.2 的其余档改用 **scaffold 工程**。
  **处方**：26.2 档取 wrapper 时按 **9.7.1** 钉，或改用仓内 scaffold 工程。
  **证据等级**：仓内文件读数 + 真机。

- **135 · 26.2 scaffold 的 `fabric-api` 依赖行是注释掉的（mod 形态实例的前置）**
  **事实**：`fabric/26.2/scaffold/build.gradle` 第 27 行的 `implementation "net.fabricmc.fabric-api:fabric-api:${project.fabric_api_version}"` **整行是注释掉的** ⇒ 依赖它的模组**装载不了**。
  **处方**：需要它的实例把该行解开注释，且用 **`implementation`**（**不是 `modImplementation`** —— 见本文「五个『一定会撞』的坑」第 6 条）。
  **边界**：本轮 fabric 26.2 的真机绿档**未撞上**这条前置（该档实跑通过）。
  **证据等级**：仓内文件读数（+ 本轮真机绿档未触发）。

> **本组（125–135）的来源与边界**：来自 2026-12-14 本机真机实测（T2 = `in_jvm_player_agent` 单文件解释器路线 3 档；T3 = 编译矩阵 48 档 + 二合一 mod 形态真机 8 档）。**只编译 ≠ 真机验证**；**absent 读数按 absent 写**；**mod 形态 ≠ 解释器路线**（不得用 T3 扩 `PLAYTEST_VERIFIED_TIER`）。⚠ **状态更新（2026-12-14）**：坑位 125 的驱动缺陷与坑位 131 的适配层 NPE **已修**（仓库 commit `1b4f42161`），相关「绿」的追认见对应条目。

### 本轮真机复跑 · T4b：从未覆盖档补跑 + 路线2 扩面（2026-12-14）

> ⚠ **T4e 复算（2026-12-15）**：判读器修好后，本节的 **r2-fabric-1.21.1 与 r2-quilt-1.21.1 两档在工具口径下读 `fail`**（末轮 `wait:budget_exhausted` —— 坑位 128 的用法问题；实质核验意图全 PASS）⇒ 待更正或重跑。详见 **T4e 节**。

**本轮新增 7 个真机绿档 + 4 档未完成**（证据根 `F:\mc-skill-playtest\T4b-20261214\`）。⚠ 本轮两个执行子代理在收尾阶段被**账户 Token Plan 用量上限**中断 ⇒ 撤除复核与报告由主控补做；未跑档一律标未跑，**不判绿**。

| 档 | 路线 | 判定 | 关键读数（原文） |
|---|---|---|---|
| fabric 1.16.5 | 路线2 | **真机绿** | exit-code=0（`30 0D 0A`）、`qa.log` 25 行 / DONE 1 / ERROR 0、rounds 末轮 ok=true（steps=7 done=6）；`scan: entities hits=18 nearest=minecraft:cow@-237.52,69.69,130.64 d=25.87`；`goto arrived dist=2.88 @ -224.38,66.75,154.50`；`walk_to -> PASS :: dist=2.76 tol=3.00 traveled=3.24 min=3.00`；截图 282373 B |
| fabric 26.1 | 路线2 | **真机绿** | exit-code=0、qa.log 23 行 / DONE 1 / ERROR 0、rounds 末轮 ok=true（steps=2 done=1）；`scan: blocks hits=747 nearest=minecraft:grass_block@-35, 66, -46 d=5.32`；`goto arrived dist=2.96 @ -27.46,67.89,-45.50`；`walk_to -> PASS :: dist=2.81 traveled=3.19 min=3.00`；截图 302287 B。⚠ `steps=2` 是路线2 的形态（plan 只有 `wait 1200` + `waitintent`，意图逐条从邮箱投递），**不等于证据少** |
| neoforge 1.20.4 | 路线1 | **真机绿** | exit-code=0、qa.log 9 行 / DONE 1（round 5, 9 步）/ ERROR 0、rounds 5 轮末轮 ok=true（steps=9 done=9）；`cmd-receipt ... result=12`；`assert scan_entities -> PASS :: entities hits=12 nearest=minecraft:villager@-1809.50,79.56,1780.31 d=14.51`；`blocks hits=72 dirt_path` |
| neoforge 1.21.3 | 路线1 | **真机绿** | exit-code=0、qa.log 12 行 / DONE 1（round 5, 11 步）/ ERROR 0、rounds 5 轮 failedRounds=0 末轮 ok=true；`cmd-receipt ... result=8`；`assert scan_entities -> PASS :: entities hits=8 nearest=minecraft:villager@4703.59,136.00,4687.95 d=1.06`；D9 观测：`WARN land: 落点位于水中（minecraft:water @ y=51.00）` |
| neoforge 1.21.5 | 路线1 | **真机绿（村庄口径）** | exit-code=0、qa.log 12 行 / DONE 1（round 4, 11 步）/ ERROR 0、rounds 4 轮末轮 ok=true；`cmd-receipt ... result=8`；`assert scan_entities -> PASS :: entities hits=8`。⚠ movement 仍 `delta=1.20 min=5.00` 未达阈值 ⇒ 移动原语**未**判绿 |
| fabric 1.21.1 | 路线2 | **真机绿** | 官方 `inspect_playtest_evidence` → `verdict=pass`，reasons 四条齐（exit-code=0 / state.json=present / qa.log 含 1 条 DONE 无 ERROR / rounds 末轮 ok=true）；六拒绝码齐；`observe entities hits=2 ... d=2.00`、`inventory slot 0 命中`、截图 213038 B、`walk_to -> PASS` |
| quilt 1.21.1 | 路线2 | **真机绿** | exit-code=0、qa.log 38 行 / DONE 1 / ERROR 0、rounds 末轮 ok=true（steps=6 done=5）；`goto arrived dist=2.70 @ 54.32,140.91,739.32`；`walk_to -> PASS :: dist=2.27 tol=3.00 traveled=7.58 min=6.85`；`inventory slot 0 命中`；截图 215663 B |
| fabric 26.1.1 / fabric 26.3 / neoforge 26.1.1 / neoforge 26.1.2 | 路线2（计划） | **本批次四档全部 absent**；后续补跑结果见 **T4c 节** | 本批次：fabric 26.1.1 的 `walk_to` 失败（卡树叶丛，仅移动 0.2 格）后改「新建世界」重跑时被配额中断；其余三档未起客户端。exit-code / qa.log / rounds **全部 absent**（不是 0） |

**撤除复核（主控补做）**：本轮 5 档停在「已装驱动、未撤除」状态（quilt 1.21.1、forge 1.20.4、fabric 26.1.1、fabric 26.3、neoforge 26.1.2）⇒ 驱动文件已删、挂载文件按进场备份**逐字节还原**（sha256 与备份一致，还原后 `playtest` 关键字命中 0）、`session.lock` 已删、**撤除后复编译 5/5 BUILD SUCCESSFUL**；MC 客户端 JVM 残留 0、`run\mods` 注入 jar 残留 0。

**口径**：本轮 7 个绿档走的是**路线1 / 路线2（解释器路线）** ⇒ 真机事实进本台账；**不进** `PLAYTEST_MOD_VERIFIED_TIER`（那是 mod 形态表），**不得**据此改 `PLAYTEST_VERIFIED_TIER` 的语义（那张表是 54 档的编译覆盖真源）。

### 本轮新增坑位（编号 136–142，2026-12-14 · 本机真机实测）

- **136 · `qa.log` 每轮重写 ⇒ 早期轮次的 `[QA]` 原文只能从 `rounds.jsonl` 或归档日志取**
  **真机**：路线1 的 `qa.log` **每轮被重写**（只保留最后一轮内容）⇒ 探索轮里的断言原文会消失。
  **处方**：要留早期轮次原文，**跑完立刻归档**（本轮做法：`qa-round4-D9-water-land.log` / `qa-round3-moved-FAIL.log` / `qa-round4-village-green.log`）。
  **证据等级**：真机。

- **137 · 「本机无构件」这类结论会过期 —— neoforge 1.20.4 的构件其实可用**
  **真机**：neoforge 1.20.4 此前被记为「无 major≤61 的 NeoForge FML 构件，连编译都没做」；本轮实测 `neoforge:20.4.251` + `mergetool:2.0.2` **均已缓存**，真机跑通并判绿。
  **坑**：首次编译曾因 `mergetool-2.0.2-api.jar` **走本机代理时 TLS 握手失败**而红 —— 这是**传输问题**，不是缺件（改直连即通过；本机 DNS 由 TUN fake-IP 解析）。
  **处方**：报「无构件」前先**实查缓存目录**；把代理握手失败与「构件不存在」分开表述。
  **证据等级**：真机 + 缓存实查。

- **138 · 「村庄扫不到村民」可能是那个村庄本身是空村（不是驱动坏了）**
  **真机**：neoforge 1.21.3 定位到的 plains 村庄，服务端 `execute if entity @e[type=minecraft:villager,distance=..120]` 实测 **0 村民**；换 taiga / desert / savanna / snowy 村庄分别有 8 / 8 / 4 / 13 个村民 ⇒ 判绿通过。
  **处方**：村庄断言连续失败时，**先在服务端数一次村民**（`execute if entity`），再怀疑驱动；空村换村即可（`locate` 会给多个候选）。
  **证据等级**：真机。

- **139 · `MAILBOX_BUSY` 需重试循环才撞得上（驱动消费邮箱太快）**
  **真机**：单次投第三条意图通常**不会**触发 `MAILBOX_BUSY` —— 驱动在两次投送之间就把邮箱消费掉了。
  **处方**：用**带间隔的重试循环**连续投递，直到回执给出 `MAILBOX_BUSY`（或先投 `wait ticks=200` 把驱动按在等待里，再投后两条）。
  **证据等级**：真机。

- **140 · 26.x 档的出生点可能卡在树叶丛 ⇒ `walk_to` 只移动 0.2 格**
  **真机**：fabric 26.1.1 首轮 `walk_to` 失败，玩家卡在树叶丛中，位移仅 0.2 格。
  **处方**：换「新建世界」落点，或先用 `goto` / `tp` 落到空地再走；别把它当驱动失效。
  **证据等级**：真机。

- **141 · neoforge 1.21.5 的移动原语仍未定性（上游 NPE 本轮未复现）**
  **真机**：1.21.5 档村庄断言**已绿**（8 村民）、上游 `BlockDropsEvent.getDrops()` NPE 本轮**未复现**（未崩服）；但 movement 仍是 `delta=1.20 min=5.00`（未达阈值）⇒ **移动原语在该档仍未验证**。
  **边界**：本档的「绿」是**村庄口径**，不得写成「该档移动已验证」。
  **证据等级**：真机。

- **142 · 执行被中断（配额 / 断电 / 超时）会留下「已装驱动、未撤除」的现场**
  **真机**：本轮两个执行子代理被账户 Token Plan 用量上限打断时，有 **5 档**停在「已装驱动、未撤除」状态（驱动文件在位、挂载文件被改、`session.lock` 在位）。
  **处方**：**撤除必须独立复核**，不能信任「跑完即已撤除」；收尾要逐项查：驱动文件、`register()` 行、挂载文件 sha256 前后、`session.lock`、客户端 JVM、撤除后复编译。
  **证据等级**：真机（本轮主控复核 5 档全部清干净并复编译通过）。

> **本组（136–142）的来源与边界**：来自 2026-12-14 T4b 批次本机真机实测（6 档从未覆盖补跑 + 3 档重评估 + 3 档路线2 扩面）。**只编译 ≠ 真机验证**；**absent 读数按 absent 写**；**mod 形态 ≠ 解释器路线**；本轮绿档只进本台账，**不改** `PLAYTEST_MOD_VERIFIED_TIER`。
### 本轮真机复跑 · T4c：补跑收尾（2026-12-15）

**本节新增真机绿档：fabric 26.3、neoforge 26.1.2、forge 1.20.4（路线2）、fabric 26.1.1、neoforge 26.1.1**。证据根有两个：`F:\mc-skill-playtest\T4b-20261214\`（前四档）与 `F:\mc-skill-playtest\T5-20261215\neoforge-26.1.1\`（neoforge 26.1.1 新建批次）；逐档读数与撤除复核见 `F:\mc-skill-temp\reports\RESULT-uncov-6tiers.md` §7–§8、`F:\mc-skill-temp\reports\RESULT-reeval-route2.md` §7、`F:\mc-skill-temp\reports\RESULT-neoforge-26.1.1.md`。

| 档 | 路线 | 判定 | 关键读数（原文） |
|---|---|---|---|
| fabric 26.3 | 路线2 | **真机绿** | exit-code=0（`30 0D 0A`）、qa.log 31 行 / DONE 1 / ERROR 0、rounds 末轮 ok=true（steps=9 done=8 intents=4）；`scan: blocks hits=1252 nearest=minecraft:grass_block@-985, 63, -1337 d=0.50`；`scan: blocks hits=131 nearest=minecraft:oak_log@-985, 67, -1349 d=12.50`（最近树干 12.5 格 ⇒ 不在树丛里）；`goto arrived dist=2.80 @ -981.70,64.00,-1336.11`；`walk_to -> PASS :: dist=2.68 tol=3.00 traveled=3.31 min=2.99`；截图 440270 B |
| neoforge 26.1.2 | 路线2 | **真机绿**（本轮**首次起客户端**） | exit-code=0、qa.log 19 行 / DONE 1（round 5）/ ERROR 0、rounds 5 轮末轮 ok=true（steps=2 done=1 intents=4）；`scan: blocks hits=1139 nearest=minecraft:grass_block@-28, 65, -4 d=0.63`；`goto arrived dist=2.80 @ -30.30,66.00,-3.50`；`walk_to -> PASS :: dist=2.68 tol=3.00 traveled=3.31 min=2.99`；截图 326190 B |
| forge 1.20.4 | 路线2 | **真机绿** | exit-code=0（`48 13 10`）、qa.log DONE 1 / ERROR 0、rounds 1 轮末轮 ok=true（steps=6 done=5 intents=5，5 条 intent **全 ok=true**）；`scan: entities hits=4 nearest=basemod:example_entity@49.17,140.91,739.48 d=2.00`；`goto arrived dist=2.70 @ 54.32,140.91,739.32`；`walk_to -> PASS :: dist=2.27 tol=3.00 traveled=7.58 min=6.85`；`inventory -> PASS :: slot 0 expect=basemod:example_item got=basemod:example_item`；**六拒绝码齐**；截图 283458 B |
| fabric 26.1.1 | 路线2 | **真机绿**（此前判未绿，重跑转绿） | exit-code=0（`48 13 10`）、qa.log 32 行 / DONE 1 / ERROR 0、rounds 3 轮末轮 ok=true（steps=12 done=11 intents=4，**4 条 intent 全 ok=true**）；`observe -> PASS :: entities=n/a blocks=hit`；`goto x=4.4 z=8.5 tol=3` → `walk_to -> PASS :: dist=2.83 tol=3.00 traveled=3.14 min=2.98`；`stop -> PASS :: stop requested`；官方 `inspect_playtest_evidence` → `ok=true, verdict="pass"`；截图 `2026-12-15_11.43.28.png` 133367 B |
| neoforge 26.1.1 | 路线2 | **真机绿**（上游仅 beta 构件 `26.1.1.15-beta`） | exit-code=0（`48 13 10`）、qa.log 29 行 / DONE 1（round 4）/ ERROR 0、rounds 4 轮末轮 ok=true（steps=8 done=7 intents=4，**4 条 intent 全 ok=true**）；round 4 前置 `fly on=true` → `goto arrived dist=0.91 @ 6.10,67.96,8.64` → `fly on=false` → `land y=68.00`；`scan: blocks hits=834 nearest=minecraft:grass_block@7, 66, 7 d=1.55`；`goto arrived dist=2.92 @ 6.22,67.77,7.90` → `walk_to -> PASS :: dist=2.80 tol=3.00 traveled=1.30 min=1.10`；官方 `inspect_playtest_evidence` → `ok=true, verdict="pass"`；截图 `2026-12-15_12.10.23.png` 399348 B |

⚠ **三档都是路线1 / 路线2（解释器路线）** ⇒ 真机事实只进本台账；**不进** `PLAYTEST_MOD_VERIFIED_TIER`（那是 mod 形态表），**不得**据此改 `PLAYTEST_VERIFIED_TIER` 的语义（那张表是 54 档编译覆盖真源）。

### 本轮新增坑位（编号 143–155，2026-12-15 · 本机真机实测）

- **143 · Forge 1.20.4：世界里原版骷髅摔死掉战利品会触发 Forge 断言崩服（与 driver 无关）**
  **真机**：forge 1.20.4 路线2 前两次尝试客户端崩服，崩溃原文：
  ```
  java.lang.IllegalStateException: Can not retrieve LootModifierManager until resources have loaded once.
    at net.minecraftforge.common.ForgeInternalHandler.getLootModifierManager(ForgeInternalHandler.java:110)
    at net.minecraft.world.entity.monster.Skeleton.tick(Skeleton.java:64)
  Entity Type: minecraft:skeleton (net.minecraft.world.entity.monster.Skeleton)
  ```
  **处方**：崩的是 **Forge 自己的 loot 管线**，不是 driver 坏；可把该世界 `level.dat` 的游戏规则 `doMobLoot` 置 `false` 规避。
  ⚠ **该规避不持久化（坑中坑）**：改过的那份只留在 `level.dat_old`（`doMobLoot=false`），MC 退出时重写的 `level.dat` 读出的是 `doMobLoot=true` ⇒ **下次跑同一世界仍可能复现**，必须重新改并当场确认生效。
  **证据等级**：真机（两份崩溃报告 + 第三次绿档）。

- **144 · 26.x 档出生点可能落在树冠上；`find_and_goto` 回 PASS 也可能没把人挪走**
  **真机**：neoforge 26.1.2 玩家出生在 `(-21.5, 69.0, -3.5)`，脚下是 y=68 的 `oak_leaves`；`find_and_goto{block=minecraft:grass_block, tol=1, fly=0}` 回 `found=true at=minecraft:grass_block dist=1.00 onGround=true`，**但玩家没动**（扫到的最近 grass_block 恰在树冠正下方，`goto` 一步就「arrived dist=1.00」）。
  **处方**：`find_and_goto` 的 PASS **不等于「站到实地上了」** —— 要看落点 y 与脚下方块；树冠上要先走/落到地面再 `walk_to`。
  **证据等级**：真机。

- **145 · `cmd` 步的服务端回执用合成命令源 ⇒ `@s` 解析不了（strict_survival 档不能靠 `cmd` 做位移）**
  **真机**：neoforge 26.1.2 的 `cmd tp @s -25.5 67 -3.5` 回执 `{"success":false,"errorType":"parse","executedAs":"server_player"}` ⇒ 玩家仍在树冠。
  **根因**：driver `cmd` 步用 `sp.createCommandSourceStack().withSource(sink)` **合成命令源**，该源里 `@s` 选择器解析不了。
  **处方**：位移走 plan 级 `goto`（走客户端聊天通道那条 `tp=1` 会固定 tp 到 y=140，生存档会摔死）；**别把 `cmd` 的 parse 失败当成驱动缺陷**。
  **证据等级**：真机（上游缺陷，已定位）。

- **146 · 判绿口径：`rounds.jsonl` 顶层 `ok=true` 不等于该轮绿**
  **真机**：fabric 26.1.1 上一轮末轮顶层写 `ok=true`，但 `intentLog` 里 `walk_to` 是 `"ok": false, "failure": "goto_timeout"` ⇒ **该档仍不判绿**。
  **处方**：判绿要**同时**校验末轮**每条 intent 的 `ok`**；顶层 `ok` 只代表「本轮跑完了」。
  **证据等级**：真机（本轮据此把 fabric 26.1.1 从「绿」改判为未绿并重跑）。

- **147 · 证据目录可能被**别档会话**写串 ⇒ 判读前必须核对 `intentLog` 里的 `testId` / `params`**
  **真机**：fabric 26.1.1 目录里 2026-12-14 21:57 那轮的 `rounds.jsonl`，`intentLog` 的 `params` 写的是 `testId=t4b-neoforge-26.1.2` ⇒ **那轮跑的是 neoforge 的意图链**，落进了 fabric 档的证据目录（早前据此得出的「fabric 玩家东面被挡」结论其实是把 neoforge 落点坐标套到了 fabric 世界上）。
  **处方**：判绿前逐轮核对 `intentLog[].params` 里的 `testId` 与本档一致；发现串档就**归档旧件**（本轮做法：整目录移到 `old\prev-20261214-2157\`）再重跑，别拿串档读数当本档结论。
  **证据等级**：真机（本轮实查 `old\prev-20261214-2157\rounds.jsonl` 确认）。

- **148 · `WATCH_PLAN=true` 时每轮必须以 `stop` 意图收尾，否则停在 `waitintent` 到 max tick 判红**
  **真机**：热载剧本的路线2 档，若一轮走完 4 条意图后不发 `stop`，驱动会一直守在 `waitintent`，到 max tick 判红。
  **处方**：每个 round 的收尾固定是 `stop`；轮次之间用「上一轮 `stop` → 热载新 plan → 下一轮」的方式切。
  **证据等级**：真机。

- **149 · `reject-seq` 类脚本会在证据目录里留下 `intent.json` ⇒ 判读前必须清**
  **真机**：跑六拒绝码序列时，脚本在证据目录写下 `intent.json`（`06a` 那一步），判读前不清会把无关件混进证据目录。
  **处方**：拒绝码测试**放到判读之后**做，或做完立刻删掉残留 `intent.json`；另外 `reject-seq.mjs` 的路径是**硬编码别档**的，要用得先另存副本改路径。
  **证据等级**：真机。

- **150 · 客户端夜天出生 ⇒ 首轮截图全黑（看起来像「画面卡死」）**
  **真机**：fabric 26.1.1 首轮出生在夜里，截图几乎全黑。
  **处方**：侦察地形前先把时间设成白天（`cmd time set day`，注意 `cmd` 步的 `@s` 限制见坑位 145）或等天亮再 `screenshot`；**别把黑屏当失焦/渲染故障**。
  **证据等级**：真机。
- **151 · 世界 DataVersion 跨档不兼容：高版本世界低版本客户端直接拒开**
  **真机**：neoforge 26.1.1 档工程里的 `playtest_demo` 是 **26.1.2** 建的（DataVersion **4790**），而 MC 26.1.1 对应 **4788** ⇒ 客户端拒开该世界。逐档实测：26.1=4786 / **26.1.1=4788** / 26.1.2=4790。
  **处方**：跨档复用存档前**先比 DataVersion**；低版本档要用**同版本建的存档**（本轮解法：换成 fabric-26.1.1 档建的 4788 存档）。别把「客户端起不来 / 进不去世界」误判成驱动或构件问题。
  **证据等级**：真机（NBT 实读 + 客户端拒开）。

- **152 · driver 的 `fly` 步只认 `on=0/1`，写 `fly off` 会落回缺省 1（仍是开）**
  **真机**：neoforge 26.1.1 档写 `fly off` 后，后续 `land` 一直等到超时判红（round 2 即如此）。
  **处方**：关飞行必须写 **`fly on=0`**（`fly on=true` 开）。`off` 不是合法取值，会被当成缺省。
  **证据等级**：真机。

- **153 · 一轮内只要有 intent 失败，该轮就不可判绿（必须重开一轮全绿）**
  **真机**：neoforge 26.1.1 的 round 3 里先后有 5 条 intent 失败、后来 `walk_to` 虽 PASS，但该轮 `intentLog` 仍含失败条 ⇒ 该轮不算绿；round 4 重新开一轮、4 条 intent 全 PASS 才判绿。
  **处方**：**判绿只看「全部 intent 都 ok=true 的那一轮」**；探索轮即使后来成功，也不能拿它当绿（与坑位 146 同源，但这条讲的是轮内混账）。
  **证据等级**：真机。

- **154 · 26.1 / 26.1.1 / 26.3 线的 NeoForge **上游只有 beta 构件**；`maven.neoforged.net` DNS 污染须走代理**
  **真机**：本轮实查 maven 元数据 —— 正式版只有 `26.1.2.114` / `26.2.0.88` / `26.3.0.43`；**MC 26.1 ⇒ `26.1.0.19-beta`、MC 26.1.1 ⇒ `26.1.1.15-beta`、MC 26.3 ⇒ `26.3.0.43-beta`（全为 beta，上游无正式版）**。MC 26.1.1 的构件 `neoforge-26.1.1.15-beta-universal.jar` 实测 HTTP 200 / 7 496 005 B，其 pom 依赖 `neoform:26.1.1-1`（⇒ MC 26.1.1），运行期日志 `NeoForge mod loading, version 26.1.1.15-beta, for MC 26.1.1`。
  **处方**：这三条线的档**只能用 beta 构件**，台账/报告里要写明「beta 构件」这一证据等级边界（不等于上游正式版）；取构件时 `maven.neoforged.net` 直连会 21 s 超时，**须走代理 `127.0.0.1:7897`**（Mojang 侧反而可直连）。
  **证据等级**：真机（构件下载 + 运行期加载日志 + maven 元数据实查）。
> **追认 142（本组实例）**：本轮开工前实测，fabric 26.1.1 再次停在「已装驱动、未撤除」现场 —— 驱动文件在位、`register()` 行在位、`session.lock` 在位 ⇒ 坑位 142 的「撤除必须独立复核」不是客套话，**每次开工前先扫一遍残留**。

- **155 · 门脚本打「缺件 SKIP」时，先查**定位器**再查缓存**（否则会把「扫描面没覆盖」误读成「本机没件」）**
  **真机**：`assert-playtest-driver-compiles.mjs` 长期对 quilt/1.18.2、quilt/1.19.4、fabric/1.18.2、fabric/1.19.4 打 `SKIP(缺件) :: jar=ABSENT javac=ok` ⇒ 4 档恒 0 真跑。**但构件一直都在**：`F:\MOD_TEST\caches\fabric-loom\…\minecraft-merged-1.18.2-net.fabricmc.yarn.1_18_2.1.18.2+build.4-v2.jar`、`…1.19.4-net.fabricmc.yarn.1_19_4.1.19.4+build.2-v2.jar`，quilt 两档同款件在 `F:\MOD_TEST\caches\quilt-loom\` 下。三处缺口：① 只扫 `~/.gradle/caches/fabric-loom`（本机 loom 缓存在 `F:/MOD_TEST/caches`）；② 只认 1.14.4/1.16.5 一代命名（`-mapped-net.fabricmc.yarn-<ver>+build.18-v2.jar`），**认不出 1.18/1.19 一代的新命名**；③ **quilt 的缓存根 `quilt-loom` 从没被扫过**。
  **第二处坑（选错构件 = 真编译假红）**：MC 库件不能「把 `com.mojang` 名下的 jar 全量并进 classpath」—— 本机缓存里 brigadier 有 1.0.14 / 1.0.17 / 1.0.18 / 1.1.8 / 1.2.9 / 1.3.10 / 1.3.11 七个版本，javac 只认 classpath 上**第一个** ⇒ 挑错版本就报一堆与生成物无关的错。修法：按该 MC 版的官方 manifest（loom 缓存里的 `minecraft-info.json`）**逐条精确取**（1.18.2 ⇒ brigadier 1.0.18 / datafixerupper 4.1.27 / authlib 3.3.39；1.19.4 ⇒ brigadier 1.0.18 / datafixerupper 6.0.6 / authlib 3.18.38），manifest 取不到再退回旧口径。
  **第三处坑（选到中间名件）**：同目录另有 `minecraft-merged-intermediary-<ver>-…jar`（实测 6352 个 `class_*` 中间名类）⇒ 拿它对 yarn 名编译必挂；定位器必须**显式排除 intermediary**。
  **处方**：① 门脚本**打印它扫的面**（现在会打印 Gradle 根候选 + javac 候选 + 逐档选中的 jar 绝对路径），别让「SKIP」直接等于「没件」；② 选 named jar 时确认**不是 intermediary**；③ 库件按 manifest 精确取，别全量并入；④ 长 classpath 走 `@argfile`（Windows 命令行约 32k 会截断），javac 加 `-proc:none`。
  **验证**：修后默认档与 `--require` **两遍都是 4/4 真编译、SKIP=0、rc=0**（改前 `--require` exit 2）；反向投毒验证：清空 `-cp` 后同 javac 报 `package net.minecraft.client does not exist` ⇒ 绿灯确实依赖真 MC jar。
  **证据等级**：真机（真 javac 真编译 4/4 + 反向投毒）。
> **追认 155 的适用范围**：本条是**门脚本自身**的定位缺口，与「构件不存在」是两回事 —— 报「缺件」前先看脚本扫的是哪个根、认哪种命名。
### 本轮真机复跑 · T4d：补齐「明确未做」四项（2026-12-15）

**本节把上一节列为「明确未做 / 仍未定性」的四项逐条收口**：① neoforge 1.21.5 的移动原语定性（见本节末）；② **mod 适配层 `openWorld` 的运行期闭环**（本节主体）；③ `assert-playtest-driver-compiles` 的 4 档假 SKIP 收口（坑位 155）；④ `mcp-server/test-scripts.mjs` **总门链**（本轮首次取得读数）。

#### 0. neoforge 1.21.5 移动原语定性 —— **结论（A）：移动原语可用**，此前失败是**落点被墙遮挡**

**上一节的遗留**：neoforge 1.21.5 的「绿」是**村庄口径**，移动原语一直未定性（`delta=1.20 < min=5.00`）。本轮在 neoforge 1.21.5 与 **neoforge 1.21.3 对照档**上各跑 9 / 3 轮，结论如下。

**1.21.5 各轮读数**（`min=5.00` 阈值未动）：

| 轮 | 条件 | 读数 |
|---|---|---|
| R1 | recon：定位平原 | 绿（平原 `[4768, 119, 4817]`） |
| R2 | 1.21.3 对照脚本原样复刻（村庄内） | FAIL `delta=0.20` |
| **R3** | **开阔平原步行**（`fly on=1` → `teleport` → `fly on=0` → `land y=96.00` → `wait 60` → `scan` → `look yaw=0` → `move forward 60`） | **PASS `delta=12.14`** |
| R4 | 村庄落点 yaw=0 | FAIL `delta=1.20`（**与 T4b round 3 逐位一致**） |
| R5 | 村庄落点 yaw=180 | FAIL `delta=2.20` |
| R6 | 村庄落点 yaw=90 | FAIL `delta=0.20` |
| **R7** | 村庄落点 yaw=270（唯一开阔方向） | **PASS `delta=5.20`** |
| R8 | `fly on=1` **早于** `cmd gamemode creative` | FAIL `delta=0.00` |
| **R9** | 同 R8 但 `gamemode creative` 在前 | **PASS `delta=48.89`** |

**对照组 neoforge 1.21.3**（同机、同 JDK 21、同驱动生成物、同阈值、同一片平原 `[4768, 115/119, 4816/4817]`）：C1 步行 **PASS `delta=12.15`**；C2 飞行 **PASS `delta=19.50`**。

⇒ **同机同脚本：1.21.3 = 12.15 vs 1.21.5 = 12.14**，几乎逐位一致 ⇒ **移动原语在 1.21.5 可用**。

**差分与根因**：
- **驱动层无差异**：1.21.5 与 1.21.3 的生成物 `PlaytestQaDriver.java` 逐行 diff **只差 4 行**（全是注释与路径：26 版注释、1.28 签名注释、EVIDENCE_DIR、PLAN_FILE 提示），**移动原语代码（`press()` → `options.keyUp.setDown(down)`、`move` 步、`assert moved` 比较器）字节级一致**。
- **vanilla 层无差异**：两档 `KeyMapping.setDown/isDown` 逐行同形，采样路径都是 `KeyboardInput.tick()` → `options.keyUp.isDown()`（1.21.5 只把冲量改成归一化 `moveVector`）⇒ **改写表 / API 面 / 事件栈都不是根因**。
- **真根因（两条）**：① **落点在四面墙围起的暗处空间**（截图实证：`2026-12-15_16.58.44.png` 村庄 yaw=0 前视是墙）⇒ 同档四向 delta 分化剧烈（0.20 / 1.20 / 2.20 / 5.20）；② **`fly on=1` 必须晚于 `cmd gamemode creative`**，否则服务端复位 `flying`（mayfly=false）⇒ R8 delta=0.00。

**⇒ 台账口径更新**：neoforge 1.21.5 的「绿」此前限定为**村庄口径**；本轮起，**该档移动原语亦已验证可用**（开阔地面 `delta=12.14`，与 1.21.3 对照 12.15 一致）。

**撤除复核（主控复核）**：两档 `src` 内 `PlaytestQaDriver` 命中 **0**、`run\mods` **0**、`session.lock` **0**、挂载文件已还原且 sha256 与进场前逐字节一致、无残留 MC java 进程；撤除后 1.21.5 **真实 javac 重跑 BUILD SUCCESSFUL**（20 class）、1.21.3 BUILD SUCCESSFUL。证据：`F:\mc-skill-playtest\T6-20261215\neoforge-1.21.5-move\` 与 `…\neoforge-1.21.3-move\`（各含 `rounds-readings.md` 全轮 plan 与 `[QA]` 原文留档）。

#### 1. mod 形态 `openWorld` 运行期闭环 —— **forge 1.12.2（被修的那一档）**

**背景**：仓库 commit `1b4f42161` 给 **legacy forge 家族五档**（forge 1.12.2 / 1.13.2 / 1.14.4 / 1.15.2 + liteloader 1.12.2）的 **mod 适配层** `openWorld` 补了 `newWorldSettings(...)`（原写法 `launchIntegratedServer(worldName, worldName, null)` 传 null WorldSettings ⇒ 新存档 NPE）。此前只证到**编译期**（真构件 javac exit 0 + `javap` 确认 `newWorldSettings` 进字节码），**运行期从未真跑过**。

**本轮跑法（forge 1.12.2 / MC 1.12.2-14.23.5.2847 / FG2.3 / Gradle 4.9 / Zulu JDK8）**：
- 把仓库 mod 形态源码打成 jar 装进 `run\mods\bandd_playtest-forge-1.12.2.jar`（192 608 B，51 class + mcmod.info）；**打包前 23/23 源文件 sha256 与仓库工作区逐字节一致**，并对装入的 jar `javap` 确认 `newWorldSettings` / `launchIntegratedServer` / `WorldSettings` **都在字节码里**。
- 通过 HTTP 动作 `open_world` 触发适配层造世界（mod 形态**没有** `newworld` 动词，造世界走 HTTP `open_world`）。

**运行期硬证据**：
- 动作回执：`{"status":"ok","data":{"world":"qa_modform_1122"},"action":"open_world"}`（新建 + 重开各一次，都 ok）。
- `qa.log`：`[QA] open_world: qa_modform_1122`；客户端日志 `Unloading dimension 0 (playtest_demo)` → `Loading dimension 0 (qa_modform_1122)` → `Preparing spawn area` ⇒ **世界真被造出来并进去了**。
- **新存档产物**：`run\saves\qa_modform_1122\level.dat` 12 452 → **13 181 B**，`region\` 4 个文件共 **3 309 568 B**，playerdata/统计齐。
- **level.dat 的 NBT 正是 `newWorldSettings` 的产物**：`LevelName=qa_modform_1122`、`GameType=1(creative)`、`allowCommands=1`、`RandomSeed=0`、`initialized=1` ⇒ 对应 `new WorldSettings(0L, CREATIVE, …).enableCommands()`。
- 玩家读数：`present=true`、坐标 **(49.5, 65.0, 173.5)**、`health=20`、`onGround=true`、`dimension=overworld`、`gameMode=creative`、`cheats=true`；服务端 `logged in … at (49.5, 65.0, 173.5)`。
- 截图 2 张：`2026-12-15_16.40.09.png` 148 677 B、`2026-12-15_16.40.13.png` 143 758 B。
- 客户端日志里 `com.bandd.playtest` 帧 **0**（无适配层异常）；**对照**：T3 修复前同一动作是 `EXEC_FAILED / NullPointerException`。

**判绿三件（mod 形态口径，见坑位 156）**：`exit-code.txt` 字节 `48 10`（= "0\n"）；`qa.log` 9 行、`[QA] ROUND 1 DONE ok=true steps=6/7 reason=stop`、`[QA] ERROR` 计数 0；`rounds.jsonl` = `{"round":1,"ok":true,"steps":6,"total":7,"reason":"stop"}`，3 条 assert 全 true。

**撤除复核**：jar / plan.txt / 两条 `session.lock` 已删，`run\mods` 计数 **0**，`session.lock` 计数 **0**，精确杀本档 PID（未动另一代理的进程），**撤除后 `compileJava` BUILD SUCCESSFUL（exit 0）**；新建世界作为证据产物**有意保留**。

**覆盖边界（必须写死）**：本轮只闭环 **forge 1.12.2**；1.13.2 / 1.14.4 / 1.15.2 / liteloader-1.12.2 **仍是「只编译」**，不得据此说「legacy forge 家族全闭环」。

#### 2. `assert-playtest-driver-compiles` 的 4 档假 SKIP —— 收口为真编译 4/4

根因与处方见**坑位 155**。收口后：默认档与 `--require` **两遍都是 4/4 真编译、SKIP=0、rc=0**（改前 `--require` exit 2）；仓库改动 = `mcp-server/scripts/assert-playtest-driver-compiles.mjs` 单文件（commit `bf0c5a6f1`）。

#### 3. `mcp-server/test-scripts.mjs` **总门链** —— 本轮首次取得读数

在 `mcp-server` 目录跑 `node test-scripts.mjs` ⇒ **rc=0**（`script helper regression tests passed`）。覆盖段包括：§S18/S19/S20/S25a/S30/S32/S34 新门真跑（逐道 rc=0）、§A5/§idx 投毒自检、§S3 数据链、§S4 G1 归属门 / G2 解析器门、assert-powershell 自检 25 例、assert-java-spawn-cwd（真树 9 个 runJava + 6 个 remapperCli 调用点）、assert-no-yarn-json-slurp、#17 yarn 名存在性门、#18 query_upstream_releases、#19 scriptapi 碰撞/剪枝、#20 scaffold mixin 形状门（112 个 scaffold java / 20 个含注入）、#21 禁令↔示范一致性门、#22 文档缺页断言↔检索实况门、#23 规则树 API 名门（判名 4087 / 队列 1103）、§scratch 分叉清理。

### 本轮真机复跑 · T4e：判读器两处口径缺陷（假绿 / 假红）修复 + neoforge 26.1.1 注释回填（2026-12-15）

**第 0 块 · 结论**：查「有没有新问题」查出**两处判读器（工具层）口径缺陷**，且都被本轮真机证据实证：
① **假绿通道** —— `inspect_playtest_evidence` / `inspect_playtest_multi` 只读 `rounds.jsonl` 末行的**顶层** `ok`，
**不读 `intentLog` 里的 intent 级 `ok` ⇒ 邮箱形态下「某条意图失败、后面换意图成功、最后 stop」的一轮
会被判成 `verdict=pass`（顶层 `ok=true` 的真实语义只是**收尾意图 stop 通过**，不是「目标达成」）。
② **假红通道** —— 判读器把证据目录里**所有** `.log` 聚合统计 `[QA] ERROR/DONE`
⇒ 归档的**历史轮次**日志（例 `qa-round3-moved-FAIL.log`）会把**当前已绿**轮次判成 `fail`。
两处均已修（只改 `mcp-server/src/playtest-evidence/index.ts` 与 `mcp-server/src/playtest-multi/index.ts`），
**判绿口径只收紧、不放宽**：与台账坑位 146 / 153 对齐（**该轮只要有 intent 失败就不判绿**）。
修后全盘复算：此前判「绿」的 **4 个目录读 fail**（根因见下）⇒ **绿必须用工具口径复算，不能只靠人读**。
本轮另把 **neoforge 26.1.1 的 mappings 注释回填为 beta 构件实证**（原先写「未取证同 26.1」）。

1. **假绿通道 · 真机实证**
   `F:\mc-skill-playtest\T4b-20261214\fabric-26.1.1\old\prev-20261214-2157\rounds.jsonl` 第 2 行：
   `{"round":2,"ok":true,…,"intentLog":[{screenshot,ok:true},{observe,ok:true},{walk_to,failure:"goto_timeout",ok:false},{stop,ok:true}]}`
   ⇒ **顶层 `ok=true`、`exit-code.txt` = 0、`qa.log` 有 `[QA] DONE` 无 `[QA] ERROR`**（失败走的是
   「`[QA] intent FAIL 已记入 intentLog` → 继续守候下一条意图」，**不落 `[QA] ERROR`**）⇒ 修前判读器读 `verdict=pass`。
   **全盘扫描**：`F:\mc-skill-playtest` + `F:\mc-skill-temp\modform-openworld` 下 **289 份 `rounds.jsonl`**，
   **末轮含 intent 失败的有 5 份**（上列 1 份 + 下列 4 份）。

2. **假红通道 · 真机实证**
   `F:\mc-skill-playtest\T4b-20261214\neoforge-1.21.5\` 下有三份日志：`qa.log`（ERROR=0 / DONE=1）、
   `qa-round4-village-green.log`（ERROR=0 / DONE=1）、`qa-round3-moved-FAIL.log`（**ERROR=1**，历史轮次归档）。
   修前判读器聚合三份 ⇒ 读 `qa.log 含 1 条 [QA] ERROR` ⇒ `verdict=fail`（**当前轮次本身是绿的**）。
   修后只读 canonical `qa.log` ⇒ `verdict=pass`（历史失败轮仍由 `rounds.jsonl` 的 `failedRounds` 进 `warnings`，**不丢信息**）。
   **影响面（全盘扫描）**：证据目录里**有 1 份以上 `.log`** 的目录共 **13 个**，其中 **8 个目录的非 `qa.log` 文件里带 `[QA] ERROR`** —— 修前这 8 个一律读 fail；修后：其中 **3 个的 `qa.log` 自身干净**（`T1a-20261213\forge-1.12.2`=12 条、`T1c-20261210\village-1.21.3`=3 条、`T4b-20261214\neoforge-1.21.5`=1 条）改按当前轮读，**另 5 个的 `qa.log` 自身也有 ERROR ⇒ 仍 fail**（判据未被放宽）。

3. **修复内容（只收紧）**
   - `playtest-evidence/index.ts`：`readRoundsSummary` 增解析末行 `intentLog[]` ⇒ `intentFailures` /
     `unrecoveredIntentFailures`；**末轮只要有 intent `ok=false` ⇒ `fail`**（与坑位 146 / 153 对齐；
     已被同名后续成功「翻案」的失败照样判红，但清单里标 `(已翻案)`，便于定位重跑面）。
   - `playtest-evidence/index.ts`：`[QA]` 段**优先读 canonical `qa.log`**（driver 契约：只含本轮、轮首截断），
     缺 `qa.log` 才退回「目录内 mtime 最新的一份 `.log`」⇒ **不再聚合目录内全部 `.log`**。
   - `playtest-multi/index.ts`：`lastRound()` 增解析末行 `intentLog[]` ⇒ 未恢复的意图失败进 `reasons`。
   - **未改**：判绿口径的**方向**（fail-closed）、三态纪律（缺件读 absent）、`PLAYTEST_VERIFIED_TIER`（54 档）、
     `PLAYTEST_MOD_VERIFIED_TIER`（11 档）、`PLAYTEST_MOD_GENERATOR_READY`（53 档）、driver 生成逻辑。

4. **修后复算 · 此前判绿的 4 个目录读 fail（逐档根因）**
   | 证据目录 | 修前 | 修后 | 末轮 intent 失败明细 | 根因 |
   |---|---|---|---|---|
   | `T2-20261213\fabric-1.21.11` | pass（人读口径） | **fail** | `wait:budget_exhausted` ×1 | **坑位 128**（单意图预算 60 tick ⇒ `wait ticks=200` 必耗尽；**设计如此**）——我方脚本用法 |
   | `T2-20261213\forge-1.20.1` | pass（人读口径） | **fail** | `observe` ×6（缺 `entities=`/`blocks=`）+ `walk_to:goto_timeout`（**已翻案**，后有同名成功）+ `open_gui:budget_exhausted` ×1（**未翻案**） | observe 是协议违规后重发（已恢复）；open_gui 意图预算 100 tick 耗尽 |
   | `T4b-20261214\r2-fabric-1.21.1` | pass（人读口径） | **fail** | `wait:budget_exhausted` ×2 | 同坑位 128 |
   | `T4b-20261214\r2-quilt-1.21.1` | pass（人读口径） | **fail** | `wait:budget_exhausted` ×1 | 同坑位 128 |
   ⇒ **这 4 档的实质核验意图（`walk_to` / `observe` / `inventory` / `screenshot`）全部 PASS**；
   但按**坑位 153**「一轮内只要有 intent 失败，该轮就不可判绿（必须重开一轮全绿）」⇒ **不满足绿口径**，
   绿标注须更正或**重跑一轮全绿**。其余已判绿目录（fabric 26.1.1 / 26.3 / neoforge 1.20.4 / 1.21.3 / 1.21.5 /
   26.1.2 / neoforge 26.1.1 / fabric 1.16.5 / fabric 26.1 / neoforge 1.21.1 / T3 七档 …）末轮 intent 全 ok=true ⇒ 修后仍 pass。

5. **neoforge 26.1.1 的 mappings 注释回填（beta 构件实证）**
   `playtest-driver.ts` 的 `PLAYTEST_VERIFIED_TIER` 里 neoforge 26.1.1 那条原写「**未取证同 26.1**」——
   该结论已被本轮 T5 的真机证据**推翻**：26.1.1 上游**只有 beta 构件** `neoforge-26.1.1.15-beta`
   （pom 依赖 `neoform:26.1.1-1`），用该件新建工程真机跑通，运行期日志
   `NeoForge mod loading, version 26.1.1.15-beta, for MC 26.1.1` ⇒ 改写为「**已取证（2026-12-15）**」+
   「上游对 MC 26.1 / 26.1.1 / 26.3 **只有 beta 构件**」的警示。**只改注释**，不改 `asOf` 与档数口径。
   （fabric 26.1.1 那条写的是「前置/未取证同 26.1」，语义指向「前置条件与未取证面」，**本轮未改**。）

### 本轮真机复跑 · T4f：mod 形态 `openWorld` 运行期闭环扩到 legacy forge 家族四档（2026-12-16）

**第 0 块 · 结论**：上一节（T4d）的「未做清单」里明写着「mod 形态 `openWorld` 运行期**只闭环 forge 1.12.2**；
1.13.2 / 1.14.4 / 1.15.2 / liteloader-1.12.2 **仍是「只编译」** ⇒ **不得**说「legacy forge 家族全闭环」」——
**本轮把这四档全部做成运行期闭环**。同一改动（`newWorldSettings` / 适配层 `openWorld`）在
**forge 1.12.2 / 1.13.2 / 1.14.4 / 1.15.2 + liteloader 1.12.2** 五档都跑通了
「HTTP `open_world` → 新存档落盘 → 类型化断言 → 截图 → 收尾」。
两个执行子代理各跑两档；**主控逐档回磁盘独立复核**（不采信自述）：回执原文、`qa.log`、`rounds.jsonl`、
`exit-code.txt` 字节、新存档 `level.dat` / `region` / NBT 字段、客户端日志的世界落盘行、玩家状态读数、
以及**撤除后重编译**读数。**只编译 ≠ 真机验证**这一条不改：四档现在都有**运行期**读数。

1. **逐档运行期读数（主控独立复核，2026-12-16）**

| 档 | HTTP 回执 | `qa.log` | `rounds.jsonl` 末行 | exit-code 字节 | 新存档（落盘硬证据） | 客户端日志世界行 | 撤除后重编译 |
|---|---|---|---|---|---|---|---|
| **forge 1.13.2** | ok `{"status":"ok","data":{"world":"qa_modform_1132b"}}` | `ROUND 2 DONE ok=true steps=6/7`（3 条断言 true） | `{"round":2,"ok":true,"steps":6,"total":7,"reason":"stop"}`（**第 1 行 ok=false** = 上一轮崩溃遗留的 `plan.txt` 被新客户端热载） | `30 0A` | `qa_modform_1132b`：level.dat **20 939 B** / region **4 文件 5 578 752 B**；NBT `LevelName=qa_modform_1132b / GameType=1 / allowCommands=1 / RandomSeed=0 / initialized=1` | `Saving chunks for level 'qa_modform_1132b'` + 新建 serverconfig；**1.13.2 的日志没有 `Loading dimension 0 (…)` 那行**（1.12.2 才有） | BUILD SUCCESSFUL |
| **forge 1.14.4** | ok | `ROUND 1 DONE ok=true steps=6/7`（3 条断言 true） | `{"round":1,"ok":true,"steps":6,"total":7,"reason":"stop"}` | `30 0A` | `qa_modform_1144`：level.dat **25 073 B** / region **3 317 760 B**；NBT `LevelName=qa_modform_1144 / GameType=1 / allowCommands=1 / initialized=1` | `Unloading dimension -1/1` + `Saving chunks for level 'qa_modform_1144'` | BUILD SUCCESSFUL（15 s） |
| **forge 1.15.2** | ok `{"status":"ok","data":{"world":"qa_modform_1152"}}` | `ROUND 1 DONE ok=true steps=6/7`（3 条断言 true） | `{"round":1,"ok":true,"steps":6,"total":7,"reason":"stop"}` | `30 0A` | `qa_modform_1152`：level.dat **25 459 B**（+ level.dat_old 25 449 B）/ region **4 文件 3 916 724 B** / playerdata + stats + advancements 齐全；NBT `LevelName=qa_modform_1152 / GameType=1 / allowCommands=1 / initialized=1` | `Preparing start region for dimension minecraft:overworld` + `Unloading dimension 1/-1` + `Saving chunks for level 'qa_modform_1152'/minecraft:overworld` | BUILD SUCCESSFUL（11 s） |
| **liteloader 1.12.2**（hybrid） | ok | `ROUND 1 DONE ok=true steps=6/7`（3 条断言 true） | `{"round":1,"ok":true,"steps":6,"total":7,"reason":"stop"}` | `30 0A` | `qa_modform_ll122`：level.dat **13 164 B**（raw 62 732）/ region **4 文件 3 244 032 B**；NBT `LevelName=qa_modform_ll122 / GameType=1 / allowCommands=1 / initialized=1` | **`Loading dimension 0 (qa_modform_ll122)`** ✔（唯一有这行的一档） | BUILD SUCCESSFUL |

   - **`Loading dimension 0 (<名>)` 是 1.12.2 独有文案**；1.13.2 / 1.14.4 / 1.15.2 的**等价**世界落盘证据是
     `Preparing start region for dimension minecraft:overworld` + `Saving chunks for level '<名>'/minecraft:overworld`
     （+ 新存档目录落盘）⇒ 别把「没有 Loading dimension 那行」读成「没切世界」。
   - **1.15.2 的 region 要优雅退出才落盘**：强杀时 region 仍是 **0 B**，WM_CLOSE 优雅退出后才是 4 文件 3 916 724 B；
     该档 `/save-all` 在单人局被服务端拒（Unknown command）⇒ 只能靠优雅退出。

2. **撤除复核（主控复核两代理的四个档位）**
   - 四档 `run\mods` 计数 **0**、`plan.txt` 不存在、`session.lock` 计数 **0**、**无本档残留 MC java 进程**；
     jar / plan / lock 一律走 `mavis-trash` 可恢复删除。
   - 撤除后 `compileJava` **BUILD SUCCESSFUL**（1.13.2 / liteloader / 1.14.4 15 s / 1.15.2 11 s，全 exit 0）。
   - **仓库零改动**：两代理都只读仓库（`git diff --stat HEAD -- mcp-server/playtest-mod` = **空**），
     本轮对仓库的唯一改动仍是 T4e 那三个文件（判读器 + 注释）。
   - **并发隔离**：两个代理同时起客户端时 HTTP 端口会漂（1.13.2 用 38082、1.15.2 用 38081）⇒ 驱动按
     **platform + mcVersion** 过滤 `/status`，不能只按端口认（见坑位 177）。

3. **这轮新增的上游/工具事实（不改既有结论，只补）**
   - **1.15.2 的 `mods.toml` `loaderVersion` 必须写 `"[31,)"`**（javafml 版本号 = Forge 主版本：
     1.13.2→25 / 1.14.4→28 / **1.15.2→31** / 1.16.5→36）。错写成 `"[36,)"` ⇒ **mod 预加载阶段 FATAL**
     （`needs language provider javafml:36 or above`）⇒ 客户端能起来但 mod 生命周期全废、HTTP 桥永不 ready。
   - **仓库 `validate` 只查「有没有声明 `loaderVersion`」，不查它与目标 Forge 是否匹配**
     （`mcp-server/src/validate/index.ts:604-608`）⇒ 写错要到 mod 预加载才炸（本轮已列为**未修**缺口）。
   - liteloader 1.12.2 档的适配层用的是 **`launchIntegratedServer`**（**不是** `selectLevel` —— 那是 1.15.2 那一档的路）。
   - **仓外报告**（不在仓库）：`F:\mc-skill-temp\reports\RESULT-modform-openworld-legacy.md`（23 995 B）·
     `RESULT-modform-openworld-legacy2.md`（40 491 B）；证据根 `F:\mc-skill-temp\modform-openworld-legacy\{forge-1.14.4,forge-1.15.2}` ·
     `F:\mc-skill-temp\modform-openworld-legacy2\{forge-1.13.2,liteloader-1.12.2}`。

### 本轮新增坑位（编号 156–164，2026-12-15 · 本机真机实测）

- **156 · mod 形态的**证据契约**与 driver 形态不同（别拿 driver 的判绿口径硬套）**
  **真机**：forge 1.12.2 的 mod 形态跑下来：`exit-code.txt` 字节是 **`48 10`（"0\n"）而不是 `48 13 10`（"0\r\n"）**，且**关停时无条件写 0**（所以必须在杀客户端**之前**取值）；`qa.log` 用的是 **`[QA] ROUND 1 DONE ok=true steps=6/7 reason=stop`**，**没有**字面 `[QA] DONE` / `[QA] ERROR`；`rounds.jsonl` 的 `steps` **不含**终止步（`steps=6, total=7`）。
  **处方**：mod 形态判绿按「`ROUND n DONE ok=true` + `rounds.jsonl.ok=true` + 断言全 true + 状态变化硬证据 + 截图」读；**exit-code 必须在杀客户端前取**（否则拿到的是事后补写的 0）。
  **证据等级**：真机。

- **157 · mod 形态 plan 的**轮首会截断 qa.log** ⇒ 轮前的动作行会被抹掉**
  **真机**：本轮先经 HTTP `open_world` 造世界、再开轮读 qa.log 时，**造世界那一行已不在文件里**（只剩轮内行）；补采后 `qa.with-open_world-line.log` 才拿到 `[QA] open_world: qa_modform_1122`。
  **处方**：**轮后立刻补采/归档**整份 qa.log（`qa.with-open_world-line.log` 形态）；别在轮首截断后才去找轮前证据。
  **证据等级**：真机。

- **158 · 1.12.2 在世界里切档会让 MC 自己的网络层抛一批 `Error executing task` NPE**
  **真机**：1.12.2 档从 `playtest_demo` 切到 `qa_modform_1122` 时，客户端日志出现 16 条 `Error executing task` NPE —— **栈里没有 `com.bandd.playtest` 帧**，客户端也**没死**（后续动作照常跑完）。
  **处方**：这是 **MC 1.12.2 自己的网络层**在切世界时的噪声，**不是适配层缺陷**；判「适配层有没有炸」要看**有没有 `com.bandd.playtest` 栈帧**。
  **证据等级**：真机。

- **159 · T3 里那条 `FabricAdapter.openWorld:287` 异常已定性 = MC 的 `SessionLock.create`（目标世界已开着）**
  **真机**：T3（修复前）`client-fabric-1.20.1.log` 里 `FabricAdapter.openWorld:287` 的异常，根因是 **MC 自己的 `SessionLock.create` 抛 IOException**（目标世界已被另一个客户端开着），**不是适配层缺陷**。
  **处方**：造世界前确认目标世界**没被别的客户端占用**；别把「世界已开着」读成「适配层写错」。
  **证据等级**：真机（T3 旧日志 + 本轮对照）。

- **160 · `fly on=1` 必须**晚于** `cmd gamemode creative`（否则服务端复位 flying，移动断言读 0.00）**
  **真机**：neoforge 1.21.5 的 R8（`fly on=1` → `teleport` → … → `cmd gamemode creative` → `move key=jump` → `move key=forward` → `assert moved`）读 `delta=0.00 min=5.00` FAIL；R9 把 `gamemode creative` 提到最前，**同一脚本**读 `delta=48.89` PASS。
  **根因**：`gamemode creative` 之后服务端按 `mayfly` 复位 `flying`；驱动 `move` 步**没有**飞行状态复位检测（只有 `goto` 步有）⇒ 静默按步行走。
  **处方**：飞行类剧本一律写成 `cmd gamemode creative` → `fly on=1` → …；别把 `delta=0.00` 直接读成「按键 API 不生效」。
  **证据等级**：真机（1.21.5 R8/R9 逐条同脚本对照）。

- **161 · `land` 只保证 `isOnGround`，**不保证前方无墙** ⇒ 移动断言必须选开阔方向**
  **真机**：neoforge 1.21.5 同一落点（`land y=119.00`）四向实测：yaw=0 → `delta=1.20`、yaw=180 → `2.20`、yaw=90 → `0.20`、yaw=270（唯一开阔方向）→ `5.20` PASS；截图显示该点是**四面墙围起的暗处空间**。
  **处方**：移动断言前先 `scan` / `shot` **看清落点四周**，选开阔方向再 `look` + `move`；别拿「某一次 delta 小」给原语定性。
  **证据等级**：真机（同档四向读数 + 截图）。

- **162 · 判「移动原语可用不可用」不能只看单方向单次读数 —— 要多方向 + 对照档差分**
  **真机**：本轮正是靠「1.21.5 四向 + 1.21.3 同机对照」才把 T4b 的 `delta=1.20` 拆成「落点遮挡」而不是「原语缺陷」。
  **处方**：定性流程 = ① 同档多方向（≥3 个 yaw）；② 换到开阔落点复测；③ **同机同脚本跑一个对照档**；④ 比对驱动生成物 diff 与 vanilla 采样路径，把「驱动层」与「环境层」分开。
  **证据等级**：真机（本轮方法论）。

- **163 · 同一 MC 大版本的构件可能只在**某一个 Gradle 根**下 ⇒ 用错根会去 maven 拉（直连超时 / 代理握手挂死）**
  **真机**：neoforge 1.21.5 / 1.21.3 钉的 `neoforge-21.5.98` / `21.3.97` userdev jar **只在 `F:\MOD_TEST_T1CA`**；用 `F:\MOD_TEST` 会去 `maven.neoforged.net` 拉 —— 直连 21 s 超时、带代理则握手挂死。
  **处方**：起旧档前先**实查构件落在哪个 Gradle 根**（`caches\modules-2\files-2.1\net.neoforged\neoforge\`），用 `GRADLE_USER_HOME` 指对 + `--offline` 编译。
  **证据等级**：真机。

- **164 · 1.21.x 的 dev run **不落 `run\mods`**（走 `build/classes` + `build/moddev/artifacts`）⇒ 撤除重点是删驱动源 + 还原挂载行**
  **真机**：neoforge 1.21.x / 1.21.5 两档的 `run\mods` 计数恒为 0（与 fabric 档不同）—— mod 以工程类路径加载，不注入 jar。
  **处方**：撤除复核清单按平台分：1.21.x 重点查**驱动源文件 + 挂载行 + `build/classes` 里的残留 class**；别只查 `run\mods` 就以为干净。
  **证据等级**：真机。

- **165 · 官方判读器只读 `rounds.jsonl` 末行的**顶层** `ok` ⇒ 意图级失败被判绿（假绿通道）**
  **真机**：`T4b-20261214\fabric-26.1.1\old\prev-20261214-2157` 第 2 轮 = `walk_to` 失败（`goto_timeout`）+ 后续 `stop`
  ⇒ 顶层 `ok=true`、exit-code=0、qa.log 有 DONE 无 ERROR ⇒ 修前 `inspect_playtest_evidence` 读 `verdict=pass`。
  全盘扫描 289 份 `rounds.jsonl`，**末轮含 intent 失败的 5 份**（含此前判绿的 4 个目录）。
  **处方**：判绿**必须同时看 intent 级 `ok`**（坑位 146 / 153）；本轮已修判读器（`playtest-evidence` +
  `playtest-multi`），**任何 intent `ok=false` ⇒ fail**。
  **证据等级**：真机（修前读数 + 修后复算）。

- **166 · 判读器把证据目录里**所有** `.log` 聚合 ⇒ 归档的历史失败轮把当前已绿轮次判红（假红通道）**
  **真机**：`T4b-20261214\neoforge-1.21.5\` 下 `qa-round3-moved-FAIL.log`（ERROR=1，历史归档）与
  `qa.log`（ERROR=0 / DONE=1，当前轮）并存 ⇒ 修前判读器报 `qa.log 含 1 条 [QA] ERROR` ⇒ `verdict=fail`。
  **处方**：`[QA]` 段**只读当前轮那份**（canonical `qa.log`；缺则最新 `.log`），历史轮次看 `rounds.jsonl` 的
  `failedRounds`（会进 `warnings`）——本轮已修。
  **证据等级**：真机。

- **167 · 邮箱形态下顶层 `ok=true` 的真实语义 = 「收尾意图 `stop` 通过」，不是「目标达成」**
  **真机**：证据面 `rounds.jsonl` 末行 `ok` 由 `finish(true, …)` 写入，而邮箱形态下这通常发生在
  `stop` 意图上（驱动：`intent stop → PASS :: driver_stops`）；中途失败只进 `intentLog` 并**继续守候**。
  **处方**：读 `ok=true` 前先问「这一轮里**每条** intent 的 `ok` 都是 true 吗」（坑位 146 / 153）；
  别把「会话干净收尾」读成「目标达成」。
  **证据等级**：真机 + 源码取证。

- **168 · 「绿」必须用**工具口径**复算，不能只靠人读证据目录**
  **真机**：本轮把判读器修好后，**4 个此前判绿的目录**（T2 fabric-1.21.11 / forge-1.20.1、T4b r2-fabric-1.21.1 /
  r2-quilt-1.21.1）读成 `fail`（末轮有未恢复的 intent 失败）——人读 `exit-code=0` + `[QA] DONE` + 无 `[QA] ERROR`
  看不出差别。
  **处方**：绿档留档时**同时留工具读数**（`inspect_playtest_evidence` 的 `verdict` 与 `verdictReasons`）；
  口径变更后**全盘复算**历史绿档，别只复算新增那几档。
  **证据等级**：真机（本轮 289 份 `rounds.jsonl` 全盘扫描 + 修后复算）。

- **169 · 1.13+ **只能在标题界面发起切世界**：在已载入世界里调 `launchIntegratedServer`/`selectLevel` 会卡进 MC 自己的等待循环**
  **真机**：forge 1.13.2 在已有世界时执行 `open_world` ⇒ 客户端不再 tick、`open_world` 报 `PLAYTEST_TIMEOUT`、**存档压根没建**；
  forge 1.13.2 还额外崩在 `DimensionManager.unloadWorld` → `ArrayIndexOutOfBoundsException: -1`（1.12.2 两档不崩 ⇒ 1.13.2 特有）。
  **处方**：让 `open_world` 在**标题界面**执行 —— `JAVA_TOOL_OPTIONS=-Dbasemod.autoworld=off`（**不改工程文件**）让实例自带 basemod 不自动进档。
  **证据等级**：真机。

- **170 · mod 形态的 `mods.toml` `loaderVersion` 必须等于目标 Forge 的 javafml 版本号**
  **真机**：1.15.2 档 `loaderVersion` 错写 `"[36,)"`（1.16.5 的值）⇒ 客户端起来但
  `[Render thread/FATAL] Mod File … needs language provider javafml:36 or above to load` ⇒ mod 生命周期全废、
  **HTTP 桥永不 ready**（驱动只能干等）。javafml 版本号 = Forge 主版本：**1.13.2→25 / 1.14.4→28 / 1.15.2→31 / 1.16.5→36**。
  **处方**：打包前逐档核对 `META-INF/mods.toml` 的 `loaderVersion`（1.14.4 用 `[28,)`、1.15.2 用 `[31,)`）；
  仓库 `validate` **只查有没有声明、不查匹配**（`validate/index.ts:604-608`）⇒ 别指望校验兜住。
  **证据等级**：真机（本轮 1.15.2 首次踩，改后同一档跑绿）。

- **171 · 1.13.2 认 `META-INF/mods.toml`，**不认** `mcmod.info`（只放 mcmod.info ⇒ mod 根本不被加载）**
  **真机**：forge 1.13.2 只放 `mcmod.info` 时 mod 不加载；**两份都放**才加载。
  **处方**：1.12.2–1.15.2 一律 `mods.toml` + `mcmod.info` **双份**。
  **证据等级**：真机。

- **172 · JDK8 的 javac `@argfile` 把 `\` 当转义、且 `-cp` 不能再加引号**
  **真机**：JDK8 的 `javac @argfile` 里 `C:\path\x.jar` 会被吃掉反斜杠；`-cp` 加了引号会被当字面量 classpath。
  **处方**：JDK8 档的 argfile 一律用正斜杠路径、`-cp` 不加引号；`javac.exe` 不接受 `-J` 前缀。
  **证据等级**：真机。

- **173 · javac 的 deprecation 提示走 **stderr** ⇒ PowerShell `$ErrorActionPreference='Stop'` 会把成功编译误判成失败**
  **真机**：编译成功但 stderr 有 warning 时，PS 5.1 抛异常、退出码看起来像失败。
  **处方**：编译后以 **javac 的 exit code** 判成败，别看 stderr 有没有文字。
  **证据等级**：真机。

- **174 · PowerShell 5.1 读无 BOM 的 `.ps1` 用 ANSI ⇒ 中文路径字面量会被读坏**
  **真机**：`F:\MCskill12临时\…` 这类中文路径写死在无 BOM 的 `.ps1` 里 ⇒ 路径被读成乱码、
  `Set-Location` 静默失败、后续命令全在错误的 cwd 里跑（本轮踩过：整条门链因 cwd 漂移全部报 MODULE_NOT_FOUND）。
  **处方**：`.ps1` 一律**不写死中文路径**（动态探测 / 传参 / 交给 Node 驱动）；报告与脚本用 Node 写（UTF-8 无 BOM + LF）。
  **证据等级**：真机。

- **175 · `jar cf -C` 打包前必须先把 class 拷进目标目录，否则 jar 只有 607 B（空壳）**
  **真机**：漏拷 class 时 jar 仍生成、只有 607 B，mod 加载后什么也不做。
  **处方**：打包后**核对 jar 大小与 `jar tf` 清单**再进 `run\mods`。
  **证据等级**：真机。

- **176 · LiteLoader hybrid 的 LiteMod 必须放 `run\mods\<mcversion>\`（FML 1.12.2 不递归扫 `mods` 子目录）**
  **真机**：liteloader 1.12.2 档把 jar 放在 `run\mods\` 根下 ⇒ 不会被加载；放 `run\mods\1.12.2\` 才加载。
  **处方**：liteloader 档的 jar 路径与 forge 档**不同**，撤除时两处都要查。
  **证据等级**：真机。

- **177 · 多代理并发时 mod 形态的 HTTP 端口会漂 ⇒ `/status` 必须按 platform + mcVersion 过滤**
  **真机**：两个代理同时起客户端，1.13.2 档拿 38082、1.15.2 档拿 38081（同一份配置默认端口）。
  **处方**：驱动查状态时**按 platform+mcVersion 匹配**，别只按端口；端口冲突时以实例目录为准。
  **证据等级**：真机。

- **178 · 残留 `plan.txt` 会被下一个客户端热载开新轮 ⇒ 判「末轮」要按 `rounds.jsonl` 的**行数增量**，不是按文件名**
  **真机**：forge 1.13.2 的 `rounds.jsonl` **第 1 行 ok=false**（上一轮崩溃遗留的 `plan.txt` 被新客户端热载），
  末轮才绿；只读「最后一行」会看不出这条历史失败。
  **处方**：判绿读**末行**（并记录历史行），归档前先确认 `plan.txt` 已删（撤除纪律的一部分，见坑位 142 / 157）。
  **证据等级**：真机。

- **179 · 「世界切换成功」的日志文案**逐版本不同**，别拿某一档的文案当判据**
  **真机**：`Loading dimension 0 (<名>)` 只有 **1.12.2** 有；1.13.2 / 1.14.4 / 1.15.2 的等价证据是
  `Preparing start region for dimension minecraft:overworld` + `Saving chunks for level '<名>'/minecraft:overworld`。
  **处方**：跨档判「切了世界」用**三件套**：`open_world` 回执 `status=ok` + 新存档目录与 `level.dat` 落盘 + 客户端日志的世界行（**逐档挑该档真有的那行**）。
  **证据等级**：真机（四档逐档核对）。

> **本组（143–179）的来源与边界**：来自 2026-12-14 21:19–22:02 与 2026-12-15～16 的本机真机实测（143–154 = 真机实测；155 = 真 javac 真编译 4/4 + 反向投毒的门脚本定位修复；165–168 = 判读器口径缺陷的真机实证 + 修复后全盘复算；169–179 = legacy forge 家族 mod 形态 openWorld 运行期闭环的四档真机坑）。**只编译 ≠ 真机验证**；**absent 读数按 absent 写**；**mod 形态 ≠ 解释器路线**；**绿必须用工具口径复算**；本组绿档只进本台账，**不改** `PLAYTEST_MOD_VERIFIED_TIER`。

### 本轮真机复跑 · T4g：9 个「发现的问题」逐条处置（2026-12-16）

**第 0 块 · 结论**：上一轮收尾时盘出的 **9 个问题**，本轮逐条处置完毕 —— **2 个已在 T4e 修掉并推送**（判读器假绿 / 假红两处口径缺陷）；**4 个本轮修掉并提交**（#3 validate 的 `loaderVersion` 校验、#4 mod 形态 exit-code、#5 move 步飞行状态复位检测、#6 门脚本去本机绝对路径）；**1 个由主控当场补齐**（#5b：`land` 步落地后未清飞行意图 ⇒ 会把后续 `move` 重新拉飞）；**1 条按既有裁定**「重跑一轮全绿」处理（#7，四个此前判绿档）；**2 条明确不改**（`wait` 意图 60 tick 预算 = 坑位 128「设计如此」；`--require` 的既有语义）。**绿口径一条没放宽**：判绿仍按「exit-code 字节 + `[QA] DONE` + `rounds.jsonl` 末轮 `ok=true` 且该轮每条 intent 的 ok 都为 true + 状态变化硬证据 + 截图非空」。

1. **四组代码修复（改动已提交；主控逐组回磁盘独立复核，未采信代理自述）**

| # | 改了什么 | 门读数（主控实跑） | 真机读数 |
|---|---|---|---|
| **#3** | 新增 `src/validate/javafml-versions.ts`（MC → javafml 映射 + `loaderVersion` 范围解析）；`validate/index.ts` 的 `checkModsToml()` 增 `mcVersion` 参数并在 `validateProject()` 里用既有 `detectMinecraftVersion()` 取目标版本（**公开签名未改**）。**`loaderVersion` 下界 > 该档 javafml ⇒ 判红**（写高 ⇒ mod 预加载阶段 FATAL：`needs language provider javafml:N or above`）；MC 版本不在表内 / 范围形态解析不出 / 下界取不到 ⇒ **只提示不判红**；连目标 MC 版本都判不出来 ⇒ **只在 `checks` 留痕、不加 warning**（保「正确代码 0 error + 0 warning」这条既有不变量） | `npm run build` rc=0 · `test-core.mjs` rc=0 · `assert-cli-full.mjs` rc=0 · 8 门链 `CHAIN2_FAIL_COUNT=0` | 投毒实验（forge 1.15.2 档 `[31,)` → `[36,)`）：修前 **passed**（缺陷复现）、修后 **failed** 并点名该档应有的 javafml **31**；改回后复跑 passed。主控另核：本仓 `data/mdk-checksums.json` 的官方 MDK 坐标 + 各档 `gradle.properties` 的 `loader_version_range` 与该表逐项一致 |
| **#4** | `PlaytestCore.onShutdown()` 改三分支，读 **内存**接口 `PlanInterpreter#lastResult()`（**不反解析** `rounds.jsonl`）：`ok` ⇒ 0；`failed` ⇒ **1**（红轮不被关停洗白）；`none` ⇒ 0 且日志明说「这个 0 的含义是**无失败轮**，**不代表绿**」。`playtest-mod-core.ts` 由 `sync-playtest-mod.mjs --write` 从 `.java` 重新派生 | `npm run build` rc=0 · `assert-playtest-mod-sync` rc=0（core=21 类 · adapters=53 档/110 件 · tests=16 件 · 逐字节一致） | **forge 1.12.2 mod 形态四场景**：绿轮 exit-code `30 0a`；**红轮（故意 `assert health > 100`）`31 0a`**；**红轮 → 关停仍是 `31 0a`**（`shutdown：exit-code 保持最后一轮的红（1）`）；无轮 → 关停 `30 0a` 且日志注明；绿轮 → 关停 `30 0a` |
| **#5 + #5b** | `playtest-driver.ts`：`move` 步新增 `flyIntent / moveFlyResetCount / moveFlyRejected / moveFlyLogged`（服务端复位 `flying` ⇒ 重申 `fly=true` 并如实打日志；重申后仍被复位 ⇒ 判「mayfly 不成立」并在步末标 `mode=walk`）；`fly on=1/0` 设置 `flyIntent`、`goto` 到达（`gotoFly`）与轮首清 `flyIntent`；**`land` 步进入时先解除飞行并清 `flyIntent`**（主控补两次：① 落地成功后清，否则剧本「fly on=1 → land → move」的第二个 move 会把人重新拉飞；② **进入时**就关飞行 —— 真机实测「fly on=1 → land」**永远等不到落地**：`land_timeout` 且 y 停在 130.00 不变，连 1200 tick 也一样，因为飞行状态下重力不生效；现与 `goto` 到达时关飞行同源，让重力把人带到地面再等 `isOnGround`，落地后再兜底清一次） | `npm run build` rc=0 · `assert-playtest-driver-compiles` **4 档真 javac 通过 / SKIP=0**（含 `--require` 4/4）· 生成物跨档复核（forge 1.12.2 → `player.capabilities.isFlying` + `sendPlayerAbilities`；1.13.2/1.14.4 → `player.abilities.isFlying` + `sendPlayerAbilities`；fabric 1.18.2/1.21.11 → `getAbilities().flying` + `sendAbilitiesUpdate`） | 见 **T4g 续节**（neoforge 1.21.5 真机复跑） |
| **#6** | 两个门脚本去**本机绝对路径**：`assert-playtest-driver-compiles.mjs` 与 `audit-content-claims.mjs` 全部改 env 旋钮 `MC_SKILL_EXT_ROOT`（`;` 分隔多个）/ `MC_SKILL_GAME_ROOT` / `MC_SKILL_JDK_BIN`；**没设 env 就不扫对应位置** ⇒ 诚实缺件/SKIP（而不是退回「缺件降级」而无人察觉） | 改动前后读数**一致**：driver-compiles 4/4 真 javac 通过、SKIP=0；`audit-content-claims`（fabric/1.20.1 + forge/1.20.1）fail=0 / unverifiable=0 | 不适用（门脚本面） |

2. **明确不改的两条（按既有裁定，不是本轮新增决定）**
   - **`wait` 意图的 60 tick 预算**：坑位 128 明写「设计如此，不是缺陷」；本轮**不**改预算（上一轮一度改成 2400，已按裁定回退）。调用方要等更久就**分段多次调用**。
   - **`--require` 的既有语义**：只有「0 档真跑」才 exit 2，部分档缺件仍 exit 0 —— 既有逻辑，本轮**只报不改**。

3. **本轮新增坑位（编号 180–185，2026-12-16）**

- **180 · mod 形态的**红轮** exit-code 字节是 `31 0a`（"1\n"），且**关停不再把它洗成 0****
  **真机**：forge 1.12.2 mod 形态，故意写 `assert player.health > 100` 造出红轮 ⇒ `exit-code.txt` = `31 0a`；
  随后关停 ⇒ **仍是 `31 0a`**，日志 `shutdown：exit-code 保持最后一轮的红（1）`。
  **处方**：判绿按 `rounds.jsonl` 末轮 `ok=true` + `ROUND n DONE ok=true`；**exit-code 字节只作辅证**，
  且**必须在杀客户端前取**（坑位 156）。
  **证据等级**：真机。

- **181 · javafml 版本号 = **Forge 主版本**，不是「MC 小版本映射表」**
  **真机/取证**：官方 MDK 坐标与本仓各档 `gradle.properties` 的 `loader_version_range` 一致：
  1.13.2→**25** / 1.14.4→**28** / 1.15.2→**31** / 1.16.5→**36** / 1.17.1→**37** /
  1.18.2→**40** / 1.19.4→**45** / 1.20.1→**47** / 1.20.4→**49**。
  **处方**：**别按 39/41 记 1.18.2/1.19.4**（本轮初稿即写错，会让本仓自己的这两档**假红**）；
  表里没有的 MC 版本 ⇒ **只提示、不判红**（宁可少写也不猜）。
  **证据等级**：官方 MDK 坐标 + 本机 `javafmllanguage` 缓存 + 本仓 scaffold 三方一致。

- **182 · `exit-code.txt` 会**跨会话残留****
  **真机**：相邻会话的 `exit-code.txt` 不会因新会话开始而清空。
  **处方**：判读前**先确认它属于本轮**（比对取样时刻 / 会话启动时间标记），别把上一会话的 0 当本轮读数。
  **证据等级**：真机（C 代理记录，本轮**未修**）。
  **T4h 已闭环**（提交 `e5a2a28c6`）：会话开始删陈旧件（不是覆盖成 0）；见 T4h 节。

- **183 · LWJGL 窗口关不掉 ⇒ 触发 shutdown hook 只能靠控制台 `CTRL_C / CTRL_BREAK`**
  **真机**：`taskkill`（不带 `/F`）关不掉 LWJGL 窗口，且该窗口**不可枚举**；
  集成服务器已加载时 `CTRL_C` 会卡在最后清理阶段，仍需精确 `taskkill /F`。
  **处方**：关停顺序 = 先优雅（能触发 hook、拿到 exit-code）→ 再精确 `/F` 收尾；两种退出路径都要留读数。
  **证据等级**：真机。

- **184 · 开轮太早 ⇒ 玩家还没进世界 ⇒ 第一条 `cmd` 必失败（位移 0.00 是**结果**不是原因）**
  **真机**：neoforge 1.21.5 档，第 1 轮在客户端刚起来就开轮 ⇒ `cmd gamemode creative` 报
  `player entity not in world yet` ⇒ 该步失败 ⇒ 轮直接红；`assert moved` 的 delta=0.00 是**后果**。
  **处方**：**投第一条意图 / 开第一轮之前**先确认玩家已在世界（轮询 `state.json` 里玩家坐标有值），
  或把剧本首步改成等待型步骤（driver 的 `wait` 步上限 6000，不受「意图 wait 60 tick 预算」约束）。
  **证据等级**：真机。

- **185 · 判读器会聚合证据目录内**所有** `.log` ⇒ per-round 归档副本别放证据目录**
  **真机**：判读器的 `[QA]` 段取「canonical `qa.log`，缺则 mtime 最新的 `.log`」；
  若把每轮归档副本也放进证据目录，多个 `.log` 会互相干扰判读面。
  **处方**：归档副本放**仓外**（本轮放 `F:\mc-skill-temp\t4g\`），证据目录只留 canonical 那一份。
  **证据等级**：真机（与坑位 165–168 同族）。

- **186 · 飞行中 `land` 必 `land_timeout`（y 一动不动）—— `land` 步必须**先解除飞行**再等落地**
  **真机**：neoforge 1.21.5 档，剧本 `fly on=1` → `land` ⇒ `land_timeout`，**y 停在 130.00 不变**（max=200 与 max=1200 都一样）；原因是飞行状态下重力不生效 ⇒ 永远触不了地（改用 `gamemode survival` 强制下落才落得下来，探针轮读数）。
  **处方**：驱动侧已修（`land` 进入时关飞行 + 清 `flyIntent`，与 `goto` 到达同源，提交 `a17dc4b86`）；剧本侧也可显式 `fly on=0` 后再 `land`。**注意**：关闭飞行后玩家会自由落体，生存档可能摔伤（该步只警告落点是否水中，不拦摔伤）。
  **证据等级**：真机（改前）+ 真 javac 真编译 4/4（改后）。


### 本轮真机复跑 · T4g 续：#5 真机读数 + #7 四个争议档「重跑一轮全绿」（2026-12-16）

**第 0 块 · 结论**：本续节补 T4g 主节欠下的两块 —— **#5 / #5b 的真机读数**（neoforge 1.21.5）与 **#7 的四档重跑**（T2 fabric-1.21.11 / forge-1.20.1、T4b r2-fabric-1.21.1 / r2-quilt-1.21.1）。四档重跑后**判读器全部读 `verdict=pass`**，旧轮次行**一条未删未改**（新轮是**追加**的第 2 轮）。**绿口径没有放宽**：四档的绿是「末轮 6 条 intent 逐条 `ok=true`」换来的，不是改判读器。

1. **#5 / #5b 真机读数（neoforge 1.21.5 · driver 形态）**

| 轮次 | 驱动 | 关键 `[QA]` 行 | 结论 |
|---|---|---|---|
| run2（红轮） | 修复后（`dd0bf3f19`） | `move: flying 被复位 → 重申 fly=true @ y=96.00` / `move: 飞行被服务端复位（重申 fly=true 后仍被复位 ⇒ mayfly 不成立，飞不起来）→ 移动按步行执行` / `move done: key=jump mode=walk（飞行被服务端复位，移动按步行执行）` | **#5 的复位检测在真机上命中**：服务端确实复位了 `flying`，驱动如实上报「mayfly 不成立」并把该段位移标成步行（不让人把步行位移读成飞行位移） |
| run2（红轮） | 修复后 | `land_timeout：200 tick 内未落地（y=130.00）` / `1200 tick 内未落地（y=130.00）` | **飞行中 `land` 永远等不到落地** ⇒ 促成 `a17dc4b86`（`land` 进入时先解除飞行） |
| 末轮（**绿**） | 修复后（`a17dc4b86`） | `land: 关闭飞行 → 等待落地` + `land y=96.00` + `assert moved -> PASS :: delta=1.20 min=1.00`（land 之后**没有**再出现「重申 fly=true」） | **#5b 与 `land` 修复双双被真机验证**：落地成功（y=96 而非卡在 130）、land 之后的 `move` 走成**步行**、判读器 `verdict=pass`、exit-code `30 0D 0A` |

   - **诚实边界**：#5「是否在本档复现服务端复位」与「新增逻辑是否正确」是**两件事**。本档**复现了复位**（run2 三行日志），因此「新增逻辑正确」有真机读数支撑；`land` 修复的**落地与步行**读数取自**探针轮**（同档、同驱动），主剧本在同环境因存档锁与死局仍红（见坑位 191）。
   - **撤除复核**（主控独立回磁盘）：neoforge-1.21.5 的 `run\mods` = **0**、`session.lock` = **0**、`src` 内 `PlaytestQaDriver` 命中 = **0**、**无本档残留 java 进程**；撤除后 `compileJava` **BUILD SUCCESSFUL**（主控实跑，rc=0）。

2. **#7 四档重跑（追加第 2 轮；主控用判读器独立复核）**

| 档 | 追加轮 | intentLog | `exit-code.txt` | `qa.log` | 截图 | 判读器 |
|---|---|---|---|---|---|---|
| T2 fabric-1.21.11 | round 2，`steps=6 done=5/6` | **6/6 全 ok=true**（screenshot / observe / wait(ticks=40) / walk_to / inventory / stop） | `30 0D 0A` | `[QA] DONE :: [round 2] intent stop：收尾本轮…`，**0 条 `[QA] ERROR`** | 192 606 B | **pass** |
| T2 forge-1.20.1 | round 2，`steps=7` | **6/6 全 ok=true** | `30 0D 0A` | 同上，0 ERROR | 293 687 B | **pass** |
| T4b r2-fabric-1.21.1 | round 2，`steps=7` | **6/6 全 ok=true** | `30 0D 0A` | 同上，0 ERROR | 144 968 B | **pass** |
| T4b r2-quilt-1.21.1 | round 2，`steps=7` | **6/6 全 ok=true** | `30 0D 0A` | 同上，0 ERROR | 167 131 B | **pass** |

   - **修复了什么（调用方协议违规，不是判绿口径放宽）**：`wait` 一律 ≤ 60 tick（坑位 128 的预算：等更久就分段多次调用）；`observe` 一律带**实测存在**的判据（`entities=` 实测命中）；`walk_to` 目标改为**实测可达**方向；`open_gui` **不做**（100 tick 预算不足）。
   - **过程中的红轮如实保留**（未删改）：fabric-1.21.11 第一次追加轮 `walk_to` 真失败（东向被墙挡在 x=60.70，goto 超时还差 6.30 格，max=1200）→ 改西向 x−8 重开一轮转绿；forge-1.20.1 第一次追加轮 `observe` 真 miss（玩家落在 (270,79,833)，`example_entity` 不在 48 格追踪范围内）→ 改为先读实测实体列表定判据后转绿。
   - **撤除复核（主控独立回磁盘，4/4）**：`run\mods` = **0**、`session.lock` = **0**、`src` 内 `PlaytestQaDriver` 命中 = **0**、挂载文件**逐字节还原**（live 的 sha256 == 进场备份的 sha256，4/4 match）、**无本档残留客户端 java 进程**、撤除后 `compileJava` **BUILD SUCCESSFUL**（四档各自日志在 `F:\mc-skill-temp\t4g\rerun4\logs\`）；**仓库零改动**。

3. **本轮新增坑位（编号 187–191）**

- **187 · `walk_to` 的目标必须**实测可达**（撞墙 ⇒ goto 超时，不是驱动慢）**
  **真机**：fabric-1.21.11 第一次追加轮，玩家被墙挡在 **x=60.70**（y 仍 140.91 ⇒ 不是掉坑/掉水），东向 (67,739) 不可达 ⇒ `goto 超时：还差 6.30 格（max=1200）`。
  **处方**：先读玩家当前坐标，再选**实测走过**的方向（如上一轮走通的西侧走廊 x−8）；别拿「直线距离够近」当可达。

- **188 · `observe` 的判据目标必须**实测存在**（不在追踪范围内就是真 miss）**
  **真机**：forge-1.20.1 第一次追加轮，玩家落在 (270,79,833)，`basemod:example_entity` **不在 48 格追踪范围**内 ⇒ observe 真 miss。
  **处方**：先读实体列表再定判据（别写一个当前世界可能没有的 registry id）。

- **189 · loom 资产索引升版会**整包重下 ~8 分钟** ⇒ 起客户端的就绪超时必须 ≥ 7 分钟**
  **真机**：MC 1.21.11 资产索引升到 `1.21.11-29` ⇒ 首次起客户端多花约 8 分钟（300 s 就绪超时 ⇒ 脚本 exit 5，现场无残留）。
  **处方**：就绪超时 ≥ 7 分钟，别把「还在下资产」当失败；下完后后续起客户端约 15 s。

- **190 · 驱动的 `roundNo` 是**进程内计数器**（新客户端会话从 1 起）**
  **真机**：新客户端会话的第 1 轮 = round 1；想在同一目录拿到「round 2」必须**在同一会话里**先跑一轮 bootstrap。
  **处方**：`rounds.jsonl` 因此会出现**同一 round 号的多行**（不同会话）；判「末轮」**只看最后一行**，别按 round 号排序。

- **191 · 存档被上一个会话锁住 ⇒ 客户端侧 level 加载失败 ⇒ 位移恒 0、飞行能力也废（看着像驱动坏了，其实是环境）**
  **真机**：客户端日志 `Failed to read level playtest_demo data — IOException: 另一个程序已锁定文件的一部分` ⇒ level 根本没加载 ⇒ 人没进世界 ⇒ 位移 0.00、`flying` 被复位。
  **处方**：起客户端前确认**没有残留进程持锁**（`session.lock` 计数 0 且无本档 java 进程）；出现「位移恒 0 + 飞行权被复位」时，**先查这条锁**，再怀疑驱动。
  **T4h 已闭环**（提交 `e5a2a28c6` / `cfe44e729`）：专用原因码 `env_player_dead` / `env_world_not_loaded` + `check-playtest-preflight.mjs`；见 T4h 节。

4. **本轮明确未修（留给下一轮）**
   - **`exit-code.txt` 跨会话残留**（坑位 182）⇒ 判读前要确认它属于本轮。
   - **forge 1.20.1 本机起客户端需 `--offline` + `-Dnet.minecraftforge.gradle.check.certs=false`**（D 代理实测；否则联网校验证书会卡）。
   - **`--require` 语义** 与 **`wait` 意图 60 tick 预算**：按既有裁定不改（见 T4g 主节第 2 块）。

- **192 · 本机 Gradle 默认 JVM 8 + neoforge 21.5.98 的 userdev 只在 `F:\MOD_TEST_T1CA` 缓存 ⇒ 复编译要三件套**
  **真机**：`gradlew compileJava` 连续三次失败才过 —— ① `Gradle requires JVM 17 or later … currently configured to use JVM 8`（默认 `java` 是 JDK 8）⇒ 需显式 `JAVA_HOME=G:\graalvm-jdk-21_windows-x64_bin\graalvm-jdk-21.0.12+7.1`；② `Plugin [id: 'net.neoforged.moddev', version: '2.0.144'] was not found`（Gradle 根指错）⇒ 需 `GRADLE_USER_HOME=F:\MOD_TEST_T1CA`（**21.5.98 的 userdev.jar 只在这里**，`F:\MOD_TEST\caches\` 里没有）；③ `Configuration cache state could not be cached … artifactManifestEntries …` ⇒ 需 `--no-configuration-cache`（ModDevGradle 的配置缓存序列化会失败）。
  **处方**：本机复编译 neoforge 1.21.x 的命令 = JDK 21 + `GRADLE_USER_HOME=F:\MOD_TEST_T1CA` + `--offline --no-configuration-cache` ⇒ **BUILD SUCCESSFUL**。
  **证据等级**：真机（主控实跑三次失败后第四次通过，读数见报告）。
  **T4h 已闭环**（提交 `cfe44e729`）：`scripts/playtest-build-env.mjs`；见 T4h 节。

- **193 · 驱动自动开档与 build.gradle 的 quickPlay 重复开档 ⇒ 同 JVM 自锁 WARN 被体检误判成「坏现场」；附带 build-env 的 `--offline` 判反、wait detail 恒 0、state.json 旧探针字段误导**
  **真机**：neoforge 1.21.5 旧轮日志 `Failed to read level playtest_demo data — IOException: 另一个程序已锁定文件的一部分` 的栈指向 `PlaytestQaDriver` 自己再调 `openWorld`（同日志 25.808 quickPlay 服务器已启动 → 27.690 驱动重复开档失败 → 27.741 玩家照常登录），**同日志后文有 `Dev joined the game` / `[QA] RESULT ok=true`**，旧证据 rounds 也绿；`level.dat` 实测 `Health=20.0f`（玩家并没有死）。同时 `playtest-build-env.mjs --check` 因插件标记件不在缓存里说「`--offline` 不建议加」，实测该档 `--offline` 两次都成功；`wait ticks=40` 判 PASS 但 detail 写 `ticks=0`（结算时 `stepTicks` 已归零）；解释器模式 `state.json` 仍带旧探针默认值 `move.delta=0` / `gui.opened=false`。
  **处方**：驱动只在**标题屏**（`TitleScreen` / `GuiMainMenu`）且尚未进世界才自动开档（`atTitleScreen`）；体检对 `Failed to read level` 做上下文消歧（同日志后文有成功标记 ⇒ 降级不计残留，无则仍 fail-closed）；build-env 的 `--offline` 只按必需件判定；wait detail 记 `requested/elapsed`；解释器模式 `move/block/gui` 输出 `null`。
  **T4h 已闭环**：见 T4h 节 §6/§7；`assert-playtest-driver-compiles` 4 档编译通过。


### 本轮真机复跑 · T4h：三条遗留未修项收口（坑位 182 / 191 / 192，2026-12-16）

**第 0 块 · 结论**：T4g 末尾「本轮明确未修」里的三条本轮全部做掉并提交（`e5a2a28c6` / `cfe44e729`）：**坑位 182**（`exit-code.txt` 跨会话残留）改为**会话开始删陈旧件**（不是覆盖成 0）；**坑位 191**（玩家已死 / 世界未加载伪装成 `delta=0.00`）加**专用失败原因码** `env_player_dead` / `env_world_not_loaded` + `[QA] 环境问题：…` 日志行 + 起客户端前置只读体检脚本；**坑位 192**（本机 Gradle 复编译三件套 env）做成 `playtest-build-env.mjs`（按档判 JDK 大版本、逐件核 Gradle 根构件、给 flags）。**判绿口径一条没放宽**；tier 计数 54 / 11 / 53 未动；两个新脚本**代码里没有本机绝对路径**。

1. **坑位 182 · `exit-code.txt` 跨会话残留（提交 `e5a2a28c6`）**
   - driver 形态：`register()`（会话/进程开始）调 `clearStaleExitCode()` → `Files.deleteIfExists(EVIDENCE_DIR/exit-code.txt)`；轮末写出点改用同一常量 `EXIT_CODE_FILE`。**必须删不是写 0**：0 本身是判绿读数，删掉后判读器读到「缺件」走它自己的 fail-closed 口径。
   - mod 形态：`PlaytestCore` 构造器末尾 `clearStaleExitCode(evidenceDir)`；`onShutdown()` 三分支逐字未动。
   - 验证（仓库外副本抽生成物逐字跑 JVM 探针）：清点 ⇒ `CLEARED(缺件)`；投毒 B（把删除改成写 0）⇒ `STALE_STILL_THERE(旧值仍可被读成绿)`（复现原坑）；还原后 `CLEARED`。

2. **坑位 191 · 环境问题 fail-loud（提交 `e5a2a28c6`）+ 前置体检（提交 `cfe44e729`）**
   - driver 形态：`ENV_PLAYER_DEAD="env_player_dead"` / `ENV_WORLD_NOT_LOADED="env_world_not_loaded"` / `ENV_WORLD_WAIT_TICKS=900`（≈45 s，仅 `WORLD` 非空启用；人手动进世界不误伤）。每步（非 `worldIndependent` 动词）`player.getHealth() <= 0f` ⇒ 日志 `[QA] 环境问题：…` + `finish(false, env_player_dead …)`；无世界/无玩家等满 900 tick ⇒ `env_world_not_loaded`；两处 `createIntegratedServerLoader().start(...)` 抛异常同样归到 `env_world_not_loaded`；轮边界清零 `worldWaitTicks`。
   - mod 形态：`PlaytestCore` 每 20 tick 巡检 `bridge.playerStateJson()`（只读、core 不碰 `net.minecraft.*`，保持 Java 8）；`health<=0` ⇒ `env_player_dead`；`present!=true` 且 `clientPhase` 非 `menu` ⇒ `env_world_not_loaded`（宁可少判：读不到血量不判）；判到打日志 + `abortActiveWalks` 停走；`walk_to` 请求时也先判一次并回 `envProblem:true`。
   - 新增 `scripts/check-playtest-preflight.mjs`（只读）：四项（`session.lock` / 本档客户端 java 进程 / `run\mods` 与 `src` 内 `PlaytestQaDriver` 注入物 / 日志 `Failed to read level` 信号），rc 0 干净 / 1 有残留 / 2 用法错、`--json`，**绝不删不杀**，只给 `mavis-trash` / `taskkill /PID` 建议。
   - 验证（主控独立回盘）：真档 `F:\MOD_TEST\dev\neoforge-1.21.5` 体检 rc=1 且捞出本轮真事故原文 `Failed to read level playtest_demo data`（其余三项 0 命中）；脏夹具 rc=1、干净夹具 rc=0；`--selftest` 12/12。driver 生成物跨 8 档复查（`client.world` / `client.level` 逐档落形、`player.getHealth()` 各档一致）；JVM 探针 `env 0 ⇒ RED:env_player_dead`、`noworld 900 ⇒ RED:env_world_not_loaded`、`env 20 ⇒ 无判定`、`noworld 0 ⇒ 无判定`；投毒 A（`<= 0f` 改 `< 0f`）⇒ 血量 0 不再判（判据承重、非恒真）。

3. **坑位 192 · 本机 Gradle 复编译 env 进仓（提交 `cfe44e729`）**
   - 新增 `scripts/playtest-build-env.mjs`：按档判 JDK 大版本（1.12.2→8；1.13.2–1.16.5→8 或 17；1.17.1+/fabric 1.18+→17；neoforge 1.21.x/26.x→21；wrapper<5 收窄到 8）；JDK 候选只认 env（`MC_SKILL_JDK_BIN` / `JAVA_HOME` / `PATH` / `MC_SKILL_JDK_ROOTS`，区分完整 JDK 与 JRE）；Gradle 根按 `GRADLE_USER_HOME` → `MC_SKILL_EXT_ROOT` 派生 → `MC_SKILL_GRADLE_HOMES` → `~/.gradle`，逐件核 `net.neoforged:neoforge:<ver>:userdev` 等构件，缺件点名哪个根哪个件；给出 `--no-configuration-cache`（neoforge）、forge 1.20.1 的 `-Dnet.minecraftforge.gradle.check.certs=false`、构件齐才建议 `--offline`；`--print` / `--check` / `--run`；`--selftest` 18/18。
   - `package.json`：两个 `--selftest` 挂进 `npm test` 链（`--run` 不进链，按 driver-compiles 范式）；夹具 `scripts/fixtures/playtest-preflight-{clean,dirty}/`、`playtest-build-env-{legacy,neoforge}/`（嵌套 `.gitignore` 放行）。
   - 验证：主控实跑 neoforge 1.21.5 `gradlew compileJava --offline --no-configuration-cache`（JDK 21 + `GRADLE_USER_HOME=F:\MOD_TEST_T1CA`）**BUILD SUCCESSFUL in 13s**（T4g 已记；本轮脚本 `--check` 判定与该三件套一致）。

4. **门链（主控实跑，as-of 2026-12-16）**
   - `npm run build` rc=0 · `assert-playtest-mod-sync` rc=0（core=21 类 · adapters=53 档/110 件 · tests=16 件 · 逐字节一致）· `assert-playtest-driver-compiles` **4 档真 javac 通过 / SKIP=0** · `assert-playtest-intent-gate` rc=0 · `test-core.mjs` rc=0 · `assert-scripts-parse` rc=0（261 脚本）· `assert-test-chain-coverage` rc=0（盘上 10 / 链上 11 / 差集 0）· `assert-script-write-guard` rc=0 · 两个新脚本 `--selftest` 12/12、18/18 · `assert-playtest-mod-sync --selftest` 10/10 · **JDK8 编译 core 21 类 rc=0（49 class）**。
   - **诚实边界**：**真机绿轮见 §5**（fabric-1.21.11 · driver 形态，判读器 `verdict=pass`）；坑位 182/191 的逻辑生效证据另有**仓库外 JVM 探针 + 双向投毒**（A 报告 §4）。本机 `neoforge-1.21.5` 的 `playtest_demo` 仍是「玩家已死 + 曾被锁」的坏现场（体检脚本 rc=1 为证），那份存档上的绿轮需先清死局 + 解锁。
   - 未跑：完整 `npm test` 在本机过慢（`test-scripts.mjs` 单条长跑 CPU 数百秒、整链 15 分钟未收尾），本轮以「定向门 + 链门 + 两个 selftest」收口；链内其余条目本轮未改动。**push 按用户「绿后推送」的指示，在真机绿轮之后执行**。
   - **仓外报告**：`F:\mc-skill-temp\t4h\{A-exitcode-and-envdiag.md, B-preflight-and-buildenv.md}`（A 报告落盘后代理即因 Token Plan 用量上限被掐断；改动与报告均已产出并经主控复核）。

5. **真机绿轮（fabric 1.21.11 · driver 形态 `in_jvm_player_agent` · 2026-12-16 20:22 CST）**
   - 前置体检：`check-playtest-preflight.mjs F:\MOD_TEST\dev\fabric-1.21.11` rc=0（4 项检查全 0 命中）；跑后撤除完再体检 rc=0。
   - 驱动 / 剧本：`generate_playtest_driver --platform=fabric --version=1.21.11 --driverMode=in_jvm_player_agent`（新 dist，生成物 132025 B，含 `clearStaleExitCode` / `ENV_PLAYER_DEAD` / `ENV_WORLD_NOT_LOADED` / `ENV_WORLD_WAIT_TICKS` / `player.getHealth` 共 15 处命中）；挂载 `BaseModClient.onInitializeClient()`（进场 sha256 `62e8a3df…`）；bootstrap 轮 1 + 热载 round 2；意图链 screenshot / observe（`entities=basemod:example_entity`，实测 nearby d=2）/ wait(40) / walk_to（西向，x=51 z=739）/ inventory（slot 0）/ stop。
   - **坑位 182 真机命中**：客户端启动日志 `[20:22:19] … [QA] 会话开始：已清掉上一会话遗留的 exit-code.txt…`（客户端日志里中文被 console 编码显示成 `?`，但该行紧邻 `driver registered` 且点名 `exit-code.txt`）；清点前该文件是 T4g 留下的 `30 0D 0A`，清点后 `exit-code.txt` 的 mtime = 20:22:42（轮末照常重写为 `30 0D 0A`）⇒「会话开始删旧件、轮末写新值」在真机成立。
   - **末轮（round 2）读数**：6/6 intent 全 `ok=true`（walk_to `dist=2.39 tol=3.00 traveled=5.71 min=5.10`）；`rounds.jsonl` 末行 `round=2 ok=true steps=7 done=6 intents=6`；`exit-code.txt` = `30 0D 0A`；`qa.log` 1 条 `[QA] DONE :: [round 2]` + 0 条 `[QA] ERROR`；截图 187391 B（`t4h-fabric-1.21.11_2026-12-16_20.22.31.png`）；判读器 `verdict=pass`，verdictReasons = `exit-code=0` / `state.json=present` / `qa.log 含 1 条 [QA] DONE（无 [QA] ERROR）` / `rounds.jsonl 末轮 ok=true（round 2）`。
   - **如实保留的红轮**：第 1 次真机（20:19，walkDx=+8 东向）`walk_to -> ok=false failure=goto_timeout`（还差 6.30 格）—— 与坑位 187 同因（东向被墙挡在 x≈60.70），其余 5 条 intent `ok=true`；改西向 x−8 重跑转绿；`rounds.jsonl` 保留该轮，判绿只看末行。
   - **撤除复核（主控回盘）**：挂载文件逐字节还原（sha256 = `62e8a3df…`，`match=true`）；`src` 内 `PlaytestQaDriver` 命中 0；`run\mods` = 0；`session.lock` = 0；本档客户端 java 进程 0；撤除后 `compileJava` **BUILD SUCCESSFUL**；原 T2 证据目录**未动**（rounds.jsonl 仍 6 行、exit-code `30 0D 0A`），全部证据在副本 `F:\mc-skill-playtest\T4h-20261216\fabric-1.21.11`（rounds 10 行、末行绿）。
   - **仓外脚本 / 日志**：`F:\mc-skill-temp\t4h\run-t4h\`（`run-dir.mjs` / `launcher.mjs` / `logs\{prep,run,collect,teardown}.log` / `work\logs\t4h-fabric-1.21.11-client.log`）。

6. **真机绿轮（neoforge 1.21.5 · driver 形态 · 2026-12-16 20:42 CST；子代理执行 + 主控回盘复核）**
   - **现场清理（先核后动）**：实测 `playtest_demo\level.dat` 的 `Data.Player.Health=20.0f`、`DeathTime=0`、`HurtTime=0`、`Pos=[4768.5,96,4817.5]`、`slot0=basemod:example_item×7`、`mayfly=1` ⇒ **玩家没死，复活为 no-op，未改 level.dat**；备份 `F:\mc-skill-temp\t4h\run-neoforge\backup\level.dat.bak`（2597 B，sha256 `feed02627563defe…`）。三个存档均无 `session.lock`；体检 rc=1 的来源是旧 `run\logs\latest.log` 里的 `Failed to read level` + `另一个程序已锁定文件的一部分`（同日志后文有 `Dev joined the game` 与 `[QA] RESULT ok=true`）—— 归档该日志（`backup\latest.log.archived`，sha256 `6724e8ec…`）后体检 rc=0。
   - **真机绿轮（新证据目录 `F:\mc-skill-playtest\T4h-20261216\neoforge-1.21.5`，从零 bootstrap 轮 1 + 热载 round 2）**：新 dist 生成物 130108 字符（含 `clearStaleExitCode` / `ENV_PLAYER_DEAD` / `ENV_WORLD_NOT_LOADED`）；挂 `BaseModClient.onClientSetup()`；env `JAVA_HOME=JDK21` + `GRADLE_USER_HOME=F:\MOD_TEST_T1CA` + `--offline --no-configuration-cache`；末轮 6/6 intent 全 `ok=true`（screenshot 234690 B；observe entities=hit `basemod:example_entity` d=2.00；wait；walk_to `dist=2.73 traveled=1.80 min=1.53`；inventory `basemod:example_item`；stop）；`rounds.jsonl` 2 行末行 `ok=true steps=7 done=6 intents=6`；`exit-code.txt` `30 0D 0A`；`qa.log` 1 条 `[QA] DONE :: [round 2]` + 0 ERROR；截图 234690 B；判读器 **`verdict=pass`**。
   - **诚实边界**：新证据目录原本没有旧 `exit-code.txt`，故「会话开始已清掉…」日志本轮**未出现**（不伪造）；`env_player_dead` / `env_world_not_loaded` 判红路径本轮未实际触发（只验证存在于生成物）；撤除复核（主控回盘）：`BaseModClient.java` sha256 还原 `7296ac9e…`、`src/.../basemod/playtest` 与 `proj/playtest` 不存在、`run\mods`=0、`session.lock`=0、`src` 内 `PlaytestQaDriver` 命中 0、复编译 BUILD SUCCESSFUL、体检 rc=0；旧的 T4g/T2 证据未动。

7. **新发现 7 条逐条处置（坑位 193）**
   - **#1 驱动与 quickPlay 重复开档自锁（已修）**：`PlaytestQaDriver` 自动开世界加 `atTitleScreen(client)` 闸门（识别 `TitleScreen` / `GuiMainMenu`）并要求 `client.player == null && client.world == null`；相位机 case 0 同样只在标题屏才开档，已由 quickPlay 带进世界则只置 `openRequested=true` 不再开档。`check-playtest-preflight.mjs` 对 `Failed to read level` 做上下文消歧：同日志后文出现 `logged in` / `joined the game` / `[QA] DONE` ⇒ 记 `downgraded`（不计 residue）；无成功标记仍 fail-closed 命中。selftest 12→15 例。
   - **#3 build-env 的 `--offline` 建议与实测相反（已修）**：`artifactsReady()` 只按**必需件**判定（提示件如 neoforge 插件标记件缺失不挡离线）；neoforge 1.21.5 实测 `--offline` 跑 runClient/compileJava 两次都成功。真档 `--check` 现在输出 `附加参数: --no-configuration-cache --offline`；selftest 18→21 例。
   - **#4 `wait` 意图 detail 恒 `ticks=0`（已修）**：新增 `intentWaitRequested` / `intentWaitElapsed`，detail 改为 `requested=40 elapsed=40`（判定时 `stepTicks` 已归零，不能再用它）。
   - **#5 `state.json` 旧探针字段 `move/block/gui` 恒默认值（已修）**：解释器模式（`USE_INTERPRETER=true`）这三块输出 `null`（旧相位机模式保持原样），避免被误读成「没移动 / 没开 GUI」。
   - **#2 玩家已死前提与实测不符（非 bug，已核实）**：实测 `Health=20.0f`；未改 `level.dat`；本轮不额外引入 level.dat 解析（记台账，preflight 继续以日志信号为准）。
   - **#6 `qa.log` 只保留末轮（设计取舍，记口径）**：判读器「无 `[QA] ERROR`」只证明末轮；历史错误看 `rounds.jsonl`。本轮不改判读器。
   - **#7 客户端 stdout 中文变 `?`（环境编码，记口径）**：`qa.log` 本身 UTF-8 正常；判绿/判红用 ASCII 标记（`[QA] DONE` / 原因码）；本轮不改驱动日志编码。
   - **门链（修后主控实跑）**：`npm run build` rc=0；`assert-playtest-mod-sync` rc=0；`assert-playtest-driver-compiles` 4 档真 javac 通过/SKIP=0；`assert-playtest-intent-gate` rc=0（执行器 134231 字符）；`test-core.mjs` rc=0；`check-playtest-preflight --selftest` 15/15；`playtest-build-env --selftest` 21/21；`assert-scripts-parse` rc=0（263）；`assert-test-chain-coverage` rc=0；`assert-script-write-guard` rc=0；文档门（authoring-lint / rule-internal-refs / lint-skill-verified-api / doc-cache-bounds / skill-mirrors）全 0。真档复核：neoforge-1.21.5 体检 rc=0；build-env `--check` rc=0 且建议 `--offline`。
   - **仓外报告**：`F:\mc-skill-temp\t4h\C-neoforge-run.md`。
