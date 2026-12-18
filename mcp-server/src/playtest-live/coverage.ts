import { getGuiCoverage } from "../playtest-steps/gui-coverage.js";
import { getLiveClientProfile } from "../generators/playtest-live-profiles.js";

const BASELINE = "c9f113023d880041b5c0e2f8c0c502b330754da7";
const NATIVE_REPORTS: Readonly<Record<string,{movement:boolean, frame:boolean, heldStop:boolean, complete:boolean, baseline:string|null, summarySha256:string|null, stopSummarySha256?:string}>> = {
  "modloader/1.6.2": {movement:true,frame:false,heldStop:true,complete:false,baseline:null,summarySha256:"76afb308e525bdf80e32e4c803b0511b2f0993b543183e707d349eff63fdd524"},
  "modloader/1.5.2": {movement:true,frame:false,heldStop:true,complete:false,baseline:null,summarySha256:"1182ee44e5339a21f8737cac1d9977a6825b1d110b2e07770ae75c1553936c93"},
  "modloader/1.2.5": {movement:true,frame:false,heldStop:true,complete:false,baseline:null,summarySha256:"c01d377db548552bc31ec0b0c7b79b242073a06fbaa52b614ed46f701027996b"},
  "fabric/1.21.11": {movement:true,frame:true,heldStop:true,complete:true,baseline:BASELINE,summarySha256:null},
  "neoforge/1.21.10": {movement:true,frame:true,heldStop:true,complete:true,baseline:null,summarySha256:"0d5b5dc42c1a140be598fc948ea74a15d3b569755b8c36f9e641a4e779784b8d"},
  "neoforge/1.21.11": {movement:true,frame:true,heldStop:true,complete:false,baseline:null,summarySha256:"416c3631654f83233ed3fc96fd29ff7aa14417a3796ce631754f5d9d4e649fec",stopSummarySha256:"473288fb5ed837084c083bc5a1b503e89114d43f6119d26355939a59c2579ec6"},
  "quilt/1.21.11": {movement:true,frame:true,heldStop:true,complete:true,baseline:null,summarySha256:"3039ed3e6c4dc58ef2b76c23932bb932ba8a33381ff9a0eca03a31c27c9ec113"},
};
const EXACT_GENERATED_COMPILE = new Set([
  "rift/1.13", "rift/1.13.2", "modloader/1.2.5", "modloader/1.5.2", "modloader/1.6.2", "neoforge/1.20.1",
  "forge/1.17.1", "forge/1.18.2", "forge/1.19.4", "neoforge/1.20.6", "fabric/1.14.4", "fabric/1.17.1",
  "fabric/1.21.1", "fabric/1.21.3", "fabric/1.21.4", "fabric/1.21.8", "fabric/1.21.10",
  "forge/1.12.2", "forge/1.13.2", "forge/1.14.4", "forge/1.15.2", "forge/1.16.5", "liteloader/1.12.2", "forge/1.20.1", "forge/1.20.4",
  "neoforge/1.20.4", "neoforge/1.21.1", "neoforge/1.21.3", "neoforge/1.21.5", "neoforge/1.21.8", "neoforge/1.21.10", "neoforge/1.21.11",
  "fabric/1.16.5", "fabric/1.18.2", "fabric/1.19.4", "fabric/1.20.1", "fabric/1.20.4",
  "quilt/1.18.2", "quilt/1.19.4", "quilt/1.20.1", "quilt/1.20.4",
  "fabric/26.1", "fabric/26.1.1", "fabric/26.1.2", "fabric/26.2", "fabric/26.3",
  "neoforge/26.1", "neoforge/26.1.1", "neoforge/26.1.2", "neoforge/26.2", "neoforge/26.3",
  "quilt/1.21.1", "quilt/1.21.3", "quilt/1.21.4", "quilt/1.21.8", "quilt/1.21.10", "quilt/1.21.11",
]);
const HISTORICAL_LOADER_COMPILE = new Set(["fabric/1.14.4","fabric/1.17.1"]);
const ISOLATED_ADAPTER_ABI = new Set(["forge/1.17.1","forge/1.18.2","forge/1.19.4","neoforge/1.20.6"]);
const BLOCKERS: Readonly<Record<string,string>> = {
  "forge/1.20.1": "Exact generated control and OpenGL PBO Java compiled using this client’s own pinned game and loader bus. The native render hook runs after game rendering and before blit in the verified bytecode; no live preview or client launch was verified.",
  "forge/1.20.4": "Exact generated control and OpenGL PBO Java compiled using this client’s own pinned game and loader bus. The native render hook runs after game rendering and before blit in the verified bytecode; no live preview or client launch was verified.",
  "neoforge/1.20.4": "Exact generated control and OpenGL PBO Java compiled using this client’s own pinned game and loader bus. The native render hook runs after game rendering and before blit in the verified bytecode; no live preview or client launch was verified.",
  "neoforge/1.21.1": "Exact generated control and OpenGL PBO Java compiled using this client’s own pinned game and loader bus. The native render hook runs after game rendering and before blit in the verified bytecode; no live preview or client launch was verified.",
  "neoforge/1.21.3": "Exact generated control and OpenGL PBO Java compiled using this client’s own pinned game and loader bus. The native render hook runs after game rendering and before blit in the verified bytecode; no live preview or client launch was verified.",
  "fabric/1.18.2": "Exact Java 17 control and OpenGL PBO preview compiled. Fully offline startup remains blocked by the stock synchronous privileges request and an unavailable declared Windows text-to-speech native library.",
  "quilt/1.18.2": "Exact Java 17 control and OpenGL PBO preview compiled. The stock client still does a synchronous privileges request; no verified no-network client launch.",
  "fabric/1.19.4": "Exact Java 17 control and OpenGL PBO preview compiled; driver performance and native frame capture not verified.",
  "quilt/1.19.4": "Exact Java 17 control and OpenGL PBO preview compiled; driver performance and native frame capture not verified.",
  "fabric/1.20.1": "Exact Java 17 control and OpenGL PBO preview compiled; driver performance and native frame capture not verified.",
  "quilt/1.20.1": "Exact Java 17 control and OpenGL PBO preview compiled; driver performance and native frame capture not verified.",
  "fabric/1.16.5": "Exact Java 8 control and opt-in pre-blit PBO compiled. This stock window requests OpenGL 2.0; real preview requires the exact private world marker and a runtime GL 3.2-capable context, otherwise it is unavailable.",
    "fabric/1.20.4": "Java 17: Exact control and bounded PBO frame source compiled against this target’s own loader/Minecraft classpath. Actual frame timing and in-game behavior are not verified; the official launch still has a separate profile lookup.",
    "quilt/1.20.4": "Java 17: Exact control and bounded PBO frame source compiled against this target’s own loader/Minecraft classpath. Actual frame timing and in-game behavior are not verified; the official launch still has a separate profile lookup.",
    "fabric/1.21.1": "Exact control and bounded PBO frame source compiled against this target’s own loader/Minecraft classpath. Actual frame timing and in-game behavior are not verified; the official launch still has a separate profile lookup.",
    "quilt/1.21.1": "Exact control and bounded PBO frame source compiled against this target’s own loader/Minecraft classpath. Actual frame timing and in-game behavior are not verified; the official launch still has a separate profile lookup.",
    "fabric/1.21.3": "Exact control and bounded PBO frame source compiled against this target’s own loader/Minecraft classpath. Actual frame timing and in-game behavior are not verified; the official launch still has a separate profile lookup.",
    "quilt/1.21.3": "Exact control and bounded PBO frame source compiled against this target’s own loader/Minecraft classpath. Actual frame timing and in-game behavior are not verified; the official launch still has a separate profile lookup.",
    "fabric/1.21.4": "Exact control and bounded PBO frame source compiled against this target’s own loader/Minecraft classpath. Actual frame timing and in-game behavior are not verified; the official launch still has a separate profile lookup.",
    "quilt/1.21.4": "Exact control and bounded PBO frame source compiled against this target’s own loader/Minecraft classpath. Actual frame timing and in-game behavior are not verified; the official launch still has a separate profile lookup.",
  "fabric/1.21.8": "Movement and frame source compiled; the cached 1.21.8 asset index did not match its paired metadata.",
  "fabric/1.21.10": "Exact source compiled. Local asset-index bytes do not match the official manifest; no client launched.",
  "quilt/1.21.10": "Exact source compiled. The common 1.21.10 local asset index is not matched to the official manifest.",
  "forge/1.13.2": "Exact Java 8 control and bounded GL32 preview compiled with Forge 25.0.223/EventBus 0.9.3. Native frame hook, generated owner and real CLI lease checked offline; no gameplay or native preview.",
  "forge/1.14.4": "Exact Java 8 control and bounded GLX preview compiled with Forge 28.2.26/EventBus 1.0.0. GL32 is probed; event order and owner/lease checked offline, never launched.",
  "forge/1.15.2": "Exact Java 8 control and early Blaze3D bounded preview compiled with Forge 31.2.50/EventBus 2.2.1. GL32 probe is mandatory on the stock GL2.0 request. No gameplay or native preview.",
  "forge/1.16.5": "Java 8 control and private PBO compiled against Forge 36.2.34 mapped 1.16.5, EventBus 4.0.0 and ForgeSPI 3.2.0 with the real save directory check. The native END render callback is before window blit. No real frame or runtime launch verified.",
  "forge/1.17.1": "Exact generated control and private PBO preview compiled against this version's mapped game and pinned Forge events on Windows. No game launch or real preview verified.",
  "forge/1.18.2": "Exact generated control and private PBO preview compiled against this version's mapped game and pinned Forge events on Windows. No game launch or real preview verified.",
  "forge/1.19.4": "Exact generated control and private PBO preview compiled against this version's mapped game and pinned Forge events on Windows. No game launch or real preview verified.",
  "forge/1.12.2": "Exact Java 8 control and bounded LWJGL2 PBO preview compiled. Render END, own-world authorization and CLI lease checked; unsupported contexts have no frame, and no game was launched.",
  "liteloader/1.12.2": "Exact LiteLoader API and stable39 mapped game compiled Java 8 control and gated pre-blit LWJGL2 PBO preview. No .litemod discovery, graphics driver or native preview verified.",
  "fabric/1.14.4": "Exact Java 8 control and private framebuffer source compiled with official Fabric Loader 0.10.5+build.213, exact Mixin and legacy API modules. The old scaffold Loader 0.3.7.111 will not install these required modules. Dedicated packaging and native preview are not verified.",
  "fabric/1.17.1": "Java 16 control, pre-blit Mixin and PBO compiled against official Fabric Loader 0.11.7, its exact Mixin and mapped game. No native launch or actual frames observed.",
  "neoforge/1.20.6": "Exact generated control and PBO preview compiled with NeoForge 20.6.139, EventBus 8.0.1 and FML 3.0.45; launch and real preview remain unverified.",
  "neoforge/1.21.11": "Preview prewarm passed all four measured frames in a dedicated client; held-action cancellation passed in a separate run. In the newer twelve-tick speed test the move completed before stop arrived, so the whole same-round pressure test remains unverified.",
  "neoforge/1.20.1": "Java 17 generated control and PBO compiled on NeoForged 47.1.106 patched from the exact 1.20.1 userdev artifact, with its own events and official mappings; no launch or frame verified.",
  "neoforge/26.1": "Exact Minecraft 26.1 and NeoForge 26.1.0.19-beta control plus preview generated and compiled on Java 25. The JDK 21 offline runtime guard does not cover Java 25, so no client launch or frame verified.",
  "rift/1.13": "Exact Rift 1.0.4-106/MCP snapshot Java 8 control and post-HUD GL32 preview compiled. Generated world marker and actual CLI lease verified offline, not re-obfuscated packaging, gameplay or native preview.",
  "rift/1.13.2": "Rift 1.0.4-106 and exact Minecraft 1.13.2 mapped/vanilla jars verified Java 8 generation and native key-field ABI. Rift listener discovery, re-obfuscation and any native input or frame are not verified.",
  "modloader/1.2.5": "Native isolated client verified both movement directions, MCP reconnect without replay, and held-key cancellation with independent key release. Its optional LWJGL2 preview compiled against the exact ModLoader and post-render callback, but no native preview has been observed.",
  "modloader/1.5.2": "Native isolated client verified both movement directions, MCP reconnect without replay, and held-key cancellation with independent key release. Its optional LWJGL2 preview compiled against the exact ModLoader and post-render callback, but no native preview has been observed.",
  "modloader/1.6.2": "Native isolated client verified both movement directions, MCP reconnect without replay, and held-key cancellation with independent key release. Its optional LWJGL2 preview compiled against the exact ModLoader and post-render callback, but no native preview has been observed.",
};
function pendingFamily(platform: string, version: string): string {
  if (platform === "fabric" || platform === "quilt") return version.startsWith("26.") ? "mojmap-modern" : "yarn-older";
  if (platform === "neoforge") return "mojmap-neoforge";
  if (platform === "forge") return version==="1.12.2" ? "mcp-lwjgl2" : "forge-mapped-client";
  if (platform === "liteloader") return "mcp-lwjgl2-hybrid";
  if (platform === "rift") return "rift-obfuscated-or-legacy-named";
  return "modloader-obfuscated";
}
/** Historical, exact-target evidence. No compiler or game is launched by this inventory. */
export function getLiveCoverage() {
  return getGuiCoverage().map(({platform, version, clientRoute: guiClientRoute}) => {
    const id=platform+"/"+version;
    // The exact platform/version list stays shared; GUI transfer routing does not gate near-live support.
    const adapter = getLiveClientProfile(platform,version,"temporary_client_tick_driver");
    const clientRoute=adapter ? "temporary_client_tick_driver" : guiClientRoute;
    const native = NATIVE_REPORTS[id];
    const unverifiedJdk25 = version.startsWith("26.") && !!adapter;
    return {
      platform, version, clientRoute, guiClientRoute,
      adapterFamily: adapter?.adapterFamily ?? pendingFamily(platform,version),
      movement: adapter ? "source_available" : "adapter_required",
      localFrame: adapter && adapter.framebuffer!=="none" ? "source_available" : "adapter_required",
      recordedOfflineEvidence: native || EXACT_GENERATED_COMPILE.has(id) ? "exact_generated_compile" :
        HISTORICAL_LOADER_COMPILE.has(id) ? "generated_compile_historical_loader" :
        ISOLATED_ADAPTER_ABI.has(id) ? "isolated_adapter_abi_only" : "none",
      movementEvidence: native?.movement ? "dedicated_client_observed" : "not_run",
      frameEvidence: native?.frame ? "dedicated_client_observed" : "not_run",
      heldStopEvidence: native?.heldStop ? "dedicated_client_observed" : "not_verified",
      nativeRoundVerified: native?.complete===true,
      recordedBaseline: native?.baseline ?? null,
      recordedNativeSummarySha256: native?.summarySha256 ?? null,
      recordedNativeStopSummarySha256: native?.stopSummarySha256 ?? null,
      reason: BLOCKERS[id] ?? (unverifiedJdk25 ? "Exact source compiled for the required JDK25; the earlier JVM offline guard is not supported by that JDK. No dedicated client was launched." : !adapter ? "No exact near-live adapter is enabled for this client route." :
        adapter.framebuffer==="none" ? "Only an exact movement adapter is emitted; no native preview bridge for this renderer." :
        "An exact source adapter is emitted. This query does not compile, launch or exercise the client."),
    };
  });
}
