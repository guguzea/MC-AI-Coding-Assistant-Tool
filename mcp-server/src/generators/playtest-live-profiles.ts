import type { ForgeEarlyTarget } from "./playtest-live-forge-early.js";

/** Exact, opt-in near-live source adapters. A row here does not by itself prove compile or gameplay. */
export type LiveNativeProfile = {
  readonly gameApi: "yarn" | "mojmap-neo12111" | "mojmap-forge1201" | "mojmap-fabric26" | "mcp-legacy1122" | "yarn-legacy1165" | "yarn-legacy1144" | "mcp-rift113" | "mcp-forge-early";
  readonly glfw: "window" | "handle";
  readonly framebuffer: "yarn-gpu" | "yarn-gl-pbo" | "mojmap-gpu" | "none";
  readonly adapterFamily: string;
  readonly legacyGson?: true;
  readonly mojmapRevision?: "26.2" | "26.3";
  readonly neoEndPhase?: true;
  readonly neoTextureReadback?: true;
  readonly forgePost?: true;
  readonly yarnLegacyKeys?: true;
  readonly earlyForge?: ForgeEarlyTarget;
  readonly pboJava?: 17;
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
const legacy1122: LiveNativeProfile = {gameApi:"mcp-legacy1122",glfw:"handle",framebuffer:"none",adapterFamily:"mcp-1.12.2-java8-control",legacyGson:true};
const forgeMojmapControl: LiveNativeProfile = {
  gameApi:"mojmap-forge1201",glfw:"handle",framebuffer:"none",adapterFamily:"forge-mojmap-control",legacyGson:true,
};
const PROFILES: Readonly<Record<string,LiveNativeProfile>> = {
  "rift/1.13": {gameApi:"mcp-rift113",glfw:"handle",framebuffer:"none",adapterFamily:"mcp-rift113-native-tick",legacyGson:true},
  "fabric/1.14.4": {gameApi:"yarn-legacy1144",glfw:"handle",framebuffer:"none",adapterFamily:"yarn-1.14.4-java8-control",legacyGson:true},
  "fabric/1.16.5": {gameApi:"yarn-legacy1165",glfw:"handle",framebuffer:"none",adapterFamily:"yarn-1.16.5-java8-control",legacyGson:true},
  "fabric/1.17.1": {...yarnLegacyGsonControl,yarnLegacyKeys:true},
  "fabric/1.18.2": yarnLegacyGsonControl, "fabric/1.19.4": yarnLegacyGsonControl,
  "fabric/1.20.1": yarnLegacyGsonControl, "fabric/1.20.4": {...yarnLegacyGsonControl,framebuffer:"yarn-gl-pbo",adapterFamily:"fabric-yarn1204-gl-pbo",pboJava:17},
  "quilt/1.18.2": yarnLegacyGsonControl, "quilt/1.19.4": yarnLegacyGsonControl,
  "quilt/1.20.1": yarnLegacyGsonControl, "quilt/1.20.4": {...yarnLegacyGsonControl,framebuffer:"yarn-gl-pbo",adapterFamily:"quilt-yarn1204-gl-pbo",pboJava:17},
  "fabric/26.1": fabric26MojmapGpu, "fabric/26.1.1": fabric26MojmapGpu, "fabric/26.1.2": fabric26MojmapGpu,
  "fabric/26.2": {...fabric26MojmapGpu,mojmapRevision:"26.2",adapterFamily:"mojmap-26.2-gpu-mixin"},
  "fabric/26.3": {...fabric26MojmapGpu,mojmapRevision:"26.3",adapterFamily:"mojmap-26.3-renderpearl-mixin"},
  "fabric/1.21.11": yarnWindowGpu, "fabric/1.21.10": yarnWindowGpu, "fabric/1.21.8": yarnHandleGpu,
  "fabric/1.21.4": {...yarnHandleControl,framebuffer:"yarn-gl-pbo",adapterFamily:"fabric-yarn1214-gl-pbo"}, "fabric/1.21.3": {...yarnLegacyGsonControl,framebuffer:"yarn-gl-pbo",adapterFamily:"fabric-yarn1213-gl-pbo"}, "fabric/1.21.1": {...yarnLegacyGsonControl,framebuffer:"yarn-gl-pbo",adapterFamily:"fabric-yarn1211-gl-pbo"},
  "quilt/1.21.11": yarnWindowGpu, "quilt/1.21.10": yarnWindowGpu, "quilt/1.21.8": yarnHandleGpu,
  "quilt/1.21.4": {...yarnHandleControl,framebuffer:"yarn-gl-pbo",adapterFamily:"quilt-yarn1214-gl-pbo"}, "quilt/1.21.3": {...yarnLegacyGsonControl,framebuffer:"yarn-gl-pbo",adapterFamily:"quilt-yarn1213-gl-pbo"}, "quilt/1.21.1": {...yarnLegacyGsonControl,framebuffer:"yarn-gl-pbo",adapterFamily:"quilt-yarn1211-gl-pbo"},
  "forge/1.13.2": {gameApi:"mcp-forge-early",glfw:"handle",framebuffer:"none",adapterFamily:"forge-1132-java8-control",legacyGson:true,earlyForge:"1.13.2"},
  "forge/1.14.4": {gameApi:"mcp-forge-early",glfw:"handle",framebuffer:"none",adapterFamily:"forge-1144-java8-control",legacyGson:true,earlyForge:"1.14.4"},
  "forge/1.15.2": {gameApi:"mcp-forge-early",glfw:"handle",framebuffer:"none",adapterFamily:"forge-1152-java8-instance-control",legacyGson:true,earlyForge:"1.15.2"},
  "forge/1.12.2": legacy1122, "liteloader/1.12.2": legacy1122,
  "forge/1.17.1": forgeMojmapControl, "forge/1.18.2": forgeMojmapControl, "forge/1.19.4": forgeMojmapControl,
  "forge/1.20.1": forgeMojmapControl, "forge/1.20.4": {...forgeMojmapControl,forgePost:true,adapterFamily:"forge-client-post-mojmap-control"},
  "neoforge/1.20.4": {...neoMojmapGpu,glfw:"handle",framebuffer:"none",legacyGson:true,neoEndPhase:true,adapterFamily:"neo-client-end-mojmap-control"},
  "neoforge/1.20.6": {...neoMojmapGpu,glfw:"handle",framebuffer:"none",legacyGson:true,adapterFamily:"neo-client-post-mojmap-control"},
  "neoforge/1.21.1": {...neoMojmapGpu,glfw:"handle",framebuffer:"none",legacyGson:true,adapterFamily:"neo-client-post-mojmap-control"},
  "neoforge/1.21.3": {...neoMojmapGpu,glfw:"handle",framebuffer:"none",legacyGson:true,adapterFamily:"neo-client-post-mojmap-control"},
  "neoforge/1.21.5": {...neoMojmapGpu,glfw:"handle",neoTextureReadback:true,adapterFamily:"neo-mojmap-1.21.5-gpu-texture-event"},
  "neoforge/1.21.8": {...neoMojmapGpu,glfw:"handle",adapterFamily:"neo-mojmap-gpu-window-handle-event"},
  "neoforge/26.1.1": neoMojmapGpu, "neoforge/26.1.2": neoMojmapGpu,
  "neoforge/26.2": {...neoMojmapGpu,mojmapRevision:"26.2",adapterFamily:"neo-mojmap-26.2-gpu-event"},
  "neoforge/26.3": {...neoMojmapGpu,mojmapRevision:"26.3",adapterFamily:"neo-mojmap-26.3-renderpearl-event"},
  "neoforge/1.21.11": neoMojmapGpu, "neoforge/1.21.10": neoMojmapGpu,
};
export function getLiveClientProfile(platform: string, version: string, mode: string): LiveNativeProfile | undefined {
  if (mode !== "temporary_client_tick_driver") return;
  return PROFILES[platform+"/"+version];
}
export function listLiveSourceTargets(): string[] { return Object.keys(PROFILES).sort(); }
