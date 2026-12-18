import type { ForgeEarlyTarget } from "./playtest-live-forge-early.js";
import type { RiftLiveTarget } from "./playtest-live-rift113.js";

/** Exact, opt-in near-live source adapters. A row here does not by itself prove compile or gameplay. */
export type LiveNativeProfile = {
  readonly gameApi: "yarn" | "mojmap-neo12111" | "mojmap-forge1201" | "mojmap-fabric26" | "mcp-legacy1122" | "yarn-legacy1165" | "yarn-legacy1144" | "mcp-rift113" | "mcp-forge-early" | "modloader-obf";
  readonly glfw: "window" | "handle";
  readonly framebuffer: "yarn-gpu" | "yarn-gl-pbo" | "mojmap-gl-pbo" | "mojmap-gpu" | "legacy-gl-pbo" | "none";
  readonly adapterFamily: string;
  readonly legacyGson?: true;
  readonly mojmapRevision?: "26.2" | "26.3";
  readonly neoEndPhase?: true;
  readonly neoTextureReadback?: true;

  readonly forgePost?: true;
  readonly riftTarget?: RiftLiveTarget;
  readonly modloaderTarget?: "1.2.5" | "1.5.2" | "1.6.2";
  readonly yarnLegacyKeys?: true;
  readonly earlyForge?: ForgeEarlyTarget;
  readonly pboJava?: 8 | 16 | 17;
};
const yarnWindowGpu: LiveNativeProfile = {
  gameApi: "yarn", glfw: "window", framebuffer: "yarn-gpu", adapterFamily: "yarn-gpu-window",
};
const yarnHandleGpu: LiveNativeProfile = {
  gameApi: "yarn", glfw: "handle", framebuffer: "yarn-gpu", adapterFamily: "yarn-gpu-handle",
};
const yarnHandleControl: LiveNativeProfile = {
  gameApi: "yarn", glfw: "handle", framebuffer: "none", adapterFamily: "yarn-gl-control",
};
const yarnLegacyGsonControl: LiveNativeProfile = { ...yarnHandleControl, legacyGson: true };
export const DEFAULT_LIVE_PROFILE = yarnWindowGpu;
const neoMojmapGpu: LiveNativeProfile = {
  gameApi: "mojmap-neo12111", glfw: "window", framebuffer: "mojmap-gpu", adapterFamily: "neo-mojmap-gpu-event",
};
const fabric26MojmapGpu: LiveNativeProfile = {
  gameApi:"mojmap-fabric26",glfw:"window",framebuffer:"mojmap-gpu",adapterFamily:"mojmap-26.1-gpu-mixin",
};
const legacy1122: LiveNativeProfile = {gameApi:"mcp-legacy1122",glfw:"handle",framebuffer:"legacy-gl-pbo",adapterFamily:"mcp-1.12.2-java8-gl-pbo",legacyGson:true};
const forgeMojmapControl: LiveNativeProfile = {
  gameApi:"mojmap-forge1201",glfw:"handle",framebuffer:"none",adapterFamily:"forge-mojmap-control",legacyGson:true,
};
const PROFILES: Readonly<Record<string,LiveNativeProfile>> = {
  "modloader/1.2.5": {gameApi:"modloader-obf",glfw:"handle",framebuffer:"legacy-gl-pbo",adapterFamily:"modloader125-java8-private-lwjgl2",legacyGson:true,modloaderTarget:"1.2.5"},
  "modloader/1.5.2": {gameApi:"modloader-obf",glfw:"handle",framebuffer:"legacy-gl-pbo",adapterFamily:"modloader152-java8-private-lwjgl2",legacyGson:true,modloaderTarget:"1.5.2"},
  "modloader/1.6.2": {gameApi:"modloader-obf",glfw:"handle",framebuffer:"legacy-gl-pbo",adapterFamily:"modloader162-java8-private-lwjgl2",legacyGson:true,modloaderTarget:"1.6.2"},
  "rift/1.13": {gameApi:"mcp-rift113",glfw:"handle",framebuffer:"legacy-gl-pbo",adapterFamily:"mcp-rift113-native-overlay-gl-pbo",legacyGson:true},
  "rift/1.13.2": {gameApi:"mcp-rift113",glfw:"handle",framebuffer:"legacy-gl-pbo",adapterFamily:"mcp-rift1132-native-overlay-gl-pbo",legacyGson:true,riftTarget:"1.13.2"},
  "fabric/1.14.4": {gameApi:"yarn-legacy1144",glfw:"handle",framebuffer:"legacy-gl-pbo",adapterFamily:"yarn-1.14.4-java8-private-gl-pbo",legacyGson:true,pboJava:8},
  "fabric/1.16.5": {gameApi:"yarn-legacy1165",glfw:"handle",framebuffer:"legacy-gl-pbo",adapterFamily:"yarn-1.16.5-java8-private-gl-pbo",legacyGson:true,pboJava:8},
  "fabric/1.17.1": {...yarnLegacyGsonControl,yarnLegacyKeys:true,framebuffer:"yarn-gl-pbo",adapterFamily:"fabric-yarn1171-java16-gl-pbo",pboJava:16},
  "fabric/1.18.2": {...yarnLegacyGsonControl,framebuffer:"yarn-gl-pbo",adapterFamily:"fabric-yarn1182-gl-pbo",pboJava:17}, "fabric/1.19.4": {...yarnLegacyGsonControl,framebuffer:"yarn-gl-pbo",adapterFamily:"fabric-yarn1194-gl-pbo",pboJava:17},
  "fabric/1.20.1": {...yarnLegacyGsonControl,framebuffer:"yarn-gl-pbo",adapterFamily:"fabric-yarn1201-gl-pbo",pboJava:17}, "fabric/1.20.4": {...yarnLegacyGsonControl,framebuffer:"yarn-gl-pbo",adapterFamily:"fabric-yarn1204-gl-pbo",pboJava:17},
  "quilt/1.18.2": {...yarnLegacyGsonControl,framebuffer:"yarn-gl-pbo",adapterFamily:"quilt-yarn1182-gl-pbo",pboJava:17}, "quilt/1.19.4": {...yarnLegacyGsonControl,framebuffer:"yarn-gl-pbo",adapterFamily:"quilt-yarn1194-gl-pbo",pboJava:17},
  "quilt/1.20.1": {...yarnLegacyGsonControl,framebuffer:"yarn-gl-pbo",adapterFamily:"quilt-yarn1201-gl-pbo",pboJava:17}, "quilt/1.20.4": {...yarnLegacyGsonControl,framebuffer:"yarn-gl-pbo",adapterFamily:"quilt-yarn1204-gl-pbo",pboJava:17},
  "fabric/26.1": fabric26MojmapGpu, "fabric/26.1.1": fabric26MojmapGpu, "fabric/26.1.2": fabric26MojmapGpu,
  "fabric/26.2": {...fabric26MojmapGpu,mojmapRevision:"26.2",adapterFamily:"mojmap-26.2-gpu-mixin"},
  "fabric/26.3": {...fabric26MojmapGpu,mojmapRevision:"26.3",adapterFamily:"mojmap-26.3-renderpearl-mixin"},
  "fabric/1.21.11": yarnWindowGpu, "fabric/1.21.10": yarnWindowGpu, "fabric/1.21.8": yarnHandleGpu,
  "fabric/1.21.4": {...yarnHandleControl,framebuffer:"yarn-gl-pbo",adapterFamily:"fabric-yarn1214-gl-pbo"}, "fabric/1.21.3": {...yarnLegacyGsonControl,framebuffer:"yarn-gl-pbo",adapterFamily:"fabric-yarn1213-gl-pbo"}, "fabric/1.21.1": {...yarnLegacyGsonControl,framebuffer:"yarn-gl-pbo",adapterFamily:"fabric-yarn1211-gl-pbo"},
  "quilt/1.21.11": yarnWindowGpu, "quilt/1.21.10": yarnWindowGpu, "quilt/1.21.8": yarnHandleGpu,
  "quilt/1.21.4": {...yarnHandleControl,framebuffer:"yarn-gl-pbo",adapterFamily:"quilt-yarn1214-gl-pbo"}, "quilt/1.21.3": {...yarnLegacyGsonControl,framebuffer:"yarn-gl-pbo",adapterFamily:"quilt-yarn1213-gl-pbo"}, "quilt/1.21.1": {...yarnLegacyGsonControl,framebuffer:"yarn-gl-pbo",adapterFamily:"quilt-yarn1211-gl-pbo"},
  "forge/1.13.2": {gameApi:"mcp-forge-early",glfw:"handle",framebuffer:"legacy-gl-pbo",adapterFamily:"forge-1132-java8-gl-pbo-end",legacyGson:true,earlyForge:"1.13.2"},
  "forge/1.14.4": {gameApi:"mcp-forge-early",glfw:"handle",framebuffer:"legacy-gl-pbo",adapterFamily:"forge-1144-java8-glx-pbo-end",legacyGson:true,earlyForge:"1.14.4"},
  "forge/1.15.2": {gameApi:"mcp-forge-early",glfw:"handle",framebuffer:"legacy-gl-pbo",adapterFamily:"forge-1152-java8-gl-pbo-end",legacyGson:true,earlyForge:"1.15.2"},
  "forge/1.16.5": {gameApi:"mcp-forge-early",glfw:"handle",framebuffer:"legacy-gl-pbo",adapterFamily:"forge1165-java8-exact-gl-pbo-end",legacyGson:true,earlyForge:"1.16.5"},
  "forge/1.12.2": legacy1122, "liteloader/1.12.2": legacy1122,
  "forge/1.17.1": {...forgeMojmapControl,framebuffer:"mojmap-gl-pbo",adapterFamily:"forge1711-exact-gl-pbo"},
  "forge/1.18.2": {...forgeMojmapControl,framebuffer:"mojmap-gl-pbo",adapterFamily:"forge1182-exact-gl-pbo"},
  "forge/1.19.4": {...forgeMojmapControl,framebuffer:"mojmap-gl-pbo",adapterFamily:"forge1194-exact-gl-pbo"},
  "forge/1.20.1": {...forgeMojmapControl,framebuffer:"mojmap-gl-pbo",pboJava:17,adapterFamily:"forge-mojmap1201-gl-pbo"}, "forge/1.20.4": {...forgeMojmapControl,framebuffer:"mojmap-gl-pbo",pboJava:17,forgePost:true,adapterFamily:"forge-mojmap1204-gl-pbo-post"},
  "neoforge/1.20.1": {...forgeMojmapControl,framebuffer:"mojmap-gl-pbo",pboJava:17,adapterFamily:"neo1201-exact-forge-namespace-gl-pbo"},
  "neoforge/1.20.4": {...neoMojmapGpu,glfw:"handle",framebuffer:"mojmap-gl-pbo",pboJava:17,legacyGson:true,neoEndPhase:true,adapterFamily:"neo-mojmap1204-gl-pbo-end"},
  "neoforge/1.20.6": {...neoMojmapGpu,glfw:"handle",framebuffer:"mojmap-gl-pbo",legacyGson:true,adapterFamily:"neo1206-exact-mojmap-gl-pbo-post"},
  "neoforge/1.21.1": {...neoMojmapGpu,glfw:"handle",framebuffer:"mojmap-gl-pbo",legacyGson:true,adapterFamily:"neo-mojmap1211-gl-pbo-post"},
  "neoforge/1.21.3": {...neoMojmapGpu,glfw:"handle",framebuffer:"mojmap-gl-pbo",legacyGson:true,adapterFamily:"neo-mojmap1213-gl-pbo-post"},
  "neoforge/1.21.5": {...neoMojmapGpu,glfw:"handle",neoTextureReadback:true,adapterFamily:"neo-mojmap-1.21.5-gpu-texture-event"},
  "neoforge/1.21.8": {...neoMojmapGpu,glfw:"handle",adapterFamily:"neo-mojmap-gpu-window-handle-event"},
  "neoforge/26.1": {...neoMojmapGpu,adapterFamily:"neo-mojmap26.1-gpu-event"}, "neoforge/26.1.1": neoMojmapGpu, "neoforge/26.1.2": neoMojmapGpu,
  "neoforge/26.2": {...neoMojmapGpu,mojmapRevision:"26.2",adapterFamily:"neo-mojmap-26.2-gpu-event"},
  "neoforge/26.3": {...neoMojmapGpu,mojmapRevision:"26.3",adapterFamily:"neo-mojmap-26.3-renderpearl-event"},
  "neoforge/1.21.11": neoMojmapGpu, "neoforge/1.21.10": neoMojmapGpu,
};
export function getLiveClientProfile(platform: string, version: string, mode: string): LiveNativeProfile | undefined {
  if (mode !== "temporary_client_tick_driver") return;
  return PROFILES[platform+"/"+version];
}
export function listLiveSourceTargets(): string[] { return Object.keys(PROFILES).sort(); }
