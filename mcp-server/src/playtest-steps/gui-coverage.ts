import { PLAYTEST_VERIFIED_TIER, PLAYTEST_MOD_GENERATOR_READY } from "../generators/playtest-driver.js";
import { isGuiTransferSupported } from "../generators/playtest-gui-transfer.js";

const TEMP = "temporary_client_tick_driver" as const;
const TARGET_GAPS: Readonly<Record<string, string>> = {
  "rift/1.13.2": "The checked-in Rift client adapter can observe readiness, but does not supply the current container contents, player inventory deltas or native slot transfer. Its risky client GUI hook is not inferred from Rift 1.13.",
  "modloader/1.2.5": "The obfuscated client adapter exposes the screen type but does not implement container-slot snapshots, player inventory observation or a native shift transfer.",
  "modloader/1.5.2": "The obfuscated client adapter exposes the screen type but does not implement container-slot snapshots, player inventory observation or a native shift transfer.",
  "modloader/1.6.2": "The obfuscated client adapter exposes the screen type but does not implement container-slot snapshots, player inventory observation or a native shift transfer.",
  "neoforge/1.20.1": "The exact NeoForge loader-side named artifact is not locally verified. This is missing evidence, not a demonstrated GUI API incompatibility.",
  "neoforge/1.20.6": "No verified exact NeoForge named artifact is currently available; an obfuscated client and mappings by themselves do not validate the emitted slot adapter.",
};

const FULL_DRIVER_CHECKED = new Set([
  ...["1.14.4","1.16.5","1.17.1","1.18.2","1.19.4","1.20.1","1.20.4","1.21.1","1.21.3","1.21.4","1.21.8","1.21.10","1.21.11"].map(v=>"fabric/"+v),
  ...["1.18.2","1.19.4","1.20.1","1.20.4","1.21.1","1.21.3","1.21.4","1.21.8","1.21.10","1.21.11"].map(v=>"quilt/"+v),
]);
const HELPER_CHECKED = new Set([
  ...["26.1","26.1.1","26.1.2","26.2","26.3"].map(v=>"fabric/"+v),
  ...["1.12.2","1.13.2","1.14.4","1.15.2","1.16.5","1.17.1","1.18.2","1.19.4","1.20.1","1.20.4"].map(v=>"forge/"+v),
  ...["1.20.4","1.21.1","1.21.3","1.21.5","1.21.8","1.21.10","1.21.11","26.1","26.1.1","26.1.2","26.2","26.3"].map(v=>"neoforge/"+v),
  "liteloader/1.12.2","rift/1.13",
]);
const NEO_VANILLA_VALIDATION: Readonly<Record<string, string>> = {
  "neoforge/1.20.1": "The generated helper compiled against the exact 1.20.1 mapped vanilla API from the local Forge artifact, not a complete NeoForge build.",
  "neoforge/1.20.6": "The generated helper compiled against the exact 1.20.6 official client and mapping cache renamed offline; no NeoForge loader integration was validated.",
};

export type GuiCoverageRecord = {
  platform: string;
  version: string;
  clientRoute: typeof TEMP | "two_in_one_mod";
  temporaryDriverTier: boolean;
  twoInOneGeneratorReady: boolean;
  guiTransfer: "implemented" | "adapter_required" | "different_client_route";
  reason: string;
  recordedOfflineEvidence: "full_generated_driver_compile" | "generated_helper_native_abi_compile" | "generated_helper_vanilla_abi_only" | "none";
  compileVerification: "not_run";
  runtimeVerification: "not_run";
};

/** Exact client-source targets only. Generating this matrix does not compile or run them. */
export function getGuiCoverage(): GuiCoverageRecord[] {
  const key = ({ platform, version }: { platform: string; version: string }) => platform + "/" + version;
  const temporary = new Set(PLAYTEST_VERIFIED_TIER.map(key));
  const twoInOne = new Set(PLAYTEST_MOD_GENERATOR_READY.map(key));
  return [...new Set([...temporary, ...twoInOne])].sort().map(id => {
    const [platform, version] = id.split("/") as [string, string];
    const temporaryDriverTier = temporary.has(id);
    const guiTransfer = !temporaryDriverTier ? "different_client_route"
      : isGuiTransferSupported(platform, version, TEMP) ? "implemented" : "adapter_required";
    return {
      platform, version, clientRoute: temporaryDriverTier ? TEMP : "two_in_one_mod",
      temporaryDriverTier, twoInOneGeneratorReady: twoInOne.has(id),
      guiTransfer,
      reason: guiTransfer === "implemented" ? (NEO_VANILLA_VALIDATION[id] ?? "An exact temporary client driver adapter is implemented; this report did not compile or run it.")
        : TARGET_GAPS[id] ?? (guiTransfer === "adapter_required" ? "The temporary client driver has no GUI transfer adapter at this exact target."
        : "Only the two-in-one client generator is in scope for this target; its route is not the temporary driver's GUI transfer backend."),
      recordedOfflineEvidence: guiTransfer !== "implemented" ? "none"
        : FULL_DRIVER_CHECKED.has(id) ? "full_generated_driver_compile"
        : HELPER_CHECKED.has(id) ? "generated_helper_native_abi_compile"
        : NEO_VANILLA_VALIDATION[id] ? "generated_helper_vanilla_abi_only" : "none",
      compileVerification: "not_run", runtimeVerification: "not_run",
    };
  });
}
