# 游玩测试步骤与 GUI 结果 / Playtest steps and GUI outcomes

先核对计划，再生成和执行。预检不是游玩通过。 Validate the plan before generating and running it. A ready plan is not a passing Playtest.

## 预检 / Validate the plan

在仓库根运行（先构建 MCP 服务）。Run from the repository root after building the MCP server.

```powershell
node mcp-server/dist/cli.js generate_playtest_driver --preflightOnly --platform=fabric --version=1.21.11 --driverMode=temporary_client_tick_driver --plan='["mark gui:start","gui_transfer slot=2 item=example:output slotDelta=-1 inventoryDelta=1 timeout=80"]'
```

MCP 调用 / MCP call:

```json
{
  "name": "generate_playtest_driver",
  "arguments": {
    "preflightOnly": true,
    "platform": "fabric",
    "version": "1.21.11",
    "driverMode": "temporary_client_tick_driver",
    "plan": [
      "mark gui:start",
      "gui_transfer slot=2 item=example:output slotDelta=-1 inventoryDelta=1 timeout=80"
    ]
  }
}
```

`planContract` 的预检状态包括 `ready`、`invalid`、`unsupported`；它列出步骤 ID、动作、参数、预期、超时和规范化计划的字节摘要。序号忽略空行和注释。运行验证仍为 `not_run`。 The preflight reports `ready`, `invalid`, or `unsupported`, with step IDs, actions, arguments, expectations, timeouts, and a digest of the canonical plan bytes. Blank lines and comments do not consume ordinals. Runtime verification remains `not_run`. 老指令的细节由现有驱动解释，未验证的 loader / 模式不会生成可执行合同。 The existing driver still defines legacy option semantics; only modes with the verified Java interpreter can consume a custom step contract.

移除 `--preflightOnly`（MCP 则省略 `preflightOnly`）来生成驱动。驱动使用同一份规范化计划，并输出 `playtest/step-contract.json`。已有指令、默认计划和热重载保留原行为。 Remove the preflight flag to generate the driver. It uses the same canonical plan and emits `playtest/step-contract.json`. Existing commands, default plans, and hot reload keep their original behavior.

将输出的约定 JSON 放到明确指定的模组工程中，可额外运行： Copy the generated contract into the selected mod project to run this optional check:

```powershell
node mcp-server/scripts/check-playtest-preflight.mjs "F:/mods/MyMod" --step-contract=playtest/step-contract.json --json
```

该检查读取声明的生成产物，不核对之后手改或热重载的 `plan.txt`，也不启动游戏。 The check reads the declared generated artifact, not later edits or hot reloads of `plan.txt`, and does not launch the game.

## GUI：冒烟与实际转移 / Smoke check versus actual transfer

`gui` 仍是开屏、点击、关屏的冒烟测试。要验证实际转移，必须使用实际实现了 GUI 适配的精确加载器 / 点版和临时客户端 tick 驱动，才能运行 `gui_transfer`。作者在自己的可弃用测试环境中先打开非玩家 `HandledScreen`（例如用已有交互步骤打开加工机），并布置对应槽位和有空间的玩家背包。 `gui` remains an open/click/close smoke check. Use a temporary client tick driver for an exact loader/version with an implemented GUI adapter to run `gui_transfer`. In a disposable test environment, open a non-player `HandledScreen` first and prepare its slot and a player inventory with room.

示例 `gui_transfer slot=2 item=example:output slotDelta=-1 inventoryDelta=1 timeout=80` 只发送一次 `QUICK_MOVE`。通过必须观察到该槽位中的指定物品减少 1、玩家物品栏中的同一物品增加 1，且变化连续三个 tick 稳定。用处理器的槽位编号，不是屏幕坐标。超时单位是 Java tick（1–1200；默认 80）。可选用 `watchPlan=false` 和等待步骤给手动打开界面留出时间。 The example sends one `QUICK_MOVE`. It passes only after observing both stable deltas for that item: one fewer in the specified handler slot and one more in the player inventory, for three consecutive ticks. Use the handler slot index, not screen coordinates. The timeout is in Java ticks (1–1200; default 80). Optionally use `watchPlan=false` and a wait step to allow manual setup.

发送点击不算通过。错误或无变化到期失败；不支持或无法观测不通过。结果对照预期与实测。工具本身不读取真实玩家世界、不运行作者代码；要获得实测结果，作者应明确启动自己的测试客户端。 Sending a click does not pass the step. Wrong or missing changes at the deadline fail; unsupported or unobservable scenarios cannot pass. Compare expected and observed results. The tooling itself does not access live player worlds or execute author code; deliberately run your own disposable test client to obtain runtime evidence.

查看本轮 `inspect_playtest_evidence` 输出中的 `artifacts.guiTransfers`。仅同轮同一步的实际差值可作为证据，缺失/上一轮凭证不能用于判通过；客户端观察不是服务端存盘证明。 Read `artifacts.guiTransfers` in the evidence inspector. Only matching actual deltas for that step in the completed round count; this is a client observation, not proof of server-side persistence.

未实现适配的加载器和点版、外部桥和 JVM 意图模式不能用这一断言；它们原来的 `gui` 冒烟能力不受影响。Targets without an implemented adapter, the external bridge and the JVM intent mode cannot use this assertion. They keep their existing smoke checks where available.

这五档生成源码已用对应 Yarn named Minecraft 构件与 Fabric 回调桩离线编译：1.20.1 用 JDK 17，其余用 JDK 21。编译不证明游戏已启动或发生真实转移。Each generated driver was compiled offline against its matching Yarn-named Minecraft artifact and Fabric callback stubs: JDK 17 for 1.20.1, JDK 21 for the rest. This is not an in-game result.

有对应本机 Loom 缓存时可从 `mcp-server/` 重验。With the matching local Loom cache, verify from `mcp-server/`:

```powershell
npm run build
node scripts/assert-playtest-driver-compiles.mjs fabric/1.20.1 fabric/1.21.1 fabric/1.21.3 fabric/1.21.4 fabric/1.21.11 --require
```

完整精确版本表、验证层级及独立的近实时会话指南见 [Playtest live and GUI coverage](playtest-live.md)。For the exact compatibility matrix, validation levels, and separate near-live mode, see [Playtest live and GUI coverage](playtest-live.md).
