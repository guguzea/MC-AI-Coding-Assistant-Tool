export interface LegacyGui125Config {
  roundId: string;
  slot: number;
  itemId: number;
  damage: number;
  slotDelta: number;
  inventoryDelta: number;
}

export function renderLegacyGui125Pilot(c: LegacyGui125Config): Record<string, string> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(c.roundId)
    || ![c.slot,c.itemId,c.damage,c.slotDelta,c.inventoryDelta].every(Number.isSafeInteger)
    || c.slot<0 || c.slot>255 || c.itemId<1 || c.itemId>32767 || c.damage<0 || c.damage>32767
    || c.slotDelta > -1 || c.slotDelta < -64 || c.inventoryDelta !== -c.slotDelta) {
    throw new Error("Invalid exact ModLoader 1.2.5 pilot round or balanced transfer expectation");
  }
  const engine = `
  // MODEL START
  static final class Model {
    final int slotDelta, bagDelta;
    int stable, startSlot, startBag;
    long firstTick, lastTick;
    boolean ran;
    static boolean fresh(long age){return age>=0 && age<=20_000L;}
    Model(int slotDelta,int bagDelta){this.slotDelta=slotDelta;this.bagDelta=bagDelta;}
    boolean start(long tick,int slot,int bag){
      if(ran||slot < -slotDelta||bag<0)return false;
      ran=true; firstTick=lastTick=tick; startSlot=slot; startBag=bag; return true;
    }
    String observe(long tick, boolean same, int slot,int bag){
      if(!ran || !same || tick<lastTick)return "unverified";
      if(tick==lastTick)return null;
      lastTick=tick;
      if(slot-startSlot==slotDelta && bag-startBag==bagDelta) {
        if(++stable==3)return "observed";
      } else stable=0;
      return tick-firstTick>=20 ? "failed" : null;
    }
  }
  // MODEL END`;
  return {
    "mod_bandd_gui_pilot.java": `import net.minecraft.client.Minecraft;
public final class mod_bandd_gui_pilot extends BaseMod {
    private final LegacyGui125Pilot pilot=new LegacyGui125Pilot();
    public String getVersion(){return "0.1-experimental";}
    public void load(){ModLoader.setInGameHook(this,true,false);}
    public boolean onTickInGame(float partial, Minecraft client){pilot.tick(client); return true;}
}
`,
    "LegacyGui125Pilot.java": `import net.minecraft.client.Minecraft;
import org.lwjgl.opengl.Display;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import static java.nio.file.LinkOption.NOFOLLOW_LINKS;
import static java.nio.file.StandardOpenOption.*;
import static java.nio.file.StandardCopyOption.ATOMIC_MOVE;

final class LegacyGui125Pilot {
  static final String ROUND="${c.roundId}";
  static final String ACTION=ROUND+":step-001";
  static final int SLOT=${c.slot}, ID=${c.itemId}, DAMAGE=${c.damage};
  final Model model=new Model(${c.slotDelta},${c.inventoryDelta});
  Object world, screen, player, controller, inventory, handler, nativeSlot;
  int window, lastSlot=-1,lastBag=-1;
  long deadline;
  boolean accepted, done;
  Path box;

${engine}

  private boolean focused(){
    try{return Display.isCreated() && Display.isActive();}
    catch(LinkageError | RuntimeException unavailable){return false;}
  }
  private boolean local(Minecraft mc){
    return mc!=null && mc.f!=null && !mc.f.F && focused() && mc.c!=null
      && (mc.c.getClass()==aes.class || mc.c.getClass()==aff.class) && mc.h!=null && mc.h.ap!=null;
  }
  private boolean matches(aan stack){return stack!=null && stack.c==ID && stack.h()==DAMAGE && stack.a>=1 && stack.a<=64;}
  private int bag(aak inv){
    if(inv.a==null || inv.a.length!=36)return -1;
    int count=0;
    for(aan item:inv.a){
      if(item!=null && item.c==ID && item.h()==DAMAGE) {
        if(!matches(item))return -1;
        count+=item.a;
      }
    }
    return count;
  }
  private Path mailbox(Minecraft mc) throws IOException{
    String configured=System.getenv("MC_SKILL_LEGACY_GUI_SANDBOX");
    if(configured==null || mc.F==null || !ROUND.equals(System.getenv("MC_SKILL_LEGACY_GUI_PILOT")))return null;
    Path root=Paths.get(configured);
    if(!root.isAbsolute() || !root.equals(root.toRealPath()) || !root.equals(mc.F.toPath().toRealPath()))return null;
    Path dir=root.resolve("mc-skill-legacy-gui");
    return Files.isDirectory(dir,NOFOLLOW_LINKS) && dir.equals(dir.toRealPath()) ? dir : null;
  }
  private boolean armed(Path dir) throws IOException{
    Path arm=dir.resolve("arm.txt");
    if(!Files.isRegularFile(arm,NOFOLLOW_LINKS))return false;
    long stamp=Files.getLastModifiedTime(arm,NOFOLLOW_LINKS).toMillis();
    long age=System.currentTimeMillis()-stamp;
    if(!Model.fresh(age))return false;
    byte[] bytes=new byte[38];
    try(InputStream in=Files.newInputStream(arm,READ,NOFOLLOW_LINKS)){
      int offset=0, n;
      while(offset<bytes.length && (n=in.read(bytes,offset,bytes.length-offset))>0)offset+=n;
      long finalAge=System.currentTimeMillis()-stamp;
      return Model.fresh(finalAge) && stamp==Files.getLastModifiedTime(arm,NOFOLLOW_LINKS).toMillis() &&
        (offset==36 || (offset==37 && bytes[36]==10)) &&
        ROUND.equals(new String(bytes,0,36,StandardCharsets.US_ASCII));
    }
  }
  void tick(Minecraft mc) {
    if(done || !ROUND.equals(System.getenv("MC_SKILL_LEGACY_GUI_PILOT")))return;
    try{
      Path dir=mailbox(mc);
      if(accepted && dir==null){done=true;return;}
      if(dir==null)return;
      if(accepted && (System.nanoTime()-deadline>=0 || !local(mc))){
        finish("unverified", "timeout_focus_or_world_changed"); return;
      }
      if(!local(mc) || !(mc.s instanceof gb)) {
        if(accepted)finish("unverified","gui_changed"); return;
      }
      dd d=((gb)mc.s).d;
      if(d==null || d!=mc.h.ar || d==mc.h.aq || d.e==null || SLOT>=d.e.size()){
        if(accepted)finish("unverified","handler_changed"); return;
      }
      yu selected=d.b(SLOT);
      if(selected==null || selected.b==null || selected.b instanceof aak){
        if(accepted)finish("unverified","slot_changed"); return;
      }
      // Read the native slot: chest-container a(int) overrides the base getter as a shift-transfer.
      aan item=selected.b();
      int count=item==null ? 0 : matches(item) ? item.a : -1;
      int bag=bag(mc.h.ap);
      if(!accepted){
        if(!armed(dir) || count<=0 || count < -model.slotDelta || bag<0)return;
        Path lock=dir.resolve(ROUND+".accepted");
        if(Files.exists(dir.resolve(ROUND+".receipt.json"),NOFOLLOW_LINKS)){done=true;return;}
        try{Files.write(lock,(ROUND+" "+ACTION+" "+d.f).getBytes(StandardCharsets.US_ASCII),CREATE_NEW,WRITE);}
        catch(FileAlreadyExistsException replay){done=true;return;}
        box=dir; accepted=true; deadline=System.nanoTime()+15_000_000_000L;
        world=mc.f; screen=mc.s; player=mc.h; controller=mc.c; inventory=mc.h.ap; handler=d; nativeSlot=selected; window=d.f;
        lastSlot=count; lastBag=bag;
        if(!model.start(mc.h.V,count,bag)){finish("unverified","baseline_invalid");return;}
        mc.c.a(window,SLOT,0,true,mc.h);
        return;
      }
      boolean same=dir.equals(box) && world==mc.f && screen==mc.s && player==mc.h && controller==mc.c
        && inventory==mc.h.ap && handler==d && nativeSlot==selected && window==d.f && count>=0 && bag>=0;
      if(same){lastSlot=count;lastBag=bag;}
      String result=model.observe(mc.h.V,same,count,bag);
      if(result!=null) finish(result,"observed".equals(result)?"three_distinct_ticks":same?"delta_not_observed":"target_changed");
    }catch(Exception blocked){
      if(accepted)try{finish("unverified","native_or_io_error");}catch(IOException ignored){}
      done=true;
    }
  }
  private void finish(String status,String code) throws IOException{
    done=true;
    if(box==null || !Files.isDirectory(box,NOFOLLOW_LINKS) || !box.equals(box.toRealPath()))return;
    Path receipt=box.resolve(ROUND+".receipt.json");
    if(Files.exists(receipt,NOFOLLOW_LINKS))return;
    String record="{\\"schema\\":\\"mc-skill/legacy-gui-pilot@1\\",\\"roundId\\":\\""+ROUND+"\\",\\"actionId\\":\\""+ACTION+"\\",\\"windowId\\":"+window+",\\"status\\":\\""+status+
      "\\",\\"code\\":\\""+code+"\\",\\"slot\\":"+SLOT+",\\"itemId\\":"+ID+",\\"damage\\":"+DAMAGE+
      ",\\"slotBefore\\":"+model.startSlot+",\\"slotAfter\\":"+lastSlot+
      ",\\"inventoryBefore\\":"+model.startBag+",\\"inventoryAfter\\":"+lastBag+
      ",\\"stableTicks\\":"+model.stable+",\\"firstGameTick\\":"+model.firstTick+",\\"lastGameTick\\":"+model.lastTick+"}";
    Path temp=Files.createTempFile(box,".pilot-",".tmp");
    try{Files.write(temp,record.getBytes(StandardCharsets.UTF_8),WRITE,NOFOLLOW_LINKS); Files.move(temp,receipt,ATOMIC_MOVE);}
    finally{Files.deleteIfExists(temp);}
  }
}
`,
  };
}
