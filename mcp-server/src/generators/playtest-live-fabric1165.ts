import { renderLegacyLive1122 } from "./playtest-live-legacy1122.js";

export function yarn1165FrameWorld(sessionId:string) {
  return {schema:"mc-skill/yarn1165-private-frame-world@1",sessionId,world:"mc-skill-live-"+sessionId};
}

/** Reuses the Java 8 control wire and requires an explicit new world marker for preview. */
export function renderFabricLive1165(baseControlSource: string): string {
  let source = renderLegacyLive1122(baseControlSource);
  const exactImports = [
    "import net.minecraft.client.Minecraft;",
    "import net.minecraft.client.settings.KeyBinding;",
    "import net.minecraft.server.integrated.IntegratedServer;",
    "import org.lwjgl.input.Keyboard;",
    "import org.lwjgl.opengl.Display;",
  ].join("\n");
  if (source.split(exactImports).length !== 2) throw new Error("Legacy ABI imports drifted");
  source = source.replace(exactImports, [
    "import net.minecraft.client.MinecraftClient;",
    "import net.minecraft.client.option.KeyBinding;",
    "import net.minecraft.client.util.InputUtil;",
    "import net.minecraft.server.integrated.IntegratedServer;",
    "import org.lwjgl.glfw.GLFW;",
  ].join("\n"));
  const start = source.indexOf("  static final class GameView implements View {");
  if (start < 0 || source.indexOf("  static final class GameView implements View {", start + 1) >= 0 ||
      !source.slice(start).includes("final class OwnedKey1122 {") ||
      !source.slice(start).includes("static final MethodHandle SET = bind();")) {
    throw new Error("Legacy game adapter anchors drifted");
  }
  const retainedWire = source.slice(0,start)
    .replaceAll("Minecraft client", "MinecraftClient client")
    .replaceAll("Minecraft c)", "MinecraftClient c)")
    .replaceAll("client.gameDir.toPath()", "client.runDirectory.toPath()")
    .replace(/import java\.lang\.invoke\.(?:MethodHandle|MethodHandles);\n|import java\.lang\.reflect\.(?:Field|Modifier);\n/g, "");
  if (/\bMinecraft\b|client\.gameDir|org\.lwjgl\.input/.test(retainedWire)) {
    throw new Error("Unexpected older game ABI in mailbox prefix");
  }
  return retainedWire + String.raw`  static final class GameView implements View {
    final MinecraftClient client;
    final YarnOwnedKey1165 keys=new YarnOwnedKey1165();
    Object firstWorld, firstPlayer;
    IntegratedServer firstServer;
    long firstWindow;
    String selectedKey;

    GameView(MinecraftClient client) { this.client=client; }
    public boolean safe() {
      if (keys.revoked() || !client.isOnThread() || !client.isInSingleplayer() ||
          !client.isIntegratedServerRunning() || client.player==null || client.world==null ||
          client.currentScreen!=null || client.isPaused() || !client.isWindowFocused()) return false;
      IntegratedServer server=client.getServer();
      if (server==null || server.isRemote() || client.getWindow()==null) return false;
      long window=client.getWindow().getHandle();
      if (window==0 || InputUtil.isKeyPressed(window,GLFW.GLFW_KEY_ESCAPE) ||
          (selectedKey!=null && !keys.mappingMatches(selectedKey))) return false;
      if (firstWorld==null) {
        firstWorld=client.world; firstPlayer=client.player; firstServer=server; firstWindow=window;
      }
      return firstWorld==client.world && firstPlayer==client.player && firstServer==server && firstWindow==window;
    }
    boolean ownedPreviewWorld() {
      try {
        String session=System.getenv("MC_SKILL_PLAYTEST_LIVE_SESSION");
        String location=System.getenv("MC_SKILL_PLAYTEST_LIVE_SANDBOX");
        if(session==null || location==null || !session.matches("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")) return false;
        Path root=Paths.get(location);
        String name="mc-skill-live-"+session;
        Path saves=root.resolve("saves"), world=saves.resolve(name);
        IntegratedServer server=client.getServer();
        if(!root.isAbsolute() || !root.equals(root.toRealPath()) ||
            !root.equals(client.runDirectory.toPath().toRealPath()) || server==null || server!=firstServer || server.isRemote() ||
            !Files.isDirectory(saves,NOFOLLOW_LINKS) || !saves.equals(saves.toRealPath()) ||
            !Files.isDirectory(world,NOFOLLOW_LINKS) || !world.equals(world.toRealPath()) ||
            !world.equals(server.getSavePath(net.minecraft.util.WorldSavePath.ROOT).toRealPath())) return false;
        Map<String,String> marker=read(world.resolve("mc-skill-live-owner.json"));
        return marker!=null && required(marker,"schema","sessionId","world") &&
          "mc-skill/yarn1165-private-frame-world@1".equals(marker.get("schema")) &&
          session.equals(marker.get("sessionId")) && name.equals(marker.get("world"));
      }catch(IOException|RuntimeException unverified){return false;}
    }
    public double yaw() { return client.player.yaw; }
    public Position position() { return new Position(client.player.getX(),client.player.getY(),client.player.getZ()); }
    public boolean hold(String direction) {
      if (!safe() || selectedKey!=null) return false;
      KeyBinding next;
      switch (direction) {
        case "forward": next=client.options.keyForward; break;
        case "back": next=client.options.keyBack; break;
        case "left": next=client.options.keyLeft; break;
        case "right": next=client.options.keyRight; break;
        default: return false;
      }
      if (next.isUnbound()) return false;
      String binding=next.getBoundKeyTranslationKey();
      InputUtil.Key actual=InputUtil.fromTranslationKey(binding);
      if (actual.getCategory()!=InputUtil.Type.KEYSYM || actual.getCode()<=0 ||
          InputUtil.isKeyPressed(firstWindow,actual.getCode())) return false;
      for(KeyBinding other:client.options.keysAll)
        if(other!=next && binding.equals(other.getBoundKeyTranslationKey())) return false;
      if (!keys.hold(next)) return false;
      selectedKey=binding;
      return true;
    }
    public void release(){keys.release(); selectedKey=null;}
    void revoke(){keys.revoke(); selectedKey=null;}
  }
}

// Exactly the original owned binding; never mutate the global input map or press counter.
final class YarnOwnedKey1165 {
  private KeyBinding owned;
  private boolean revoked;
  boolean revoked(){return revoked;}
  boolean mappingMatches(String initial){return owned!=null && initial.equals(owned.getBoundKeyTranslationKey());}
  boolean hold(KeyBinding binding){
    if(revoked || owned!=null || binding==null || binding.isPressed())return false;
    owned=binding;
    owned.setPressed(true);
    return true;
  }
  void release(){
    if(owned!=null){owned.setPressed(false); owned=null;}
  }
  void revoke(){revoked=true;release();}
}
`;
}

export function renderFabric1165Entry(pkg: string, session: string): string {
  if (!/^[a-zA-Z_$][\w$]*(?:\.[a-zA-Z_$][\w$]*)*$/.test(pkg) ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(session)) throw new Error("Invalid client scope");
  return `package ${pkg};
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
public final class PlaytestQaDriver implements ClientModInitializer {
  private static final String SESSION="${session}";
  private static final String ROUND=java.util.UUID.randomUUID().toString();
  @Override public void onInitializeClient(){
    if (!SESSION.equals(System.getenv("MC_SKILL_PLAYTEST_LIVE_SESSION"))) return;
    ClientTickEvents.END_CLIENT_TICK.register(client -> PlaytestLive.tick(client,SESSION,ROUND));
  }
}
`;
}
