# Playtest 近实时操作与 GUI 覆盖 / Near-live Playtest and GUI coverage

## 近实时会话 / Near-live session

仅支持 Fabric 1.21.11 临时客户端驱动、专用开发客户端和可弃用的本地单人世界。不会自动启动、加入世界或操控桌面。 Use only the Fabric 1.21.11 temporary client driver in a dedicated dev client and a disposable integrated single-player world. Nothing launches, joins a world, or controls the desktop automatically.

1. 用小写 UUID 生成驱动。不要传入 `enterWorld`、`plan` 或启用 `watchPlan`。根据生成结果，将 Java 文件放入隔离模组工程并在该工程客户端入口调用生成的 `register()`。 Generate with a lowercase UUID, and omit `enterWorld`, `plan`, and `watchPlan=true`. Install the emitted Java and call its `register()` from the isolated project's client entry point.

```powershell
node mcp-server/dist/cli.js generate_playtest_driver --platform=fabric --version=1.21.11 --driverMode=temporary_client_tick_driver --liveSessionId=11111111-1111-4111-8111-111111111111
```

2. 手动启动专用开发客户端，设置 `MC_SKILL_PLAYTEST_LIVE_SESSION` 为同一 UUID，`MC_SKILL_PLAYTEST_LIVE_SANDBOX` 为该开发客户端专用 `runDirectory` 的规范绝对路径。仅进入本地测试世界，保持当前游戏窗口聚焦。 Launch the dedicated client yourself with these two variables set to the same session ID and the exact canonical, dedicated `runDirectory`, respectively. Enter only the local test world; keep its game window focused.

3. MCP 服务进程设置 `MC_SKILL_PLAYTEST_ALLOW=1` 与 `MC_SKILL_PLAYTEST_ROOT`（明确授权的绝对父目录）。调用 `playtest_live`；以下路径是示例，替换为实际专用目录。 Start the MCP service with those settings, using an explicitly authorized absolute parent of the chosen sandbox. Example tool arguments:

```json
{"action":"watch","sandboxDir":"F:/playtest-dev/run","sessionId":"11111111-1111-4111-8111-111111111111","confirmed":true,"timeoutMs":1000}
```

使用实际观察值：将 `observation.roundId` 和 `observation.seq` 填入下例，下一次观察可用 `afterSeq` 等待更新。带确认的观察请求可续 5 秒租约。动作要与当前轮次和观察序号相符；`id` 标识动作，`actionSeq` 按顺序提交。 Use the actual observation's round ID and sequence below; use `afterSeq` on later watches to await a newer observation. Confirmed watches can renew the five-second lease. Bind each action to the observed round and sequence, with a unique ID and ordered action sequence.

```json
{"action":"act","sandboxDir":"F:/playtest-dev/run","sessionId":"11111111-1111-4111-8111-111111111111","roundId":"22222222-2222-4222-8222-222222222222","observedSeq":7,"confirmed":true,"id":"first-step","actionSeq":1,"key":"forward","ticks":4,"timeoutMs":1000}
```

仅允许 `forward`、`back`、`left`、`right`，每次 1–12 tick。通过要观察到预期方向的实际位移；仅入队不算。重复请求可能返回原回执；冲突和陈旧请求不能再执行。 Movement stays inside the game, and only observed intended displacement can pass, never a queued request. Duplicates may return the original receipt; stale and competing actions cannot execute again.

```json
{"action":"stop","sandboxDir":"F:/playtest-dev/run","sessionId":"11111111-1111-4111-8111-111111111111","roundId":"22222222-2222-4222-8222-222222222222"}
```

Escape、窗口失焦、打开界面、世界/角色/窗口变化、租约到期或停止请求都会停止并释放方向键。这不是视频流或自动驾驶；不操控桌面、不连接外部多人服、不读取密钥或世界种子。 Escape, focus loss, an open screen, a world/player/window change, expiry, or stop releases movement keys and ends control. No video stream, desktop control, external multiplayer, secrets, or seed reads.

## 可选的单帧本地画面 / Optional local single frame

只在上面的 Fabric 1.21.11 隔离实例里启用。需要把 生成的 `playtest/mixin/PlaytestLiveFrameMixin.java` 放入测试项目指定 Java 包，将 `mc-skill-playtest-live-frame.mixins.json` 放入客户端资源目录，并在**仅测试客户端**的 `fabric.mod.json` 的 `mixins` 数组加入 `{"config":"mc-skill-playtest-live-frame.mixins.json","environment":"client"}`（保留已有项目条目）。专用游戏进程再设置 `MC_SKILL_PLAYTEST_LIVE_FRAME=1`。没有客户端 Mixin 或没有明确开关时，观察不会报告 `frameOptIn:true`。不将这些文件装入正式模组。

保持 Mixin 在生成的 `.playtest.mixin` 子包，普通客户端入口和 `PlaytestLive` 留在父包。Keep the Mixin in the generated `.playtest.mixin` package; do not put the client entrypoint or live bridge inside the Mixin package.

For this exact Fabric test client only: install the generated Java and resource above, merge the client Mixin entry, and opt in via the game process environment. Do not ship the test Mixin. The game must be a focused private integrated world. Wait for `phase: ready` and `frameOptIn:true` in a confirmed `watch`. A frame never creates or renews the five-second lease; continue confirmed watches only while the owner has authorized the session.

```json
{"action":"frame","sandboxDir":"F:/playtest-dev/run","sessionId":"11111111-1111-4111-8111-111111111111","roundId":"22222222-2222-4222-8222-222222222222","confirmed":true,"afterFrameSeq":0}
```

```powershell
node mcp-server/dist/cli.js playtest_live --action=frame --sandboxDir=F:/playtest-dev/run --sessionId=11111111-1111-4111-8111-111111111111 --roundId=22222222-2222-4222-8222-222222222222 --confirmed=true
```

MCP 和普通 CLI 都**仅返回元数据**（轮次、帧序号、tick、尺寸、时间）；不是动作回执或通过证据。不读桌面、不发送 JPEG 到远端或模型、不保存截图历史。一次只处理一帧，最多每 500 毫秒接受一次；帧最多 512×384、96 KiB，最多保留 2 秒，撤销时清除。超时不重用上一帧。意外杀进程可能在私有目录留下单帧；下一次启动前关闭客户端并手动删除旧隔离沙盒即可。 Timing is a limit, not a live latency measurement. Frame bytes stay in the local game mailbox and the optional local viewer; the normal interfaces never return them.

Windows 作者可从自己的终端，**在游戏保持聚焦时**（例如先安排命令再回到测试窗口），请求一次短暂、无抢焦点的本地预览。不要通过远端工具运行显示脚本。路径和 UUID 均为示例，必须替换为实际配置。游戏原来的设备控制仍只用独立的 `act`；按 Escape 或发 `stop` 立即撤销。当帧已失效、不受支持或尚未有实际回执时，不显示旧图。 The optional Windows viewer is local and transient. It displays no image when the matching frame is unobserved or revoked.

```powershell
node mcp-server/scripts/open-playtest-live-frame.mjs --show-local F:/playtest-dev/run 11111111-1111-4111-8111-111111111111 22222222-2222-4222-8222-222222222222
```

## GUI 覆盖矩阵 / GUI coverage matrix

```powershell
node mcp-server/dist/cli.js generate_playtest_driver --platform=fabric --version=1.21.11 --guiCoverageOnly
```

这 58 个目标是静态源代码的精确并集，不是 58 项已支持或已通过。逐行区分实现及适配器缺失；没有编译或真机证据的行不能算已验证。 The 58 targets are the exact union from static source, not 58 supported or passing checks. Inspect implementation and adapter gaps per row; the report does not establish compilation or gameplay.

本次验收 / Recorded offline validation:

- 54 个临时客户端点版已实现：Fabric 18、Quilt 10、Forge 10、NeoForge 14、LiteLoader 1.12.2、Rift 1.13。The 54 temporary-client targets are implemented at exact versions, not ranges.
- 23 档用真实具名构件编译完整生成驱动（Fabric/Yarn 13、Quilt 10，加载器回调用测试桩）。31 档编译实际生成的原生 GUI 助手，而不是整个加载器工程；其中 NeoForge 1.20.1/1.20.6 仅核对应点版的原版映射 API，未核 NeoForge 整包或 Loader 集成。23 full generated drivers compiled against named artifacts plus callback stubs; the other 31 compile checks cover the emitted native helper only. NeoForge 1.20.1 and 1.20.6 use exact mapped vanilla ABI only.
- 仍有 4 档未实现：Rift 1.13.2、ModLoader 1.2.5 / 1.5.2 / 1.6.2。现有生成桥缺同时验证原生容器槽和玩家物品栏的可观测转移动作；截屏或界面名不算转移。Four two-in-one-only targets remain unsupported; their existing adapters do not expose the direct container slot, player inventory, and native quick-transfer evidence required together.
- `recordedOfflineEvidence` 是这次工作的历史验证层级，不会使查询本身发生编译，也不表示启动过游戏。No live game or video was tested; the query itself neither compiles nor runs a client.
