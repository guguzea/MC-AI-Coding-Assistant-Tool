import { DEFAULT_LIVE_PROFILE, type LiveNativeProfile } from "./playtest-live-profiles.js";
import { renderFabricLive1144 } from "./playtest-live-fabric1144.js";
import { renderFabricLive1165 } from "./playtest-live-fabric1165.js";
import { renderModLoaderLive } from "./playtest-live-modloader125.js";
import { renderLegacyLive1122 } from "./playtest-live-legacy1122.js";
import { renderRiftLive113 } from "./playtest-live-rift113.js";
import { renderEarlyForgeLive } from "./playtest-live-forge-early.js";
import { useGlFrameReadback } from "./playtest-live-gl-frame.js";
import { earlyForgeGlTarget, installLegacyGlLane, modLoaderGlTarget } from "./playtest-live-legacy-gl-frame.js";
import { useLegacyLiveWireParser } from "./playtest-live-flat-wire.js";
import { remapNeoLive12111 } from "./playtest-live-neo12111.js";

export function renderPlaytestLiveJava(packageName: string, profile: LiveNativeProfile = DEFAULT_LIVE_PROFILE): string {
  if (profile.gameApi==="modloader-obf" && profile.modloaderTarget) {
    const control=renderModLoaderLive(renderPlaytestLiveJava(packageName,{...profile,gameApi:"mojmap-forge1201",framebuffer:"none"}),profile.modloaderTarget);
    return profile.framebuffer==="legacy-gl-pbo" ? installLegacyGlLane(control,renderPlaytestLiveJava(packageName),modLoaderGlTarget(profile.modloaderTarget)) : control;
  }
  if (profile.gameApi==="mcp-forge-early" && profile.earlyForge) {
    const control=renderEarlyForgeLive(renderPlaytestLiveJava(packageName,{...profile,gameApi:"mojmap-forge1201",framebuffer:"none"}),profile.earlyForge);
    return profile.framebuffer==="legacy-gl-pbo" ? installLegacyGlLane(control,renderPlaytestLiveJava(packageName),earlyForgeGlTarget(profile.earlyForge)) : control;
  }
  if (profile.gameApi==="mcp-legacy1122" || profile.gameApi==="yarn-legacy1165" || profile.gameApi==="yarn-legacy1144" || profile.gameApi==="mcp-rift113") {
    const shared=renderPlaytestLiveJava(packageName,{...profile,gameApi:"mojmap-forge1201",framebuffer:"none"});
    const control=profile.gameApi==="mcp-legacy1122" ? renderLegacyLive1122(shared) :
      profile.gameApi==="mcp-rift113" ? renderRiftLive113(shared,profile.riftTarget) :
      profile.gameApi==="yarn-legacy1144" ? renderFabricLive1144(shared) : renderFabricLive1165(shared);
    return profile.framebuffer==="legacy-gl-pbo" ? installLegacyGlLane(control,renderPlaytestLiveJava(packageName),
      profile.gameApi==="mcp-rift113"?"rift113":profile.gameApi==="yarn-legacy1165"?"yarn1165":profile.gameApi==="yarn-legacy1144"?"yarn1144":"lwjgl1122") : control;
  }
  let source = `package ${packageName};

import com.google.gson.Gson;
import com.google.gson.stream.JsonReader;
import com.google.gson.stream.JsonToken;
import com.google.gson.Strictness;
import net.minecraft.client.MinecraftClient;
import net.minecraft.client.gl.Framebuffer;
import net.minecraft.client.gl.SimpleFramebuffer;
import com.mojang.blaze3d.systems.RenderSystem;
import net.minecraft.client.option.KeyBinding;
import net.minecraft.client.util.InputUtil;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import static java.nio.file.LinkOption.NOFOLLOW_LINKS;
import static java.nio.file.StandardCopyOption.*;

public final class PlaytestLive {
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
  static final AsyncObservationLane observations = new AsyncObservationLane();
  static final boolean TRACE_TICK_IO = "1".equals(System.getenv("MC_SKILL_PLAYTEST_LIVE_FRAME_DIAGNOSTICS")) &&
      "1".equals(System.getenv("MC_SKILL_PLAYTEST_LIVE_FRAME"));
  static boolean disabled;
  static void stop() {
    if (heldView != null) heldView.release();
    disabled = true;
    if (FrameLane.OPTED) FrameLane.invalidate();
  }
  static boolean tick(MinecraftClient client,String sessionId,String roundId) {
    if (disabled) return true;
    long initial=TRACE_TICK_IO ? System.nanoTime() : 0;
    Path activeMailbox=null;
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
      activeMailbox=box;
      observations.checkHealthy();
      if (engine == null) { engine=new Engine(sessionId,roundId); heldView=new GameView(client); }
      if (heldView.client != client || !engine.matches(sessionId,roundId)) { stop(); return true; }

      long scoped=TRACE_TICK_IO ? System.nanoTime() : 0;
      Map<String,String> s=read(box.resolve("stop.json"));
      Stop stop=s!=null && required(s,"sessionId","roundId") ? new Stop(s.get("sessionId"),s.get("roundId")) : null;
      // Manual stop has priority even if the request and lease are also present.
      Lease lease=stop!=null && engine.matches(stop.sessionId(),stop.roundId()) ? null : readLease(box,engine);
      Map<String,String> a=!observations.allowsRequest() || (stop!=null && engine.matches(stop.sessionId(),stop.roundId())) ? null : claim(box);
      long ticks=a==null ? 0 : number(a,"ticks");
      Action action=a!=null && required(a,"sessionId","roundId","id","actionSeq","observedSeq","key","ticks") && ticks>=1 && ticks<=12
        ? new Action(a.get("sessionId"),a.get("roundId"),a.get("id"),number(a,"actionSeq"),number(a,"observedSeq"),a.get("key"),(int)ticks) : null;
      long inputs=TRACE_TICK_IO ? System.nanoTime() : 0;
      Observation o=engine.turn(heldView,action,lease,stop,System.nanoTime());
      long acted=TRACE_TICK_IO ? System.nanoTime() : 0;
      FrameLane.tick(box);
      long prePublish=TRACE_TICK_IO ? System.nanoTime() : 0;
      if (o != null) {
        var packet=new Snapshot(box,o,FrameLane.ready(),System.currentTimeMillis());
        if (engine.stopped) {
          stop(); // Physical client control is released before any disk operation.
          observations.revoke(packet);
          try { markRevoked(box,engine); } catch (IOException revokedWriteFailed) {
            // Keep the queued true STOP receipt. Without a marker the host still expires old samples.
            System.err.println("[MC Skill Playtest] Local revocation marker could not be written.");
          }
        } else observations.offer(packet);
      }
      if (TRACE_TICK_IO && engine.tick%4==0) {
        long done=System.nanoTime();
        System.err.println("[MC Skill Playtest] Local tick io us scope="+(scoped-initial)/1000+
            " input="+(inputs-scoped)/1000+" engine="+(acted-inputs)/1000+
            " frame="+(prePublish-acted)/1000+" observation="+(done-prePublish)/1000+" total="+(done-initial)/1000);
      }
    } catch (Exception denied) {
      stop();
      observations.abandon();
      if (activeMailbox!=null && engine!=null) {
        try { markRevoked(activeMailbox,engine); } catch (IOException revokedWriteFailed) { /* Host rejects stale snapshots instead. */ }
      }
      System.err.println("[MC Skill Playtest] Local live mailbox disabled ("+denied.getClass().getSimpleName()+").");
    }
    return true;
  }
  static boolean required(Map<String,String> fields,String... names) {
    return fields.size() == names.length && fields.keySet().containsAll(Arrays.asList(names));
  }
  static long number(Map<String,String> fields,String key) {
    String v=fields.get(key);
    if (v==null || !v.matches("(0|[1-9][0-9]{0,15})")) return -1;
    long n=Long.parseLong(v);
    return n<=9_007_199_254_740_991L ? n : -1;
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
          boolean numeric=key.equals("seq")||key.equals("actionSeq")||key.equals("observedSeq")||key.equals("ticks")||key.equals("requestedAt");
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
  // LEASE READ START
  static Lease readLease(Path box,Engine state) throws IOException {
    final String prefix="lease.v2.", suffix="."+state.roundId+".json";
    var candidates=new ArrayList<Path>();
    try (var stream=Files.newDirectoryStream(box,"lease.v2.*.json")) {
      int seen=0;
      for (Path p: stream) {
        if (++seen>64) throw new IOException("lease mailbox limit");
        String n=p.getFileName().toString();
        if (!n.startsWith(prefix)||!n.endsWith(suffix)) continue;
        if (!n.substring(prefix.length(),n.length()-suffix.length()).matches("[0-9]{16}"))
          throw new IOException("malformed lease sequence path");
        candidates.add(p);
      }
    }
    candidates.sort(Comparator.comparing(Path::toString));
    Path newest=candidates.isEmpty() ? box.resolve("lease.json") : candidates.get(candidates.size()-1);
    Map<String,String> f=read(newest);
    if (f==null || !required(f,"sessionId","roundId","seq") || !state.matches(f.get("sessionId"),f.get("roundId"))) return null;
    long nonce=number(f,"seq");
    if (nonce<=0 || (!candidates.isEmpty() && !newest.getFileName().toString().equals(
        prefix+String.format(Locale.ROOT,"%016d",nonce)+suffix))) return null;
    for(int i=0,n=candidates.size()-8;i<n;i++) {
      try { Files.deleteIfExists(candidates.get(i)); }
      catch (AccessDeniedException reading) { /* Active readers only delay cleanup, not lease delivery. */ }
    }
    return new Lease(f.get("sessionId"),f.get("roundId"),nonce);
  }
  // LEASE READ END

  // OBSERVATION PUBLISH START
  record Snapshot(Path box,Observation state,boolean frameOptIn,long observedAt) {}
  interface SnapshotSink {
    boolean publish(Snapshot packet,java.util.function.BooleanSupplier mayPublish) throws IOException;
  }
  static final class AsyncObservationLane {
    final SnapshotSink sink;
    AsyncObservationLane() { this(new ObservationLane()::publish); }
    AsyncObservationLane(SnapshotSink sink) { this.sink=sink; }
    final java.util.concurrent.ExecutorService writer =
        java.util.concurrent.Executors.newSingleThreadExecutor(r -> {
          var t=new Thread(r,"mc-skill-live-observation"); t.setDaemon(true); return t;
        });
    Snapshot ordinary, receipt, stopped;
    long requiredAction, writtenAction;
    volatile long writtenSeq;
    volatile IOException failure;
    volatile boolean revoked;
    boolean scheduled;
    void checkHealthy() throws IOException { if (failure!=null) throw failure; }
    synchronized boolean allowsRequest() { return !revoked && writtenAction>=requiredAction; }
    synchronized void offer(Snapshot update) {
      Observation o=update.state();
      if (o.receipt()!=null && o.receipt().actionSeq()>requiredAction) {
        requiredAction=o.receipt().actionSeq();
        ordinary=null; // Never publish an older normal sample after this terminal packet.
        receipt=update; // A new action cannot be claimed until this exact terminal receipt is durable.
      } else if (!revoked) ordinary=update;
      schedule();
    }
    synchronized void revoke(Snapshot update) {
      revoked=true;
      ordinary=null;
      if (update.state().receipt()!=null && update.state().receipt().actionSeq()>requiredAction) {
        requiredAction=update.state().receipt().actionSeq();
        // A cancelling STOP already contains the exact terminal receipt.
      }
      stopped=update;
      schedule();
    }
    synchronized void abandon() { revoked=true; ordinary=null; receipt=null; stopped=null; }
    private void schedule() {
      if (!scheduled && failure==null) { scheduled=true; writer.execute(this::drain); }
    }
    record Work(Snapshot value,boolean mandatory) {}
    private synchronized Work next() {
      if (receipt!=null) { var p=receipt; receipt=null; return new Work(p,true); }
      if (stopped!=null) { var p=stopped; stopped=null; return new Work(p,true); }
      if (!revoked && ordinary!=null) { var p=ordinary; ordinary=null; return new Work(p,false); }
      scheduled=false;
      return null;
    }
    void drain() {
      try {
        for (;;) {
          Work task=next();
          if (task==null) return;
          Snapshot p=task.value();
          boolean terminalSnapshot=task.mandatory();
          if (revoked && !terminalSnapshot) continue;
          if (sink.publish(p,()->terminalSnapshot||!revoked)) {
            synchronized(this) {
              writtenSeq=p.state().seq();
              if (p.state().receipt()!=null) writtenAction=Math.max(writtenAction,p.state().receipt().actionSeq());
            }
          }
        }
      } catch (IOException | RuntimeException failed) {
        synchronized(this) {
          failure=new IOException("background observation publication failed",failed);
          revoked=true; ordinary=null; receipt=null; stopped=null; scheduled=false;
        }
      }
    }
  }
  static void markRevoked(Path box,Engine state) throws IOException {
    if (!box.equals(box.toRealPath()) || !Files.isDirectory(box,NOFOLLOW_LINKS)) throw new IOException("mailbox changed");
    Path target=box.resolve("revoked.v2."+state.roundId+".json");
    if (Files.isRegularFile(target,NOFOLLOW_LINKS)) return;
    Path tmp=Files.createTempFile(box,".revoked-",".tmp");
    try {
      Files.writeString(tmp,JSON.toJson(Map.of("sessionId",state.sessionId,"roundId",state.roundId)),
          StandardCharsets.UTF_8,NOFOLLOW_LINKS,StandardOpenOption.WRITE);
      Files.move(tmp,target,ATOMIC_MOVE);
    } finally { Files.deleteIfExists(tmp); }
  }
  static final class ObservationLane {
    static final int KEEP = 16, LIMIT = 48;
    static final String SNAP_NAME = "observation[.]v2[.][0-9]{16}[.][a-f0-9-]{36}[.]json";
    Path mailbox;
    long ordinal;
    final ArrayList<Path> recent = new ArrayList<>();
    void initialize(Path dir) throws IOException {
      if (!dir.equals(dir.toRealPath()) || !Files.isDirectory(dir,NOFOLLOW_LINKS)) throw new IOException("mailbox changed");
      if (mailbox!=null) {
        if (!mailbox.equals(dir)) throw new IOException("mailbox changed");
        return;
      }
      try (var listing=Files.newDirectoryStream(dir,"observation.v2.*.json")) {
        for (Path path: listing) {
          String name=path.getFileName().toString();
          if (!name.matches(SNAP_NAME)) continue;
          if (recent.size()>=LIMIT || !Files.isRegularFile(path,NOFOLLOW_LINKS) || !path.equals(path.toRealPath()))
            throw new IOException("invalid observation snapshot history");
          recent.add(path);
          ordinal=Math.max(ordinal,Long.parseLong(name.split("[.]")[2]));
        }
      }
      recent.sort(Comparator.comparing(Path::toString));
      mailbox=dir;
    }
    void prune() throws IOException {
      // Keep the newest KEEP snapshots even if an older open Windows reader blocks deletion.
      for (int i=0, old=recent.size()-KEEP; i<old;) {
        Path p=recent.get(i);
        try { Files.deleteIfExists(p); recent.remove(i); old--; }
        catch (AccessDeniedException reading) { i++; } // Only cleanup can race readers now.
      }
      if (recent.size()>=LIMIT) throw new IOException("observation retention limit");
    }
    boolean publish(Snapshot packet,java.util.function.BooleanSupplier mayPublish) throws IOException {
      Path dir=packet.box();
      Observation observedState=packet.state();
      initialize(dir);
      if (recent.size()>=LIMIT-1) prune();
      if (ordinal>=9_007_199_254_740_991L) throw new IOException("observation ordinal overflow");
      String name=String.format(Locale.ROOT,"observation.v2.%016d.%s.json",++ordinal,observedState.roundId());
      Path target=dir.resolve(name);
      if (Files.exists(target,NOFOLLOW_LINKS)) throw new IOException("observation snapshot already exists");
      Path tmp=Files.createTempFile(dir,".observation-",".tmp");
      try {
        var observed=JSON.toJsonTree(observedState).getAsJsonObject();
        observed.addProperty("frameOptIn",packet.frameOptIn());
        observed.addProperty("leaseProtocol","immutable-v2");
        observed.addProperty("observationProtocol","bounded-worker-v2");
        observed.addProperty("observedAt",packet.observedAt());
        Files.writeString(tmp,JSON.toJson(observed),StandardCharsets.UTF_8,NOFOLLOW_LINKS,StandardOpenOption.WRITE);
        // Distinct paths: never replace a name the Node reader might already have open.
        if (!mayPublish.getAsBoolean()) return false;
        Files.move(tmp,target,ATOMIC_MOVE);
        recent.add(target);
        prune();
        return true;
      } finally { Files.deleteIfExists(tmp); }
    }
  }
  // OBSERVATION PUBLISH END
  public static void renderOptInFrame(MinecraftClient client) { FrameLane.render(client); }

  private static final class FrameLane {
    static final boolean OPTED = "1".equals(System.getenv("MC_SKILL_PLAYTEST_LIVE_FRAME"));
    static final boolean TRACE = OPTED && "1".equals(System.getenv("MC_SKILL_PLAYTEST_LIVE_FRAME_DIAGNOSTICS"));
    static void trace(String stage) {
      if (TRACE) System.err.println("[MC Skill Playtest] Local frame phase="+stage+" wallMs="+System.currentTimeMillis());
    }
    static void trace(Job job,String stage) {
      if (TRACE) trace(stage+" gpuToNowMs="+Math.max(0,(System.nanoTime()-job.monotonicStart)/1_000_000L));
    }
    static final long TTL_MS = 2000, CADENCE = 500_000_000L;
    static final int MAX_JPEG = 96 * 1024;
    // Explicit lower-pixel preview preset; never extends cadence, scope, lease or TTL.
    static final boolean FAST = OPTED && "1".equals(System.getenv("MC_SKILL_PLAYTEST_LIVE_FRAME_FAST"));
    static double captureScale(int w,int h) {
      if(w<=0 || h<=0) throw new IllegalArgumentException("invalid framebuffer extent");
      return Math.min(1.0,Math.min((FAST?384.0:512.0)/w,(FAST?288.0:384.0)/h));
    }
    static final java.util.concurrent.ExecutorService ENCODER = java.util.concurrent.Executors.newSingleThreadExecutor(r -> {
      Thread t = new Thread(r,"mc-skill-live-frame-encoder");
      t.setDaemon(true);
      return t;
    });
    record Request(String id,long requestedAt) {}
    record Frame(String schema,String sessionId,String roundId,String requestId,long frameSeq,long tick,long observedSeq,
                 long capturedAt,int width,int height,String mimeType,String dataBase64) {}
    static final class Job {
      final Request request;
      final String session, round;
      final long tick, observedSeq, capturedAt, plannedFrameSeq;
      final Path box;
      final long monotonicStart=System.nanoTime();
      volatile boolean cancelled, done;
      volatile Path draft;
      Job(Request request,Engine state,long now,Path box,long plannedFrameSeq) {
        this.request=request; session=state.sessionId; round=state.roundId; tick=state.tick; observedSeq=state.seq; capturedAt=now;
        this.box=box; this.plannedFrameSeq=plannedFrameSeq;
      }
    }
    static boolean seenRender, warmQueued;
    static volatile boolean encoderReady;
    static Path mailbox;
    static long lastRequest, publishedAt, publishedRequestedAt, frameSeq;
    static final Set<String> accepted=new HashSet<>();
    static Job job;
    static boolean fresh(long now,long timestamp) { return timestamp>0 && timestamp<=now && now-timestamp<TTL_MS; }
    static boolean ready() {
      return OPTED && encoderReady && seenRender && !disabled && engine!=null && heldView!=null && freshEngine() && heldView.safe()
          && heldView.client.getOverlay()==null && heldView.client.isInSingleplayer() && heldView.client.getServer()!=null
          && !heldView.client.getServer().isRemote();
    }
    static boolean freshEngine() {
      return !engine.stopped && engine.lastLease>0 && System.nanoTime()-engine.leaseAt<5_000_000_000L
          && ("ready".equals(engine.phase) || "busy".equals(engine.phase));
    }
    static boolean owned(Path box) throws IOException {
      return box!=null && Files.isDirectory(box,NOFOLLOW_LINKS) && box.equals(box.toRealPath());
    }
    static void invalidate() {
      if (job!=null) {
        job.cancelled=true;
        if (job.done && discardDraft(job)) job=null;
      }
      clearPublished();
    }
    static void clearPublished() {
      if (publishedAt==0) return;
      try {
        if (!owned(mailbox)) return;
        Files.deleteIfExists(mailbox.resolve("frame.json"));
        publishedAt=0; publishedRequestedAt=0;
      } catch (IOException ignored) {}
    }
    static void tick(Path box) throws IOException {
      if (!OPTED) return;
      if (mailbox==null) {
        mailbox=box;
        if (owned(box)) Files.deleteIfExists(box.resolve("frame.json"));
      }
      if (!warmQueued && !disabled && heldView!=null && heldView.safe() && owned(box)
          && heldView.client.isInSingleplayer() && heldView.client.getOverlay()==null
          && heldView.client.getServer()!=null && !heldView.client.getServer().isRemote()) {
        // This never reads the game framebuffer. Initialize the local JPEG codec once on its own
        // bounded worker before advertising that a real request can fit within the 2s frame budget.
        warmQueued=true;
        ENCODER.execute(FrameLane::warmEncoder);
      }
      long now=System.currentTimeMillis();
      if (!ready()) invalidate();
      else {
        if (publishedAt>0 && (!fresh(now,publishedAt)||!fresh(now,publishedRequestedAt))) clearPublished();
        drainFinished();
      }
    }
    static boolean mailboxAllows(Path box) throws IOException {
      if (!owned(box)) return false;
      Map<String,String> stop=read(box.resolve("stop.json"));
      if (stop!=null && required(stop,"sessionId","roundId") && engine.matches(stop.get("sessionId"),stop.get("roundId"))) return false;
      Lease lease=readLease(box,engine);
      return lease!=null && lease.seq()>=engine.lastLease;
    }
    static Request claimFrame(Path box,java.util.function.LongSupplier clock) throws IOException {
      Path target=box.resolve("frame-request.json");
      if (!Files.exists(target,NOFOLLOW_LINKS)) return null;
      if (!Files.isRegularFile(target,NOFOLLOW_LINKS)) return null;
      Path local=Files.createTempFile(box,".frame-request-",".tmp");
      try {
        try { Files.move(target,local,ATOMIC_MOVE,REPLACE_EXISTING); }
        catch (NoSuchFileException unavailable) { return null; }
        trace("request_claimed");
        Map<String,String> fields=read(local);
        if (fields==null || !required(fields,"sessionId","roundId","requestId","requestedAt") ||
            !engine.matches(fields.get("sessionId"),fields.get("roundId"))) { trace("request_scope_or_schema"); return null; }
        // Compare only after the file is claimed/read. A Node request may arrive after this render call began.
        long now=clock.getAsLong(), requested=number(fields,"requestedAt");
        String id=fields.get("requestId");
        if (!fresh(now,requested)) { trace("request_time_invalid"); return null; }
        if (!id.matches("[0-9a-f]{24}") || accepted.size()>=4096 || !accepted.add(id)) { trace("request_duplicate_or_limit"); return null; }
        trace("request_accepted queueWaitMs="+(now-requested));
        return new Request(id,requested);
      } finally { Files.deleteIfExists(local); }
    }
    static void render(MinecraftClient client) {
      if (!OPTED) return;
      seenRender=true;
      if (mailbox==null) return;
      try {
        long wall=System.currentTimeMillis();
        if (!ready() || heldView.client!=client) { invalidate(); return; }
        if (publishedAt>0 && (!fresh(wall,publishedAt)||!fresh(wall,publishedRequestedAt))) {
          clearPublished();
        }
        drainFinished();
        if (job!=null) return;
        long mono=System.nanoTime();
        if (lastRequest!=0 && mono-lastRequest<CADENCE) return;
        if (!Files.exists(mailbox.resolve("frame-request.json"),NOFOLLOW_LINKS)) return;
        if (!mailboxAllows(mailbox)) { invalidate(); return; }
        Request request=claimFrame(mailbox,System::currentTimeMillis);
        if (request==null) return;
        var fb=client.getFramebuffer();
        if (fb==null || fb.textureWidth<1 || fb.textureHeight<1 ||
            (long)fb.textureWidth*fb.textureHeight>4_194_304L || fb.getColorAttachment()==null) {
          trace(fb==null ? "framebuffer_missing" : "framebuffer_unusable_"+fb.textureWidth+"x"+fb.textureHeight);
          return;
        }
        long captureStarted=System.currentTimeMillis();
        if (!fresh(captureStarted,request.requestedAt)) { trace("late_before_readback"); return; }
        Job pending=new Job(request,engine,captureStarted,mailbox,frameSeq+1);
        job=pending;
        try {
          queueSmallFrame(client,fb,pending);
          // Only a queued GPU operation consumes cadence, never an idle/rejected/wrong-round request.
          lastRequest=System.nanoTime();
        } catch (RuntimeException rejected) { trace("gpu_rejected_"+rejected.getClass().getSimpleName()); pending.cancelled=true; pending.done=true; }
      } catch (IOException | RuntimeException failed) { trace("render_error_"+failed.getClass().getSimpleName()); invalidate(); }
    }
    static void queueSmallFrame(MinecraftClient client,Framebuffer source,Job pending) {
      double scale=captureScale(source.textureWidth,source.textureHeight);
      int width=Math.max(1,(int)Math.floor(source.textureWidth*scale));
      int height=Math.max(1,(int)Math.floor(source.textureHeight*scale));
      if (scale==1.0) {
        trace(pending,"gpu_queue_"+width+"x"+height);
        net.minecraft.client.util.ScreenshotRecorder.takeScreenshot(source,1,image -> onReadback(client,pending,image));
        return;
      }
      var small=new SimpleFramebuffer("MC Skill local frame",width,height,false);
      var released=new java.util.concurrent.atomic.AtomicBoolean();
      Runnable cleanup=()->{if (released.compareAndSet(false,true)) small.delete();};
      try {
        RenderSystem.getDevice().createCommandEncoder().clearColorTexture(small.getColorAttachment(),0xff000000);
        source.drawBlit(small.getColorAttachmentView());
        trace(pending,"gpu_queue_"+width+"x"+height);
        net.minecraft.client.util.ScreenshotRecorder.takeScreenshot(small,1,image -> {
          try { onReadback(client,pending,image); } finally { cleanup.run(); }
        });
      } catch (RuntimeException | Error failed) { cleanup.run(); throw failed; }
    }
    static void onReadback(MinecraftClient client, Job pending,net.minecraft.client.texture.NativeImage image) {
      boolean handedOff=false;
      try (image) {
        trace(pending,"readback_callback");
        if (!client.isOnThread()) { trace(pending,"readback_wrong_thread"); return; }
        if (!fresh(System.currentTimeMillis(),pending.capturedAt)||!fresh(System.currentTimeMillis(),pending.request.requestedAt)) {
          trace(pending,"readback_stale"); return;
        }
        if (pending.cancelled || job!=pending || !ready() || heldView.client!=client ||
            !engine.matches(pending.session,pending.round)) { trace(pending,"readback_scope_revoked"); return; }
        if (!mailboxAllows(mailbox)) { trace(pending,"readback_lease_or_stop"); return; }
        int srcW=image.getWidth(),srcH=image.getHeight();
        if (srcW<1 || srcH<1 || (long)srcW*srcH>4_194_304L) { trace("readback_unusable"); return; }
        double scale=captureScale(srcW,srcH);
        int w=Math.max(1,(int)Math.floor(srcW*scale)),h=Math.max(1,(int)Math.floor(srcH*scale));
        int[] pixels=new int[w*h];
        for(int y=0;y<h;y++) for(int x=0;x<w;x++) pixels[y*w+x]=image.getColorArgb(x*srcW/w,y*srcH/h);
        trace("encode_queued");
        ENCODER.execute(() -> encode(pending,pixels,w,h));
        handedOff=true;
      } catch (IOException | RuntimeException ignored) {
        trace("readback_error_"+ignored.getClass().getSimpleName());
        pending.cancelled=true;
      } finally {
        if (!handedOff) pending.done=true;
      }
    }
    static void warmEncoder() {
      trace("encoder_warm_start");
      try {
        var dummy=new java.awt.image.BufferedImage(1,1,java.awt.image.BufferedImage.TYPE_INT_RGB);
        var writers=javax.imageio.ImageIO.getImageWritersByFormatName("jpeg");
        if (!writers.hasNext()) { trace("encoder_warm_writer_missing"); return; }
        var writer=writers.next();
        try {
          var out=new ByteArrayOutputStream(256);
          writeJpeg(writer,dummy,.72f,out);
          if (out.size()>0 && out.size()<=MAX_JPEG) {
            encoderReady=true;
            trace("encoder_warm_ready");
          } else trace("encoder_warm_output_invalid");
        } finally { writer.dispose(); }
      } catch(IOException | RuntimeException | LinkageError failed) {
        trace("encoder_warm_error_"+failed.getClass().getSimpleName());
        // Keep frames unavailable. Movement, safety checks, and the stop lane remain independent.
      }
    }
    static void writeJpeg(javax.imageio.ImageWriter writer, java.awt.image.BufferedImage rgb,
                          float quality, ByteArrayOutputStream out) throws IOException {
      var params=writer.getDefaultWriteParam();
      params.setCompressionMode(javax.imageio.ImageWriteParam.MODE_EXPLICIT);
      params.setCompressionQuality(quality);
      try (var memory=new javax.imageio.stream.MemoryCacheImageOutputStream(out)) {
        writer.setOutput(memory);
        writer.write(null,new javax.imageio.IIOImage(rgb,null,null),params);
        memory.flush();
      }
    }
    static void encode(Job pending,int[] pixels,int width,int height) {
      try {
        trace(pending,"encode_worker_entered");
        if (pending.cancelled || !withinFrameBudget(pending)) { trace(pending,"encode_expired_on_entry"); return; }
        var rgb=new java.awt.image.BufferedImage(width,height,java.awt.image.BufferedImage.TYPE_INT_RGB);
        rgb.setRGB(0,0,width,height,pixels,0,width);
        var writers=javax.imageio.ImageIO.getImageWritersByFormatName("jpeg");
        if (!writers.hasNext()) { trace("encode_writer_missing"); return; }
        var writer=writers.next();
        try {
          for(float quality : new float[] {.72f,.55f,.40f}) {
            if (pending.cancelled || !withinFrameBudget(pending)) { trace(pending,"encode_expired"); return; }
            var out=new ByteArrayOutputStream();
            writeJpeg(writer,rgb,quality,out);
            if (out.size()>0 && out.size()<=MAX_JPEG) {
              trace(pending,"encode_ok");
              stageDraft(pending,width,height,Base64.getEncoder().encodeToString(out.toByteArray()));
              return;
            }
            writer.reset();
          }
        } finally { writer.dispose(); }
      } catch (IOException | RuntimeException ignored) {
        trace("encode_error_"+ignored.getClass().getSimpleName());
        pending.cancelled=true;
      } finally {
        if (pending.cancelled) discardDraft(pending);
        pending.done=true;
      }
    }
    static boolean withinFrameBudget(Job p) {
      long now=System.currentTimeMillis();
      return fresh(now,p.capturedAt) && fresh(now,p.request.requestedAt);
    }
    static void stageDraft(Job p,int width,int height,String data) throws IOException {
      if (p.cancelled || !withinFrameBudget(p) || !owned(p.box)) { trace(p,"draft_revoked_or_late"); return; }
      var envelope=new Frame("mc-skill/playtest-live-frame@1",p.session,p.round,p.request.id,
          p.plannedFrameSeq,p.tick,p.observedSeq,p.capturedAt,width,height,"image/jpeg",data);
      byte[] encoded=JSON.toJson(envelope).getBytes(StandardCharsets.UTF_8);
      if (encoded.length==0 || encoded.length>4*((MAX_JPEG+2)/3)+2048) throw new IOException("frame draft bound");
      p.draft=Files.createTempFile(p.box,".frame-",".tmp");
      Files.write(p.draft,encoded,NOFOLLOW_LINKS,StandardOpenOption.WRITE);
      trace(p,"draft_written");
      if (p.cancelled || !withinFrameBudget(p)) { p.cancelled=true; trace(p,"draft_expired"); }
    }
    static boolean discardDraft(Job p) {
      Path tmp=p.draft;
      if (tmp==null) return true;
      try {
        if (!owned(p.box) || !p.box.equals(tmp.getParent())) return false;
        Files.deleteIfExists(tmp);
        p.draft=null;
        return true;
      } catch (IOException deferred) { return false; }
    }
    static void drainFinished() {
      Job completed=job;
      if (completed==null) return;
      if (!withinFrameBudget(completed)) completed.cancelled=true;
      if (!completed.done) return;
      try {
        if (!completed.cancelled && completed.draft!=null) publishFrame(completed);
        else trace(completed,"job_dropped");
      } catch (IOException | RuntimeException failed) {
        completed.cancelled=true;
        trace(completed,"publish_error_"+failed.getClass().getSimpleName());
      } finally {
        completed.cancelled=true; // A rejected final handoff is never tried again after regaining focus.
        if (discardDraft(completed)) job=null;
      }
    }
    static void publishFrame(Job completed) throws IOException {
      trace(completed,"publish_check");
      Path box=completed.box, tmp=completed.draft;
      if (!ready() || !box.equals(mailbox) || !engine.matches(completed.session,completed.round) ||
          completed.plannedFrameSeq!=frameSeq+1 || !owned(box) || !mailboxAllows(box)) {
        trace(completed,"publish_scope_revoked"); return;
      }
      if (tmp==null || !box.equals(tmp.getParent()) || !Files.isRegularFile(tmp,NOFOLLOW_LINKS)) return;
      if (!withinFrameBudget(completed)) { trace(completed,"publish_stale"); return; }
      // Only the verified client thread can make the complete draft visible as frame.json.
      trace(completed,"publish_rename");
      Files.move(tmp,box.resolve("frame.json"),ATOMIC_MOVE,REPLACE_EXISTING);
      completed.draft=null;
      frameSeq=completed.plannedFrameSeq; publishedAt=completed.capturedAt; publishedRequestedAt=completed.request.requestedAt;
      trace(completed,"published");
    }
  }
  static final class GameView implements View {
    final MinecraftClient client;
    KeyBinding owned;
    Object firstWorld, firstPlayer;
    long firstWindow;
    GameView(MinecraftClient client) { this.client=client; }
    public boolean safe() {
      if (client.getServer()==null || client.getServer().isRemote() || client.player==null || client.world==null || client.currentScreen!=null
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
  if (profile.legacyGson) source=useLegacyLiveWireParser(source);
  if (profile.yarnLegacyKeys) for (const [modern,old] of [
    ["forwardKey","keyForward"],["backKey","keyBack"],["leftKey","keyLeft"],["rightKey","keyRight"],
  ]) {
    const symbol="client.options."+modern;
    if (!source.includes(symbol)) throw new Error("Missing 1.17.1 Yarn key binding source: "+modern);
    source=source.replace(symbol,"client.options."+old);
  }
  const mojmap=profile.gameApi!=="yarn";
  if (mojmap) {
    source=remapNeoLive12111(source,profile.mojmapRevision);
    if (profile.neoTextureReadback) {
      for (const [from,to] of [
        ["getColorTextureView()","getColorTexture()"],
        ["takeScreenshot(source,1,","takeScreenshot(source,"],
        ["takeScreenshot(small,1,","takeScreenshot(small,"],
      ]) {
        if (!source.includes(from)) throw new Error("Missing exact 1.21.5 texture readback adapter seam: "+from);
        source=source.replaceAll(from,to);
      }
    }
    if (profile.glfw==="handle") source=source
      .replaceAll("window.handle()","window.getWindow()")
      .replace("InputConstants.isKeyDown(window,","InputConstants.isKeyDown(window.getWindow(),");
  } else if (profile.glfw==="handle") {
    source=source.replace("InputUtil.isKeyPressed(window,","InputUtil.isKeyPressed(window.getHandle(),");
  }
  if (profile.framebuffer==="none") {
    const start=source.indexOf("  private static final class FrameLane");
    const end=source.indexOf("  static final class GameView",start);
    if(start<0||end<=start) throw new Error("Missing near-live renderer boundaries");
    const client=mojmap ? "Minecraft" : "MinecraftClient";
    source=source.slice(0,start)+'  private static final class FrameLane { static final boolean OPTED=false; static boolean ready(){return false;} static void render('+client+' c){} static void invalidate(){} static void tick(Path box){} }\n'+source.slice(end);
    source=source.replace("import net.minecraft.client.gl.Framebuffer;\n","").replace("import net.minecraft.client.gl.SimpleFramebuffer;\n","").replace("import com.mojang.blaze3d.systems.RenderSystem;\n","")
      .replace("import com.mojang.blaze3d.pipeline.RenderTarget;\n","").replace("import com.mojang.blaze3d.pipeline.TextureTarget;\n","");
  }
  return profile.framebuffer==="yarn-gl-pbo" || profile.framebuffer==="mojmap-gl-pbo" ? useGlFrameReadback(source,mojmap) : source;
}

export function renderPlaytestLiveFrameMixin(packageName: string, yarnGlPbo=false): string {
  return `package ${packageName}.mixin;

import net.minecraft.client.MinecraftClient;
import ${packageName}.PlaytestLive;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(MinecraftClient.class)
public abstract class PlaytestLiveFrameMixin {
  @Inject(method="render(Z)V", at=@At(value="INVOKE",
      target="${yarnGlPbo ? "Lnet/minecraft/client/gl/Framebuffer;draw(II)V" : "Lnet/minecraft/client/render/GameRenderer;render(Lnet/minecraft/client/render/RenderTickCounter;Z)V"}",
      shift=At.Shift.AFTER), require=1)
  private void mcSkillCaptureFrame(boolean tick, CallbackInfo ci) {
    PlaytestLive.renderOptInFrame((MinecraftClient)(Object)this);
  }
}
`;
}