import { renderLegacyLive1122 } from "./playtest-live-legacy1122.js";

export function legacyLiveWorld125(sessionId:string) {
  return {schema:"mc-skill/modloader125-private-world@1",sessionId,world:"mc-skill-live-"+sessionId};
}

/** Minecraft 1.2.5 ModLoader is compiled in the native no-package namespace, Java 8. */
export function renderLegacyLive125(shared:string):string {
  let head=renderLegacyLive1122(shared);
  const seam="  static final class GameView implements View {";
  if(head.split(seam).length!==2) throw new Error("Missing ModLoader 1.2.5 live view seam");
  head=head.split(seam)[0]
    .replace(/^package [^;\n]+;\n/,"")
    .replace("import net.minecraft.client.settings.KeyBinding;\n","")
    .replace("import net.minecraft.server.integrated.IntegratedServer;\n","")
    .replace("import java.lang.invoke.MethodHandle;\nimport java.lang.invoke.MethodHandles;\nimport java.lang.reflect.Field;\nimport java.lang.reflect.Modifier;\n","")
    .replace("import org.lwjgl.input.Keyboard;","import org.lwjgl.input.Keyboard;\nimport org.lwjgl.input.Mouse;")
    .replace("client.gameDir.toPath()","client.F.toPath()");
  if(!head.includes("client.F.toPath()") || head.includes("client.gameDir.toPath()")) throw new Error("Missing native game directory seam");
  const frameEntry=head.indexOf("  public static void renderOptInFrame(");
  if(frameEntry<0) throw new Error("Expected native preview entrypoint");
  return head.slice(0,frameEntry)+`  // Creating the mailbox/engine is not admission: safe() binds gameThread only after verifying the owned world.
  static boolean waitingForOwnedWorld() {
    return !disabled && (engine==null || (!engine.armed && !engine.stopped && heldView!=null && heldView.gameThread==null));
  }
  static void revokeFromRenderer(Minecraft client) {
    if(engine==null) return;
    if(!disabled) {
      stop(); // Drop input before publication or GL cleanup.
      observations.abandon();
      Path box=FrameLane.mailbox;
      if(box!=null) try { markRevoked(box,engine); }
      catch(IOException | RuntimeException unavailable) { /* Local host still enforces hard expiry. */ }
    }
    renderOptInFrame(client); // Reclaims the old private slot only on its original context.
  }
`+head.slice(frameEntry)+`  static final class GameView implements View {
    final Minecraft client;
    xd firstWorld;
    vq firstPlayer;
    hu firstSettings;
    Thread gameThread;
    afu owned;
    int ownedCode;
    String ownedDirection;
    boolean revoked;

    GameView(Minecraft client) { this.client=client; }
    boolean sameOwnedWorld() {
      try {
        String sandbox=System.getenv("MC_SKILL_PLAYTEST_LIVE_SANDBOX");
        String session=System.getenv("MC_SKILL_PLAYTEST_LIVE_SESSION");
        if(sandbox==null || session==null || !session.matches("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")) return false;
        Path root=Paths.get(sandbox);
        String expected="mc-skill-live-"+session;
        Path saves=root.resolve("saves"), world=saves.resolve(expected);
        if(!root.isAbsolute() || !root.equals(root.toRealPath()) || !root.equals(client.F.toPath().toRealPath()) ||
          !Files.isDirectory(saves,NOFOLLOW_LINKS) || !saves.equals(saves.toRealPath()) ||
          !Files.isDirectory(world,NOFOLLOW_LINKS) || !world.equals(world.toRealPath())) return false;
        // This is the active world's own getMapFileFromName call. It only constructs a path.
        Path map=client.f.A().a("mcskill_owner_probe").toPath().toAbsolutePath().normalize();
        if(!map.equals(world.resolve("data").resolve("mcskill_owner_probe.dat"))) return false;
        Map<String,String> m=read(world.resolve("mc-skill-live-owner.json"));
        return m!=null && required(m,"schema","sessionId","world") &&
          "mc-skill/modloader125-private-world@1".equals(m.get("schema")) &&
          session.equals(m.get("sessionId")) && expected.equals(m.get("world"));
      } catch(IOException|RuntimeException unverified) { return false; }
    }
    public boolean safe() {
      if(revoked || client.f==null || client.l() || client.h==null || client.h.getClass()!=vq.class ||
        client.A==null || client.s!=null || !Display.isCreated() || !Display.isActive() ||
        !Keyboard.isCreated() || !Mouse.isCreated() || !Mouse.isGrabbed() || Keyboard.isKeyDown(Keyboard.KEY_ESCAPE)) return false;
      if(firstWorld==null) {
        if(!sameOwnedWorld()) return false;
        firstWorld=client.f; firstPlayer=client.h; firstSettings=client.A; gameThread=Thread.currentThread();
      }
      if(gameThread!=Thread.currentThread() || firstWorld!=client.f || firstPlayer!=client.h || firstSettings!=client.A) return false;
      return owned==null || (owned==binding(ownedDirection) && unshared(owned,ownedCode) && !Keyboard.isKeyDown(ownedCode));
    }
    public double yaw() { return client.h.u; }
    public Position position() { return new Position(client.h.o,client.h.p,client.h.q); }
    private afu binding(String name) {
      switch(name) {
        case "forward": return client.A.n;
        case "back": return client.A.p;
        case "left": return client.A.o;
        case "right": return client.A.q;
        default: return null;
      }
    }
    private static int keyCode(String name) {
      switch(name) {
        case "forward": return Keyboard.KEY_W;
        case "back": return Keyboard.KEY_S;
        case "left": return Keyboard.KEY_A;
        case "right": return Keyboard.KEY_D;
        default: return -1;
      }
    }
    private boolean unshared(afu key,int code) {
      if(key==null || key.d!=code || client.A.A==null) return false;
      int bound=0;
      for(afu other:client.A.A) {
        if(other==null) return false;
        if(other==key) ++bound;
        else if(other.d==code) return false;
      }
      return bound==1;
    }
    public boolean hold(String name) {
      if(!safe() || owned!=null) return false;
      afu key=binding(name);
      int code=keyCode(name);
      if(code<=0 || !unshared(key,code) || key.e || Keyboard.isKeyDown(code)) return false;
      owned=key; ownedCode=code; ownedDirection=name;
      // Only this validated native instance is touched; never use afu.a(int,boolean).
      key.e=true;
      return key.e;
    }
    public void release() {
      if(owned!=null) { owned.e=false; owned=null; ownedCode=0; ownedDirection=null; }
    }
    void revoke() { revoked=true; release(); }
  }
}
`;
}

export function renderLegacyLive125Entry(sessionId:string):string {
  return `import net.minecraft.client.Minecraft;
public final class mod_mcskill_live125 extends BaseMod {
  private static final String SESSION=${JSON.stringify(sessionId)};
  private final String round=java.util.UUID.randomUUID().toString();
  private long lastTick=Long.MIN_VALUE;
  public String getVersion() { return "MC Skill 1.2.5 control pilot"; }
  public void load() {
    if(!SESSION.equals(System.getenv("MC_SKILL_PLAYTEST_LIVE_SESSION"))) return;
    ModLoader.setInGameHook(this,true,false);
    ModLoader.setInGUIHook(this,true,false);
  }
  @Override public boolean onTickInGUI(float partialTick,Minecraft mc,vp screen) {
    if(PlaytestLive.waitingForOwnedWorld()) return true;
    // A null screen is not a menu. Never keep an admitted hook on an unsafe or different client.
    if(screen==null && mc!=null && !PlaytestLive.disabled && PlaytestLive.heldView!=null &&
        PlaytestLive.heldView.client==mc && PlaytestLive.heldView.gameThread==Thread.currentThread()) {
      try { if(PlaytestLive.heldView.safe()) return true; }
      catch(RuntimeException unsafe) { /* Revoke below. */ }
    }
    PlaytestLive.revokeFromRenderer(mc);
    return false;
  }
  @Override public boolean onTickInGame(float partialTick,Minecraft mc) {
    if(!SESSION.equals(System.getenv("MC_SKILL_PLAYTEST_LIVE_SESSION"))) { PlaytestLive.stop(); return false; }
    if(mc==null || mc.f==null) {
      if(!PlaytestLive.waitingForOwnedWorld()) { PlaytestLive.revokeFromRenderer(mc); return false; }
      return true;
    }
    try {
      boolean lost=PlaytestLive.revokeBeforeIoIfUnsafe();
      long now=mc.f.w(); // Minecraft 1.2.5 live WorldInfo time, not display FPS or the world seed.
      if(lost || now<lastTick) { if(PlaytestLive.heldView!=null) PlaytestLive.heldView.revoke(); PlaytestLive.tick(mc,SESSION,round); return false; }
      if(now!=lastTick) { lastTick=now; PlaytestLive.tick(mc,SESSION,round); }
      return !PlaytestLive.disabled;
    } catch(RuntimeException unsafe) { PlaytestLive.stop(); return false; }
    finally {
      // Exact ModLoader EntityRendererProxy has already called the original renderer.
      // Drain/cancel before returning false (the loader removes this callback afterwards).
      if(!PlaytestLive.waitingForOwnedWorld()) PlaytestLive.renderOptInFrame(mc);
    }
  }
}
`;
}

export type IntegratedModLoaderTarget="1.5.2"|"1.6.2";
const nativeIntegrated={
  "1.5.2":{tag:"152",client:"Minecraft",screenType:"axr",root:"E",world:"e",player:"g",screen:"s",settings:"z",worldType:"bds",
    playerType:"bdv",optionsType:"avy",keyType:"ava",ticks:"H",server:"D",integrated:"C",serverType:"bjg",
    published:"an",serverVersion:"x",handler:"bdk",network:"f",localNetworkType:"ch",save:"L"},
  "1.6.2":{tag:"162",client:"ats",screenType:"awb",root:"x",world:"f",player:"h",screen:"n",settings:"u",worldType:"bda",
    playerType:"bdf",optionsType:"aui",keyType:"atp",ticks:"I",server:"C",integrated:"B",serverType:"bkw",
    published:"c",serverVersion:"z",handler:"bct",network:"g",localNetworkType:"cm",save:"M"},
} as const;

export function modLoaderLiveWorld(sessionId:string,target:"1.2.5"|IntegratedModLoaderTarget) {
  if(target==="1.2.5") return legacyLiveWorld125(sessionId);
  return {schema:"mc-skill/modloader"+nativeIntegrated[target].tag+"-private-world@1",sessionId,world:"mc-skill-live-"+sessionId};
}

export function renderModLoaderLive(shared:string,target:"1.2.5"|IntegratedModLoaderTarget):string {
  let source=renderLegacyLive125(shared);
  if(target==="1.2.5") return source;
  const p=nativeIntegrated[target];
  const pairs:Record<string,string>={
    "GameView(Minecraft client)":"GameView("+p.client+" client)",
    "final Minecraft client;":"final "+p.client+" client;",
    "tick(Minecraft client,":"tick("+p.client+" client,",
    "render(Minecraft c)":"render("+p.client+" c)",
    "    xd firstWorld;":"    "+p.worldType+" firstWorld;",
    "    vq firstPlayer;":"    "+p.playerType+" firstPlayer;\n    "+p.serverType+" firstServer;\n    "+p.handler+" firstConnection;",
    "    hu firstSettings;":"    "+p.optionsType+" firstSettings;",
    "client.F.toPath()":"client."+p.root+".toPath()",
    "client.f.A().a(\"mcskill_owner_probe\")":"client."+p.server+"().a(0)."+p.save+"().b(\"mcskill_owner_probe\")",
    "mc-skill/modloader125-private-world@1":"mc-skill/modloader"+p.tag+"-private-world@1",
    "client.f==null || client.l() || client.h==null || client.h.getClass()!=vq.class":"client."+p.world+"==null || !client."+p.integrated+"() || client."+p.player+"==null || client."+p.player+".getClass()!="+p.playerType+".class",
    "client.A==null || client.s!=null":"client."+p.settings+"==null || client."+p.screen+"!=null",
    "      if(firstWorld==null) {":
      "      "+p.serverType+" server=client."+p.server+"();\n      "+p.handler+" connection=client."+p.player+".a;\n"+
      "      if(server==null || server."+p.published+"() || !"+JSON.stringify(target)+".equals(server."+p.serverVersion+"()) ||\n"+
      "        connection==null || connection."+p.network+"()==null || connection."+p.network+"().getClass()!="+p.localNetworkType+".class) return false;\n"+
      "      if(firstWorld==null) {",
    "firstWorld=client.f; firstPlayer=client.h; firstSettings=client.A;":"firstWorld=client."+p.world+"; firstPlayer=client."+p.player+"; firstSettings=client."+p.settings+"; firstServer=server; firstConnection=connection;",
    "firstWorld!=client.f || firstPlayer!=client.h || firstSettings!=client.A":"firstWorld!=client."+p.world+" || firstPlayer!=client."+p.player+" || firstSettings!=client."+p.settings+" || firstServer!=server || firstConnection!=connection",
    "return client.h.u;":"return client."+p.player+".A;",
    "client.h.o,client.h.p,client.h.q":"client."+p.player+".u,client."+p.player+".v,client."+p.player+".w",
    "client.A.n":"client."+p.settings+".I",
    "client.A.p":"client."+p.settings+".K",
    "client.A.o":"client."+p.settings+".J",
    "client.A.q":"client."+p.settings+".L",
    "client.A.A":"client."+p.settings+".W",
    "afu":p.keyType,
  };
  // All substitutions are pinned to the same versioned template and rejected on drift.

  for(const [from,to] of Object.entries(pairs)){
    if(!source.includes(from)) throw new Error("ModLoader "+target+" ABI anchor: "+from);
    source=source.replaceAll(from,to);
  }
  if(p.client==="ats") source=source.replace("import net.minecraft.client.Minecraft;\n","").replace(/\bMinecraft client\b/g,"ats client");
  return source;
}

export function renderModLoaderLiveEntry(sessionId:string,target:"1.2.5"|IntegratedModLoaderTarget) {
  let java=renderLegacyLive125Entry(sessionId);
  if(target==="1.2.5") return {java,entryClass:"mod_mcskill_live125"};
  const p=nativeIntegrated[target], entryClass="mod_mcskill_live"+p.tag;
  java=java.replaceAll("mod_mcskill_live125",entryClass).replace("1.2.5 control pilot",target+" control pilot")
    .replace("mc.f==null","mc."+p.world+"==null").replace("mc.f.w()","mc."+p.world+"."+p.ticks+"()")
    .replace("Minecraft 1.2.5 live WorldInfo time","Exact native WorldInfo total time").replace("vp screen",p.screenType+" screen");
  if(p.client==="ats") java=java.replace("import net.minecraft.client.Minecraft;\n","").replaceAll("Minecraft mc","ats mc");
  return {java,entryClass};
}
