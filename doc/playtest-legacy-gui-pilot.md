# ModLoader 1.2.5 旧版 GUI 试点 / Legacy GUI pilot

这是独立的 ModLoader 1.2.5 GUI 试点。生成工具只输出源码，本身不执行游戏或验证安装；它不改变常规 GUI 覆盖或正式 Playtest 判定。

一次独立的真实 ModLoader 1.2.5 单人测试验证了开箱后未授权只读，显式授权后通过原生快捷转移使箱格 1→0、背包 0→1，并取得三个不同游戏 tick 的匹配回执。其他版本或安装未获这一结论。

This standalone generator only emits source. A separate exact native 1.2.5 disposable single-player run observed an unchanged unarmed slot, then a real chest-to-player transfer and a matching receipt across three distinct ticks. Neither the generator nor a pilot receipt certifies the ordinary Playtest workflow.

```powershell
$round = [guid]::NewGuid().ToString()
$pilot = @{roundId=$round; slot=2; itemId=1; damage=0; slotDelta=-1; inventoryDelta=1} | ConvertTo-Json -Compress
node mcp-server/dist/cli.js generate_playtest_driver --platform=modloader --version=1.2.5 "--legacyGuiPilot=$pilot"
```

MCP 同名工具传 `platform: modloader`、`version: 1.2.5` 和 `legacyGuiPilot` 这个对象。不启用写盘、普通剧本或自动进世界。槽编号是当前容器的槽，不是画面坐标；物品 ID 和 damage 是该旧版本数字身份，不把现代资源名猜成旧 ID。 Use the same arguments in MCP. The pilot will not write into the mod project or launch the game. Choose a handler slot and exact legacy numeric item ID plus damage.

只有在可弃用的专用 ModLoader 1.2.5 客户端才手动编译和安装两个生成的 Java 文件，且不要安装到玩家世界或服务器。 Only manually install the two Java sources in a separate, focused developer client and a disposable local single-player world, never a player world or a server.

1. 客户端 JVM 的 `MC_SKILL_LEGACY_GUI_PILOT` 设成生成时的 UUID，`MC_SKILL_LEGACY_GUI_SANDBOX` 设成专用游戏目录的规范绝对路径。 Set these properties as environment variables for the test client process: the exact UUID and the dedicated game directory.
2. 准备目标容器、准确 ID/损伤值和主背包空间。打开容器后，在专用游戏目录下的 `mc-skill-legacy-gui/arm.txt` 写入该 UUID（ASCII，可有一个 LF）；不要预先或在旧轮留着授权文件。令牌只在短时间内有效。 Open the intended container first. Then write the UUID as ASCII, optionally one LF, to `mc-skill-legacy-gui/arm.txt` in the sandbox. The arm expires after 20 seconds. Do not leave an old arm file or reuse the round UUID.
3. 在同一目录查看 `<roundId>.receipt.json`。固定轮次和动作、同一个容器和窗口 ID、三个不同游戏 tick 且两边数字差值吻合，才报告 `observed`；重复渲染帧不计。`<roundId>.accepted` 防止重启后重放；没有回执不代表通过。 The matching window, player inventory and slot must show the declared delta on three distinct game ticks. Render repeats do not count. A persistent acceptance file prevents replay. The pilot receipt is not a standard Playtest verdict.

## Offline verification / 离线复验

从 `mcp-server/` 运行 `npm run test:playtest-legacy-gui125`。`MC_SKILL_LEGACY125_CLIENT_JAR` 指向 Mojang 官方清单的 1.2.5 客户端 JAR；试验先验证长度和 SHA-1，再编译原生助手。启动器回调只用签名替身编译；没有启动 Minecraft 或验证真实容器转移。 Also set `MC_SKILL_LEGACY125_LWJGL_JAR` to the manifest-pinned LWJGL 2.9.0 JAR. This compiles the helper against both exact SHA-verified artifacts. A signature stub verifies the old ModLoader callback's source shape only. The flight does not execute Minecraft or prove in-game behavior.
