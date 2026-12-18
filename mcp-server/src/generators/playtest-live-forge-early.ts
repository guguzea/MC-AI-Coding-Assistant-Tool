import { renderRiftLive113 } from "./playtest-live-rift113.js";

export type ForgeEarlyTarget = "1.13.2" | "1.14.4" | "1.15.2" | "1.16.5";
export const EARLY_FORGE_SOURCE: Readonly<Record<ForgeEarlyTarget,{mod:string; loader:number; tickEvent:string}>> = {
  "1.13.2": {mod:"25.0.223",loader:25,tickEvent:"net.minecraftforge.fml.common.gameevent.TickEvent"},
  "1.14.4": {mod:"28.2.26",loader:28,tickEvent:"net.minecraftforge.event.TickEvent"},
  "1.15.2": {mod:"31.2.50",loader:31,tickEvent:"net.minecraftforge.event.TickEvent"},
  "1.16.5": {mod:"36.2.34",loader:36,tickEvent:"net.minecraftforge.event.TickEvent"},
};
export function forgeEarlyLiveWorld(sessionId: string) {
  return {schema:"mc-skill/forge-java8-private-world@1",sessionId,world:"mc-skill-live-"+sessionId};
}

/** Java 8; exact Forge early MCP game ABI. Shared Engine and single-instance pressed binding; no global key table writes. */
export function renderEarlyForgeLive(shared: string,target: ForgeEarlyTarget): string {
  let java=renderRiftLive113(shared);
  function replace(needle:string, exact:string) {
    const index=java.indexOf(needle);
    if(index<0 || java.indexOf(needle,index+needle.length)>=0) throw new Error("Forge "+target+" live adapter anchor: "+needle);
    java=java.slice(0,index)+exact+java.slice(index+needle.length);
  }
  replace("import net.minecraft.client.util.InputMappings;",
    "import net.minecraft.client.util.InputMappings;\nimport net.minecraftforge.client.settings.KeyModifier;");
  replace('"mc-skill/rift113-private-world@1"', '"mc-skill/forge-java8-private-world@1"');
  replace('!"1.13".equals(server.getMinecraftVersion())', '!'+JSON.stringify(target)+'.equals(server.getMinecraftVersion())');
  if(target==="1.14.4") {
    replace("client.isCallingFromMinecraftThread()", "client.isOnExecutionThread()");
    replace("net.minecraft.client.network.NetHandlerPlayClient connection=", "net.minecraft.client.network.play.ClientPlayNetHandler connection=");
  }
  replace(
    'if(key==null || key.isInvalid() || !key.func_197985_l()) return -1; // Configured key must equal its own default.\n      InputMappings.Input input=key.getDefault();',
    'if(key==null || key.isInvalid() || key.getKeyModifier()!=KeyModifier.NONE || !key.getKeyConflictContext().isActive()) return -1;\n      InputMappings.Input input=key.getKey();\n      if(input==null || !input.equals(key.getDefault())) return -1;');
  replace(
    "else if(other.func_197983_b(key) || other.matchesKey(code,scan) || other.matchesKey(-1,scan)) return false;",
    "else {\n          InputMappings.Input physical=other.getKey();\n          if(physical==null || (physical.getType()==InputMappings.Type.KEYSYM && physical.getKeyCode()==code) ||\n              (physical.getType()==InputMappings.Type.SCANCODE && physical.getKeyCode()==scan)) return false;\n        }");
  replace("      return next.isKeyDown();","      if(!next.isKeyDown()) { release(); return false; }\n      return true;");
  replace("// The names are independently resolved to the target KeyBinding native instance pressed:Z.",
    "// Named, SRG and raw i aliases cross-checked against this exact Forge client and the official classfile.");
  if(target==="1.15.2" || target==="1.16.5") {
    // Forge 1.15.2 official mappings changed the client API and added a true per-binding setter.
    const bindStart=java.indexOf("    private static MethodHandle bindExactPressed()");
    const bindEnd=java.indexOf("    private boolean ownedWorld(",bindStart);
    const setter=java.indexOf("    private static void setPressedExact(");
    if(bindStart<0 || bindEnd<=bindStart || setter<=bindEnd || !java.trimEnd().endsWith("}\n  }\n}")) throw new Error("Missing early Forge Mojang-mapped ABI update seams");
    java=java.slice(0,bindStart)+java.slice(bindEnd,setter)+"  }\n}\n";
    replace("    private static final MethodHandle SET=bindExactPressed();\n","");
    replace("SET==null || !client.isCallingFromMinecraftThread()", "!client.isSameThread()");
    replace("!client.isSingleplayer() ||\n        !client.isIntegratedServerRunning()", "!client.isLocalServer() ||\n        !client.hasSingleplayerServer()");
    replace("client.getCurrentServerData()", "client.getCurrentServer()");
    replace("client.currentScreen", "client.screen");
    replace("client.isGamePaused()", "client.isPaused()");
    replace("!client.isGameFocused() || client.mainWindow==null", "!client.isWindowActive() || client.getWindow()==null");
    replace("client.getIntegratedServer()", "client.getSingleplayerServer()");
    replace("net.minecraft.client.network.NetHandlerPlayClient", "net.minecraft.client.network.play.ClientPlayNetHandler");
    replace("server.getPublic()", "server.isPublished()");
    replace("server.getMinecraftVersion()", "server.getServerVersion()");
    replace("server.getDataDirectory()", "server.getServerDirectory()");
    if(target==="1.15.2") replace("server.getFolderName()", "server.getLevelIdName()");
    else {
      replace("return ownsWorldPath(root,server.getFolderName(),session);",`Path active=server.getWorldPath(net.minecraft.world.storage.FolderName.ROOT).toRealPath();
        String name="mc-skill-live-"+session;
        return root.resolve("saves").resolve(name).equals(active) && ownsWorldPath(root,name,session);`);
    }
    replace("connection.getNetworkManager()==null || !connection.getNetworkManager().isLocalChannel()",
      "connection.getConnection()==null || !connection.getConnection().isMemoryConnection()");
    replace("client.mainWindow.getHandle()", "client.getWindow().getWindow()");
    replace("client.player.rotationYaw", "client.player.yRot");
    replace("client.player.posX,client.player.posY,client.player.posZ", "client.player.getX(),client.player.getY(),client.player.getZ()");
    replace("client.gameSettings.keyBindForward", "client.options.keyUp");
    replace("client.gameSettings.keyBindBack", "client.options.keyDown");
    replace("client.gameSettings.keyBindLeft", "client.options.keyLeft");
    replace("client.gameSettings.keyBindRight", "client.options.keyRight");
    replace("!key.matchesKey(code,scan)","!key.matches(code,scan)");
    replace("key.isInvalid()", "key.isUnbound()");
    replace("key.getDefault()", "key.getDefaultKey()");
    replace("next.isKeyDown() || !unshared", "next.isDown() || !unshared");
    replace("if(!next.isKeyDown())", "if(!next.isDown())");
    replace("setPressedExact(next,true)", "next.setDown(true)");
    replace("setPressedExact(exact,false)", "exact.setDown(false)");
    java=java.replaceAll("client.gameDir.toPath()", "client.gameDirectory.toPath()")
      .replaceAll("client.gameSettings.keyBindings","client.options.keyMappings")
      .replaceAll("client.gameSettings","client.options")
      .replaceAll("client.world","client.level")
      .replaceAll(".getKeyCode()",".getValue()")
      .replace("import java.lang.invoke.MethodHandle;\nimport java.lang.invoke.MethodHandles;\nimport java.lang.reflect.Field;\nimport java.lang.reflect.Modifier;\n","");
  }
  return java;
}
