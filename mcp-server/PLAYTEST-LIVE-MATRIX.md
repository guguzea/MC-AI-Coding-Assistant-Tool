# Near-live Playtest for mod authors

Run `generate_playtest_driver --platform=fabric --version=1.21.11 --liveCoverageOnly` (MCP arguments: `{"platform":"fabric","version":"1.21.11","liveCoverageOnly":true}`). This is a read-only inventory, not a test. The near-live driver and the scripted GUI-transfer workflow are separate; `guiClientRoute` is not evidence for near-live capabilities.

- **58 exact Java loader/version combinations:** movement and opt-in preview source, with a real Java compilation check for all 58.
- **Dedicated native evidence:** seven verified movement and held-stop targets (three are control-only); four are independently known to serve real frames. Fabric 1.21.11, Quilt 1.21.11 and NeoForge 1.21.10 have passed the full set together in a single recorded round. An aggregate is not a support promise for a different client/version.
- **Installation is a separate check:** The dedicated Fabric 1.14.4 driver uses official Loader 0.10.5+build.213 and does not alter the old author scaffold pin. Loader 0.3.7.111 cannot install the required API modules. Native launch under the new pin is not yet verified. Fabric 1.17.1 compiled against its declared Loader 0.11.7.

## How to run

1. Generate the exact driver, for example `generate_playtest_driver --platform=fabric --version=1.21.11 --driverMode=temporary_client_tick_driver --liveSessionId=<lowercase-uuid>`, and follow its client-only registration instructions.
2. Use a dedicated local game directory, never a player's normal instance or remote server. Set its `MC_SKILL_PLAYTEST_LIVE_SANDBOX` and `MC_SKILL_PLAYTEST_LIVE_SESSION`. Configure the tool host with the authorized parent directory `MC_SKILL_PLAYTEST_ROOT` and `MC_SKILL_PLAYTEST_ALLOW=1`. For the old profiles that emit an owner marker, put it only in the new and exactly named disposable world.
3. Use `playtest_live watch` to obtain the round and sequence, then send one confirmed bounded `act`. If the reply says it could not observe the action, watch that same round rather than resending. Use `stop` for the same round to clear the held binding and revoke existing frames.
4. For profiles with an enabled preview, opt in with `MC_SKILL_PLAYTEST_LIVE_FRAME=1`, wait for `frameOptIn:true`, then request each fresh frame. At most one private pending readback and a bounded encoding queue are allowed. The minimum capture interval is 500 ms and individual frame requests expire after 2 seconds; no raw pixels travel through MCP. This is an interactive request-based preview, not low-latency video, audio or desktop control.

## Verified behavior and limits

**ModLoader 1.2.5, 1.5.2 and 1.6.2 have native control evidence only.** Each exact generated driver ran in its own new local world. Both movement directions were observed, reconnect did not replay the last request, and stop cancelled a held action and released its key as independently observed. Their new optional LWJGL2 private PBO source compiled against all three exact launcher libraries; no native frame was sampled. ModLoader 1.2.5 verifies its pre-integrated local save handler; 1.5.2 and 1.6.2 separately verify the exact local memory connection, unpublished integrated server and actual save path. Preserve the original 1.5.2 launcher classpath; adding a wildcard that introduces a second BouncyCastle provider can prevent the integrated server from starting. These tests do not certify an arbitrary third-party launcher.

| Native control | Forward / back blocks | Host-to-receipt ms (two samples) |
| --- | ---: | ---: |
| ModLoader 1.2.5 | 1.684 / 0.241 | 842 / 727 |
| ModLoader 1.5.2 | 2.200 / 2.115 | 1520 / 888 |
| ModLoader 1.6.2 | 1.177 / 0.905 | 656 / 691 |

**NeoForge 1.21.10:** the exact 21.10.64 client in a new disposable flat world observed forward/backward motion (0.832 blocks, 931/641 ms), all four requested real 512×287 JPEGs (1496/442/240/319 ms, first before movement), reconnect without replay, held-key cancellation and revocation in the same session. Four observations are a bounded smoke, not a sustained-frame-rate claim. A separate long-run attempt produced no timing samples: the sandbox guard rejected a Java NIO listener during fresh-world startup, and the owned client was stopped without relaxing the guard.

**NeoForge 1.21.11:** bidirectional movement, real preview, wrong-round denial, held-key cancellation, and disconnect/lease expiry/reconnect without restoring input have all been observed. Its 20-request pressure rounds still miss a cold frame, so the full round is not certified. Round-trip measurements include tool/mailbox transport and actual game observation; 12 game ticks do not always equal 600 ms. Each row below is a separate run under the same effective disposable configuration (render distance 4, simulation distance 12, FPS 40, VSync off). P50/P95 use nearest rank and the frame column includes all scheduled request waits, including timeouts.

| Trial | Frames observed | Frame P50 / P95 ms | First requested frame | Movement P50 / P95 ms |
| --- | ---: | ---: | --- | ---: |
| Existing JPEG encoder warmup | 18 / 20 | 482 / 2209 | Timeout at 2389 ms | 700 / 1471 |
| Experimental private blank-texture GPU warmup | 19 / 20 | 471 / 767 | Timeout at 2663 ms | 687 / 1091 |
| Experimental first-frame 320×180 cap | 19 / 20 | 420 / 776 | Timeout at 2359 ms | 670 / 1167 |

Neither prior experiment is on by default. The private GPU warmup took 1995 ms and still missed the first real request. With the smaller first frame, the first request spent 573 ms before claim, followed by 1314 ms awaiting GPU readback; encoding and atomic publication still had to fit before the unchanged deadline. Profile the request claim, readback and file write separately before changing the transport, and rerun multiple cold starts. Never extend the frame lease, replay an unverified action or count a stale frame as success.

**Compiler-only expansion:** exact Java 8 Rift 1.13.2 listener, control and post-HUD PBO helper; Java 8 Forge 1.16.5 control and exact save check (without frames); Forge 1.17.1/1.18.2/1.19.4 client END tick plus PBO on their exact mapped game, event bus and Windows LWJGL. NeoForge 1.20.1 used the actual NeoForged 47.1.106 userdev patch and matching Minecraft mappings, not a similarly named Forge package. NeoForge 1.20.6 used 20.6.139 with the declared EventBus and FML. NeoForge base 26.1 used 26.1.0.19-beta and Java 25, not 26.1.2. These checks alone do not test mod packaging, safe native launch, renderer timing or real preview on these profiles.

### Optional lower-bandwidth preview

Set MC_SKILL_PLAYTEST_LIVE_FRAME_FAST=1 on the dedicated test client, in addition to MC_SKILL_PLAYTEST_LIVE_FRAME=1. The optional preset keeps at most 384×288; default remains at most 512×384. For a 16:9 source that is 384×216 rather than 512×288 (44% fewer RGBA bytes to read back), at the cost of some detail. It never enlarges a small source, adds another GPU request, extends the two-second freshness window, renews a lease, or changes a game or driver setting. The source and headless fixture verify the bound, not GPU timing.

The host keeps one directory watcher alive per waiting operation and arms it before its first read. With a synthetic 2×2 JPEG and a forced missed-notification window (12 trials per implementation), file-to-reply P95 went from 115 to 13 ms; with ordinary synthetic publication P95 was 15 vs 17 ms. This removes a missed-update delay; it is not a measurement of frame production or gameplay latency.

### Legacy preview follow-up (compile and hook inspection only)

| Initially missing preview | Result and boundary |
| --- | --- |
| Fabric 1.17.1 | Shared private PBO compiled with declared Loader 0.11.7, declared Mixin 0.9.4+mixin.0.8.2 and Java 16. The selected mapped Framebuffer.draw(II)V seam is before window swap. No native frame. |
| Forge 1.16.5 | Java 8 private PBO compiled with exact Forge API and owner marker. The END render event follows game rendering and precedes framebuffer blit. Actual GL32 availability and pixels are unverified. |
| Fabric 1.16.5 | Java 8 private PBO compiled with exact Loader/Mixin and legacy GL state methods. Requires an extra preview-only new-world marker against the active server save path. The stock GLFW context request is OpenGL 2.0; if the actual game context lacks GL32, no frame appears. No native frame. |
| Fabric 1.14.4 | Dedicated client metadata, Java 8 control and PBO compile with official Loader 0.10.5+build.213, Mixin 0.8.2+build.24 and exact API modules. Preview verifies the active integrated save, then uses the original game framebuffer just before its on-screen draw. Native load/preview remains unverified. |
| ModLoader 1.2.5 | Exact post-render ModLoader callback with the pre-integrated owned save and scoped private PBO. Disassembly and Java 8 compilation only for preview. |
| ModLoader 1.5.2 | Exact post-render callback, unpublished integrated server and native local-memory session, with original launcher libraries. Disassembly and Java 8 compilation only for preview. |
| ModLoader 1.6.2 | Exact post-render callback and matching unpublished local server/save, not the pre-world bridge bootstrap. Disassembly and Java 8 compilation only for preview. |

The exact ModLoader GUI callback only revokes an already armed round; it never captures a menu. The three LWJGL2 adapters additionally refuse unsupported, multisampled, non-default or mismatched game drawables rather than falling back to a blocking screenshot. A compiled GL32 adapter on other profiles still needs a real OpenGL 3.2-capable dedicated renderer. It may refuse to show a frame without affecting verified movement. Pixel bounds, scope and cleanup fixtures are not substitutes for a real-client preview. Escape and actual desktop focus-loss were not part of these new native rounds.

**给模组作者：** 上表的“源码可生成”“精确依赖通过编译”“真机观察到”是三件事。专用游戏实例、世界归属、当前会话、停控和画面撤销都要满足；只有实际回执与真实状态变化才能记通过。
