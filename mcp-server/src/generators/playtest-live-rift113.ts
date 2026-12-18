import { renderLegacyLive1122 } from "./playtest-live-legacy1122.js";

export type RiftLiveTarget = "1.13" | "1.13.2";
function riftWorldSchema(target: RiftLiveTarget): string {
  return target === "1.13.2" ? "mc-skill/rift1132-private-world@1" : "mc-skill/rift113-private-world@1";
}
export function rift113LiveWorld(sessionId: string, target: RiftLiveTarget = "1.13") {
  const world="mc-skill-live-"+sessionId;
  return {schema:riftWorldSchema(target),sessionId,world};
}

/** Exact Rift-native client tick and opt-in frame path with a target-specific private-world marker. */
export function renderRiftLive113(shared: string, target: RiftLiveTarget = "1.13"): string {
  const legacy=renderLegacyLive1122(shared);
  const pos=legacy.indexOf("  static final class GameView implements View {");
  if(pos<0 || legacy.indexOf("  static final class GameView implements View {",pos+1)>=0) throw new Error("Missing exact Rift live adapter anchor");
  const head=legacy.slice(0,pos).replace(
    "import org.lwjgl.input.Keyboard;\nimport org.lwjgl.opengl.Display;",
    "import org.lwjgl.glfw.GLFW;\nimport net.minecraft.client.util.InputMappings;");
  if(!head.includes("import org.lwjgl.glfw.GLFW;")) throw new Error("Missing exact Rift LWJGL imports");
  return head+`  static final class GameView implements View {
    private static final MethodHandle SET=bindExactPressed();
    private final Minecraft client;
    private Object firstWorld, firstPlayer, firstConnection, firstSettings;
    private IntegratedServer firstServer;
    private long firstWindow;
    private KeyBinding owned;
    private String ownedDirection;
    private int ownedCode;
    private boolean revoked;

    GameView(Minecraft client) { this.client=client; }

    private static MethodHandle bindExactPressed() {
      // The names are independently resolved to the target KeyBinding native instance pressed:Z.
      try {
        Field field=null;
        for (String name:new String[]{"pressed","field_74513_e","i"}) {
          try {
            Field candidate=KeyBinding.class.getDeclaredField(name);
            int mods=candidate.getModifiers();
            if(field!=null || candidate.getDeclaringClass()!=KeyBinding.class || candidate.getType()!=Boolean.TYPE ||
                !Modifier.isPrivate(mods) || Modifier.isStatic(mods) || Modifier.isFinal(mods)) return null;
            field=candidate;
          } catch(NoSuchFieldException aliasAbsent) {}
        }
        if(field==null) return null;
        field.setAccessible(true);
        return MethodHandles.lookup().unreflectSetter(field);
      } catch(IllegalAccessException|RuntimeException denied) { return null; }
    }

    private boolean ownedWorld(IntegratedServer server) {
      try {
        String rootEnv=System.getenv("MC_SKILL_PLAYTEST_LIVE_SANDBOX");
        String session=System.getenv("MC_SKILL_PLAYTEST_LIVE_SESSION");
        if(rootEnv==null || session==null) return false;
        Path root=Paths.get(rootEnv);
        if(!root.isAbsolute() || !root.equals(root.toRealPath()) ||
            !root.equals(client.gameDir.toPath().toRealPath()) ||
            !root.equals(server.getDataDirectory().toPath().toRealPath())) return false;
        return ownsWorldPath(root,server.getFolderName(),session);
      } catch(IOException|RuntimeException unverified) { return false; }
    }

    static boolean ownsWorldPath(Path root,String name,String session) {
      if(session==null || !session.matches("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")
          || !("mc-skill-live-"+session).equals(name) || !root.isAbsolute()) return false;
      try {
        if(!root.equals(root.toRealPath())) return false;
        Path saves=root.resolve("saves"), world=saves.resolve(name);
        if(!Files.isDirectory(saves,NOFOLLOW_LINKS) || !saves.equals(saves.toRealPath()) ||
            !Files.isDirectory(world,NOFOLLOW_LINKS) || !world.equals(world.toRealPath())) return false;
        Map<String,String> marker=read(world.resolve("mc-skill-live-owner.json"));
        return marker!=null && required(marker,"schema","sessionId","world") &&
          ${JSON.stringify(riftWorldSchema(target))}.equals(marker.get("schema")) &&
          session.equals(marker.get("sessionId")) && name.equals(marker.get("world"));
      } catch(IOException|RuntimeException unverified) { return false; }
    }

    public boolean safe() {
      if(revoked || SET==null || !client.isCallingFromMinecraftThread() || !client.isSingleplayer() ||
        !client.isIntegratedServerRunning() || client.getCurrentServerData()!=null || client.player==null ||
        client.world==null || client.currentScreen!=null || client.isGamePaused() ||
        !client.isGameFocused() || client.mainWindow==null || client.gameSettings==null) return false;
      IntegratedServer server=client.getIntegratedServer();
      net.minecraft.client.network.NetHandlerPlayClient connection=client.getConnection();
      if(server==null || server.getPublic() || !${JSON.stringify(target)}.equals(server.getMinecraftVersion()) ||
        connection==null || connection.getNetworkManager()==null || !connection.getNetworkManager().isLocalChannel()) return false;
      long window=client.mainWindow.getHandle();
      if(window==0 || GLFW.glfwGetWindowAttrib(window,GLFW.GLFW_FOCUSED)!=GLFW.GLFW_TRUE ||
         GLFW.glfwGetKey(window,GLFW.GLFW_KEY_ESCAPE)!=GLFW.GLFW_RELEASE) return false;
      if(firstWorld==null) {
        if(!ownedWorld(server)) return false;
        firstWorld=client.world; firstPlayer=client.player; firstServer=server;
        firstConnection=connection; firstWindow=window; firstSettings=client.gameSettings;
      }
      if(firstWorld!=client.world || firstPlayer!=client.player || firstServer!=server ||
        firstConnection!=connection || firstWindow!=window || firstSettings!=client.gameSettings) return false;
      if(owned!=null && (binding(ownedDirection)!=owned || physicalCode(owned)!=ownedCode ||
          !unshared(owned,ownedCode) || GLFW.glfwGetKey(window,ownedCode)!=GLFW.GLFW_RELEASE)) return false;
      return true;
    }

    public double yaw() { return client.player.rotationYaw; }
    public Position position() { return new Position(client.player.posX,client.player.posY,client.player.posZ); }
    private KeyBinding binding(String key) {
      switch(key) {
        case "forward": return client.gameSettings.keyBindForward;
        case "back": return client.gameSettings.keyBindBack;
        case "left": return client.gameSettings.keyBindLeft;
        case "right": return client.gameSettings.keyBindRight;
        default: return null;
      }
    }
    private static int physicalCode(KeyBinding key) {
      if(key==null || key.isInvalid() || !key.func_197985_l()) return -1; // Configured key must equal its own default.
      InputMappings.Input input=key.getDefault();
      if(input==null || input.getType()!=InputMappings.Type.KEYSYM) return -1;
      int code=input.getKeyCode();
      return (code==GLFW.GLFW_KEY_W || code==GLFW.GLFW_KEY_A || code==GLFW.GLFW_KEY_S || code==GLFW.GLFW_KEY_D) ? code : -1;
    }
    private boolean unshared(KeyBinding key,int code) {
      int scan=GLFW.glfwGetKeyScancode(code);
      if(scan<0 || !key.matchesKey(code,scan)) return false;
      KeyBinding[] directions={binding("forward"),binding("back"),binding("left"),binding("right")};
      int matches=0;
      for(KeyBinding direction:directions) {
        if(direction==null) return false;
        if(direction==key) ++matches;
      }
      if(matches!=1 || client.gameSettings.keyBindings==null) return false;
      matches=0;
      for(KeyBinding other:client.gameSettings.keyBindings) {
        if(other==null) return false;
        if(other==key) ++matches;
        else if(other.func_197983_b(key) || other.matchesKey(code,scan) || other.matchesKey(-1,scan)) return false;
      }
      return matches==1;
    }
    public boolean hold(String key) {
      if(!safe() || owned!=null) return false;
      KeyBinding next=binding(key);
      int code=physicalCode(next);
      if(code<0 || next.isKeyDown() || !unshared(next,code) ||
          GLFW.glfwGetKey(firstWindow,code)!=GLFW.GLFW_RELEASE) return false;
      owned=next; ownedDirection=key; ownedCode=code;
      setPressedExact(next,true);
      return next.isKeyDown();
    }
    public void release() {
      KeyBinding exact=owned;
      if(exact!=null) {
        setPressedExact(exact,false);
        owned=null; ownedDirection=null; ownedCode=0;
      }
    }
    void revoke() { revoked=true; release(); }
    private static void setPressedExact(KeyBinding key,boolean state) {
      try { SET.invokeExact(key,state); }
      catch(Error error) { throw error; }
      catch(Throwable failed) { throw new IllegalStateException("Rift "+${JSON.stringify(target)}+" instance binding unavailable",failed); }
    }
  }
}
`;
}
