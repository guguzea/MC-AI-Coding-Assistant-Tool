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
