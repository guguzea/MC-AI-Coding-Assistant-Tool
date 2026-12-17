export function renderPlaytestLiveJava(packageName: string): string {
  return `package ${packageName};

import com.google.gson.Gson;
import com.google.gson.stream.JsonReader;
import com.google.gson.stream.JsonToken;
import com.google.gson.Strictness;
import net.minecraft.client.MinecraftClient;
import net.minecraft.client.option.KeyBinding;
import net.minecraft.client.util.InputUtil;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import static java.nio.file.LinkOption.NOFOLLOW_LINKS;
import static java.nio.file.StandardCopyOption.*;

final class PlaytestLive {
  // ENGINE START
  record Position(double x,double y,double z) {
    boolean finite() { return Double.isFinite(x) && Double.isFinite(y) && Double.isFinite(z); }
  }
  record Action(String sessionId,String roundId,String id,long actionSeq,long observedSeq,String key,int ticks) {}
  record Lease(String sessionId,String roundId,long seq) {}
  record Stop(String sessionId,String roundId) {}
  record Receipt(String id,long actionSeq,String status,Position before,Position after,String code) {}
  record Observation(String schema,String sessionId,String roundId,long seq,long tick,String phase,long nextActionSeq,Position position,Double yaw,Receipt receipt) {}
  interface View {
    boolean safe();
    Position position();
    double yaw();
    boolean hold(String key);
    void release();
  }
  static final class Engine {
    final String sessionId, roundId;
    long tick, seq, lastLease, leaseAt, next = 1;
    String phase = "waiting";
    Action active;
    Position before;
    double beforeYaw;
    Receipt receipt;
    int remaining;
    final Set<String> used = new HashSet<>();
    boolean armed, stopped;
    Engine(String sessionId,String roundId) { this.sessionId=sessionId; this.roundId=roundId; }
    boolean matches(String session,String round) { return sessionId.equals(session) && roundId.equals(round); }
    void stop(View view,String reason) {
      if (stopped) return;
      view.release();
      if (active != null) receipt = new Receipt(active.id(),active.actionSeq(),"cancelled",before,null,reason);
      active=null; stopped=true; phase="stopped";
    }
    Observation turn(View view,Action request,Lease lease,Stop stop,long now) {
      tick++;
      if (stopped) return null;
      Position position = view.safe() ? view.position() : null;
      if (position != null && !position.finite()) position=null;
      double yaw=position==null ? Double.NaN : view.yaw();
      if (stop != null && matches(stop.sessionId(),stop.roundId())) stop(view,"stop");
      else if (armed && position == null) stop(view,"focus_screen_world_or_escape");
      else if (position != null) {
        armed = true;
        boolean validLease = lease != null && matches(lease.sessionId(),lease.roundId()) && lease.seq() > 0;
        if (validLease && lease.seq() > lastLease) {
          lastLease = lease.seq(); leaseAt = now;
        }
        if ((active != null && !validLease) || (lastLease > 0 && now - leaseAt > 5_000_000_000L)) stop(view,"lease_expired");
        else if (!validLease || lastLease == 0) phase = "waiting";
        else if (active != null) {
          if (--remaining == 0) {
            view.release();
            double heading = Math.toRadians(beforeYaw);
            double dx=position.x()-before.x(), dz=position.z()-before.z();
            double forward=-Math.sin(heading)*dx + Math.cos(heading)*dz;
            double left=Math.cos(heading)*dx + Math.sin(heading)*dz;
            double along=switch(active.key()) { case "forward" -> forward; case "back" -> -forward; case "left" -> left; case "right" -> -left; default -> 0; };
            boolean moved = along > 0.001;
            receipt = new Receipt(active.id(),active.actionSeq(),moved ? "observed" : "failed",before,position,moved ? "directional_position_changed" : "directional_position_not_observed");
            active = null; phase = "ready";
          }
        } else {
          phase = "ready";
          if (request != null && matches(request.sessionId(),request.roundId()) && request.actionSeq()==next
              && request.observedSeq()>0 && request.observedSeq()<=seq && seq-request.observedSeq()<=8
              && request.ticks()>=1 && request.ticks()<=12
              && ("forward".equals(request.key()) || "back".equals(request.key()) || "left".equals(request.key()) || "right".equals(request.key()))
              && request.id()!=null && request.id().matches("[a-zA-Z0-9_-]{1,64}") && !used.contains(request.id()) && used.size()<1024 && Double.isFinite(yaw) && view.hold(request.key())) {
            next++; active=request; before=position; beforeYaw=yaw; remaining=request.ticks(); phase="busy";
            used.add(request.id()); receipt=null;
          }
        }
      }
      return new Observation("mc-skill/playtest-live@1",sessionId,roundId,++seq,tick,phase,next,position,Double.isFinite(yaw) ? yaw : null,receipt);
    }
  }
  // ENGINE END

  static final Gson JSON = new Gson();
  static Engine engine;
  static GameView heldView;
  static boolean disabled;
  static void stop() {
    if (heldView != null) heldView.release();
    disabled = true;
  }
  static boolean tick(MinecraftClient client,String sessionId,String roundId) {
    if (disabled) return true;
    try {
      String configured = System.getenv("MC_SKILL_PLAYTEST_LIVE_SANDBOX");
      if (configured == null || !UUID.fromString(sessionId).toString().equals(sessionId)
          || !sessionId.equals(System.getenv("MC_SKILL_PLAYTEST_LIVE_SESSION"))
          || roundId == null || roundId.isBlank()) { stop(); return true; }
      Path configuredPath = Path.of(configured);
      if (!configuredPath.isAbsolute() || !configuredPath.equals(configuredPath.toRealPath())
          || !configuredPath.equals(client.runDirectory.toPath().toRealPath())) { stop(); return true; }
      Path box = configuredPath.resolve("playtest-live");
      try { Files.createDirectory(box); } catch (FileAlreadyExistsException ignored) {}
      if (!Files.isDirectory(box, NOFOLLOW_LINKS) || !box.equals(box.toRealPath())) { stop(); return true; }
      if (engine == null) { engine=new Engine(sessionId,roundId); heldView=new GameView(client); }
      if (heldView.client != client || !engine.matches(sessionId,roundId)) { stop(); return true; }

      Map<String,String> s=read(box.resolve("stop.json"));
      Stop stop=s!=null && required(s,"sessionId","roundId") ? new Stop(s.get("sessionId"),s.get("roundId")) : null;
      // Manual stop has priority even if the request and lease are also present.
      Map<String,String> l=stop!=null && engine.matches(stop.sessionId(),stop.roundId()) ? null : read(box.resolve("lease.json"));
      Lease lease=l!=null && required(l,"sessionId","roundId","seq") ? new Lease(l.get("sessionId"),l.get("roundId"),number(l,"seq")) : null;
      Map<String,String> a=stop!=null && engine.matches(stop.sessionId(),stop.roundId()) ? null : claim(box);
      long ticks=a==null ? 0 : number(a,"ticks");
      Action action=a!=null && required(a,"sessionId","roundId","id","actionSeq","observedSeq","key","ticks") && ticks>=1 && ticks<=12
        ? new Action(a.get("sessionId"),a.get("roundId"),a.get("id"),number(a,"actionSeq"),number(a,"observedSeq"),a.get("key"),(int)ticks) : null;
      Observation o=engine.turn(heldView,action,lease,stop,System.nanoTime());
      if (o != null) publish(box,o);
      if (engine.stopped) stop();
    } catch (Exception denied) { stop(); }
    return true;
  }
  static boolean required(Map<String,String> fields,String... names) {
    return fields.size() == names.length && fields.keySet().containsAll(Arrays.asList(names));
  }
  static long number(Map<String,String> fields,String key) {
    String v=fields.get(key);
    if (v==null || !v.matches("(0|[1-9][0-9]{0,14})")) return -1;
    return Long.parseLong(v);
  }
  static Map<String,String> claim(Path dir) throws IOException {
    Path request=dir.resolve("request.json");
    if (!Files.exists(request,NOFOLLOW_LINKS)) return null;
    Path privateClaim=Files.createTempFile(dir,".request-",".tmp");
    try {
      try { Files.move(request,privateClaim,ATOMIC_MOVE,REPLACE_EXISTING); }
      catch (NoSuchFileException unavailable) { return null; }
      return read(privateClaim);
    } finally { Files.deleteIfExists(privateClaim); }
  }
  static Map<String,String> read(Path file) throws IOException {
    if (!Files.exists(file,NOFOLLOW_LINKS)) return null;
    if (!Files.isRegularFile(file,NOFOLLOW_LINKS)) return null;
    try (var stream=Files.newInputStream(file,NOFOLLOW_LINKS)) {
      byte[] bytes=stream.readNBytes(1025);
      if (bytes.length>1024) return null;
      var decoder=StandardCharsets.UTF_8.newDecoder();
      String text=decoder.decode(java.nio.ByteBuffer.wrap(bytes)).toString();
      try (var r=new JsonReader(new StringReader(text))) {
        r.setStrictness(Strictness.STRICT);
        Map<String,String> out=new HashMap<>();
        r.beginObject();
        while(r.hasNext()) {
          String key=r.nextName();
          boolean numeric=key.equals("seq")||key.equals("actionSeq")||key.equals("observedSeq")||key.equals("ticks");
          if (r.peek()!=(numeric ? JsonToken.NUMBER : JsonToken.STRING) || out.containsKey(key)) return null;
          out.put(key,r.nextString());
        }
        r.endObject();
        return r.peek()==JsonToken.END_DOCUMENT ? out : null;
      }
    } catch (NoSuchFileException | EOFException | java.nio.charset.CharacterCodingException | com.google.gson.stream.MalformedJsonException | IllegalStateException malformed) {
      return null;
    }
  }
  static void publish(Path dir,Observation o) throws IOException {
    if (!dir.equals(dir.toRealPath()) || !Files.isDirectory(dir,NOFOLLOW_LINKS)) throw new IOException("mailbox changed");
    Path tmp=Files.createTempFile(dir,".observation-",".tmp");
    try {
      Files.writeString(tmp, JSON.toJson(o), StandardCharsets.UTF_8, NOFOLLOW_LINKS, StandardOpenOption.WRITE);
      Files.move(tmp,dir.resolve("observation.json"),ATOMIC_MOVE,REPLACE_EXISTING);
    } finally { Files.deleteIfExists(tmp); }
  }
  static final class GameView implements View {
    final MinecraftClient client;
    KeyBinding owned;
    Object firstWorld, firstPlayer;
    long firstWindow;
    GameView(MinecraftClient client) { this.client=client; }
    public boolean safe() {
      if (client.getServer()==null || client.player==null || client.world==null || client.currentScreen!=null
          || !client.isWindowFocused()) return false;
      var window=client.getWindow();
      if (window==null || window.getHandle()==0 || InputUtil.isKeyPressed(window,InputUtil.GLFW_KEY_ESCAPE)) return false;
      if (firstWorld==null) { firstWorld=client.world; firstPlayer=client.player; firstWindow=window.getHandle(); }
      return firstWorld==client.world && firstPlayer==client.player && firstWindow==window.getHandle();
    }
    public double yaw() { return client.player.getYaw(); }
    public Position position() { return new Position(client.player.getX(),client.player.getY(),client.player.getZ()); }
    public boolean hold(String key) {
      KeyBinding next=switch(key) {
        case "forward" -> client.options.forwardKey;
        case "back" -> client.options.backKey;
        case "left" -> client.options.leftKey;
        case "right" -> client.options.rightKey;
        default -> null;
      };
      if (owned!=null || next==null || next.isPressed()) return false;
      owned=next; owned.setPressed(true); return true;
    }
    public void release() { if (owned!=null) { owned.setPressed(false); owned=null; } }
  }
}
`;
}
