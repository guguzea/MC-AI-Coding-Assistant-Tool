import { getGuiCoverage } from "../playtest-steps/gui-coverage.js";
import { getLiveClientProfile } from "../generators/playtest-live-profiles.js";

const BASELINE = "c9f113023d880041b5c0e2f8c0c502b330754da7";
const NATIVE_REPORTS: Readonly<Record<string,{movement:boolean, frame:boolean, heldStop:boolean, complete:boolean, baseline:string|null, summarySha256:string|null, stopSummarySha256?:string}>> = {
  "fabric/1.21.11": {movement:true,frame:true,heldStop:true,complete:true,baseline:BASELINE,summarySha256:null},
  "neoforge/1.21.11": {movement:true,frame:true,heldStop:true,complete:false,baseline:null,summarySha256:"416c3631654f83233ed3fc96fd29ff7aa14417a3796ce631754f5d9d4e649fec",stopSummarySha256:"473288fb5ed837084c083bc5a1b503e89114d43f6119d26355939a59c2579ec6"},
  "quilt/1.21.11": {movement:true,frame:true,heldStop:true,complete:true,baseline:null,summarySha256:"3039ed3e6c4dc58ef2b76c23932bb932ba8a33381ff9a0eca03a31c27c9ec113"},
};
const EXACT_GENERATED_COMPILE = new Set([
  "rift/1.13",
  "fabric/1.21.1", "fabric/1.21.3", "fabric/1.21.4", "fabric/1.21.8", "fabric/1.21.10",
  "forge/1.12.2", "forge/1.13.2", "forge/1.14.4", "forge/1.15.2", "liteloader/1.12.2", "forge/1.20.1", "forge/1.20.4",
  "neoforge/1.20.4", "neoforge/1.21.1", "neoforge/1.21.3", "neoforge/1.21.5", "neoforge/1.21.8", "neoforge/1.21.10", "neoforge/1.21.11",
  "fabric/1.16.5", "fabric/1.18.2", "fabric/1.19.4", "fabric/1.20.1", "fabric/1.20.4",
  "quilt/1.18.2", "quilt/1.19.4", "quilt/1.20.1", "quilt/1.20.4",
  "fabric/26.1", "fabric/26.1.1", "fabric/26.1.2", "fabric/26.2", "fabric/26.3",
  "neoforge/26.1.1", "neoforge/26.1.2", "neoforge/26.2", "neoforge/26.3",
  "quilt/1.21.1", "quilt/1.21.3", "quilt/1.21.4", "quilt/1.21.8", "quilt/1.21.10", "quilt/1.21.11",
]);
const HISTORICAL_LOADER_COMPILE = new Set(["fabric/1.14.4","fabric/1.17.1"]);
const ISOLATED_ADAPTER_ABI = new Set(["forge/1.16.5","forge/1.17.1","forge/1.18.2","forge/1.19.4","neoforge/1.20.6"]);
const BLOCKERS: Readonly<Record<string,string>> = {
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
  "forge/1.13.2": "Generated Java 8 control compiled against Forge 25.0.223/EventBus 0.9.3; owned-world and real CLI lease checked offline, not launched.",
  "forge/1.14.4": "Generated Java 8 control compiled against Forge 28.2.26/EventBus 1.0.0; owned-world and real CLI lease checked offline, not launched.",
  "forge/1.15.2": "Generated Java 8 control with exact instance key setter compiled against Forge 31.2.50/EventBus 2.2.1; owned-world and real CLI lease checked offline, not launched.",
  "forge/1.16.5": "Exact official-named 36.2.34 input, local integrated world and END callback inspected. Pinned EventBus 4.0.0 was not found locally; no generated adapter is enabled.",
  "forge/1.17.1": "Exact neutral Java 16 client ABI and END callback inspected. The pinned EventBus compile dependency was not available in this offline cache.",
  "forge/1.18.2": "Exact Java 17 client ABI and END callback inspected. The pinned EventBus compile dependency was not available in this offline cache.",
  "forge/1.19.4": "Exact Java 17 client ABI and END callback inspected. The pinned EventBus compile dependency was not available in this offline cache.",
  "forge/1.12.2": "The generated Java 8 driver compiled and validated key isolation and the real CLI lease, but the game was not launched.",
  "liteloader/1.12.2": "The generated Java 8 driver compiled and validated key isolation and the real CLI lease; actual .litemod discovery was not tested.",
  "fabric/1.14.4": "Exact CLI output compiled and replayed with Java 8 and historically resolved Loader 0.10.5+build.213; declared Loader 0.3.7.111 was not available for verification. No native run.",
  "fabric/1.17.1": "Exact CLI output compiled and replayed on Java 16 with historically resolved Loader 0.12.12; declared Loader 0.11.7 was not available for verification. No native run.",
  "neoforge/1.20.6": "Exact 20.6.139 game API inspected; pinned EventBus 8.0.1 and FML 3.0.45 were missing from the audited local dependency paths.",
  "neoforge/1.21.11": "Preview prewarm passed all four measured frames in a dedicated client; held-action cancellation passed in a separate run. In the newer twelve-tick speed test the move completed before stop arrived, so the whole same-round pressure test remains unverified.",
  "neoforge/1.20.1": "The candidate named local binaries actually identify as Forge 47.4.10; they are not evidence for this NeoForge target.",
  "neoforge/26.1": "The candidate local game artifacts identify as 26.1.2, not base 26.1. No mismatched binary was used.",
  "rift/1.13": "Exact generated Java 8 control source compiled against Rift 1.0.4-106/MCP snapshot 20180921. The actual CLI lease and generated world owner marker passed offline; no re-obfuscated mod discovery, gameplay or frames.",
  "rift/1.13.2": "The cached Rift library tick mixin targets the obfuscated class for a different 1.13.2 client role, not Minecraft. The current two-in-one route does not provide a verified native dispatcher.",
  "modloader/1.2.5": "Official client input and container symbols were inspected, but no verified ModLoader in-game dispatcher and explicit pre-integrated world/input scope were available.",
  "modloader/1.5.2": "The separate legacy client route has no end-to-end verified scoped input and observation adapter.",
  "modloader/1.6.2": "The separate legacy client route has no end-to-end verified scoped input and observation adapter.",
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
  return getGuiCoverage().map(({platform, version, clientRoute}) => {
    const id=platform+"/"+version;
    const adapter = getLiveClientProfile(platform,version,clientRoute);
    const native = NATIVE_REPORTS[id];
    const unverifiedJdk25 = version.startsWith("26.") && !!adapter;
    return {
      platform, version, clientRoute,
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
