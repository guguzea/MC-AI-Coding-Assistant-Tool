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
    if (FrameLane.OPTED) FrameLane.invalidate();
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
      FrameLane.tick(box);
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
  static void publish(Path dir,Observation o) throws IOException {
    if (!dir.equals(dir.toRealPath()) || !Files.isDirectory(dir,NOFOLLOW_LINKS)) throw new IOException("mailbox changed");
    Path tmp=Files.createTempFile(dir,".observation-",".tmp");
    try {
      var observed=JSON.toJsonTree(o).getAsJsonObject();
      observed.addProperty("frameOptIn",FrameLane.ready());
      Files.writeString(tmp, JSON.toJson(observed), StandardCharsets.UTF_8, NOFOLLOW_LINKS, StandardOpenOption.WRITE);
      Files.move(tmp,dir.resolve("observation.json"),ATOMIC_MOVE,REPLACE_EXISTING);
    } finally { Files.deleteIfExists(tmp); }
  }
  static final class FrameLane {
    static final boolean OPTED = "1".equals(System.getenv("MC_SKILL_PLAYTEST_LIVE_FRAME"));
    static final long TTL_MS = 2000, CADENCE = 500_000_000L;
    static final int MAX_JPEG = 96 * 1024;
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
      final long tick, observedSeq, capturedAt;
      volatile boolean cancelled, done;
      volatile String dataBase64;
      volatile int width, height;
      Job(Request request,Engine state,long now) {
        this.request=request; session=state.sessionId; round=state.roundId; tick=state.tick; observedSeq=state.seq; capturedAt=now;
      }
    }
    static boolean seenRender;
    static Path mailbox;
    static long lastRequest, publishedAt, publishedRequestedAt, frameSeq;
    static final Set<String> accepted=new HashSet<>();
    static Job job;
    static boolean fresh(long now,long timestamp) { return timestamp>0 && timestamp<=now && now-timestamp<TTL_MS; }
    static boolean ready() {
      return OPTED && seenRender && !disabled && engine!=null && heldView!=null && freshEngine() && heldView.safe()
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
      if (job!=null) job.cancelled=true;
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
      long now=System.currentTimeMillis();
      if (!ready()) invalidate();
      else if (publishedAt>0 && (!fresh(now,publishedAt)||!fresh(now,publishedRequestedAt))) clearPublished();
    }
    static boolean mailboxAllows(Path box) throws IOException {
      if (!owned(box)) return false;
      Map<String,String> stop=read(box.resolve("stop.json"));
      if (stop!=null && required(stop,"sessionId","roundId") && engine.matches(stop.get("sessionId"),stop.get("roundId"))) return false;
      Map<String,String> lease=read(box.resolve("lease.json"));
      return lease!=null && required(lease,"sessionId","roundId","seq")
          && engine.matches(lease.get("sessionId"),lease.get("roundId")) && number(lease,"seq")>=engine.lastLease;
    }
    static Request claimFrame(Path box,long now) throws IOException {
      Path target=box.resolve("frame-request.json");
      if (!Files.exists(target,NOFOLLOW_LINKS)) return null;
      if (!Files.isRegularFile(target,NOFOLLOW_LINKS)) return null;
      Path local=Files.createTempFile(box,".frame-request-",".tmp");
      try {
        try { Files.move(target,local,ATOMIC_MOVE,REPLACE_EXISTING); }
        catch (NoSuchFileException unavailable) { return null; }
        Map<String,String> fields=read(local);
        if (fields==null || !required(fields,"sessionId","roundId","requestId","requestedAt") ||
            !engine.matches(fields.get("sessionId"),fields.get("roundId"))) return null;
        long requested=number(fields,"requestedAt");
        String id=fields.get("requestId");
        if (!fresh(now,requested) || !id.matches("[0-9a-f]{24}") || accepted.size()>=4096 || !accepted.add(id)) return null;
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
        if (job!=null) {
          if (!fresh(wall,job.capturedAt)||!fresh(wall,job.request.requestedAt)) job.cancelled=true;
          if (!job.done) return;
          Job finished=job; job=null;
          if (!finished.cancelled && finished.dataBase64!=null && engine.matches(finished.session,finished.round)
              && mailboxAllows(mailbox)) {
            publishFrame(mailbox,finished);
          }
        }
        long mono=System.nanoTime();
        if (lastRequest!=0 && mono-lastRequest<CADENCE) return;
        lastRequest=mono;
        if (!mailboxAllows(mailbox)) { invalidate(); return; }
        Request request=claimFrame(mailbox,wall);
        if (request==null) return;
        var fb=client.getFramebuffer();
        if (fb==null || fb.textureWidth<1 || fb.textureHeight<1 ||
            (long)fb.textureWidth*fb.textureHeight>4_194_304L || fb.getColorAttachment()==null) return;
        int factor=1;
        for (int n : new int[] {2,3,4,6,8}) {
          if (fb.textureWidth%n==0 && fb.textureHeight%n==0 && fb.textureWidth/n>=256 && fb.textureHeight/n>=192) factor=n;
        }
        Job pending=new Job(request,engine,wall);
        job=pending;
        try { net.minecraft.client.util.ScreenshotRecorder.takeScreenshot(fb,factor,image -> onReadback(client,pending,image)); }
        catch (RuntimeException rejected) { pending.cancelled=true; pending.done=true; }
      } catch (IOException | RuntimeException failed) { invalidate(); }
    }
    static void onReadback(MinecraftClient client, Job pending,net.minecraft.client.texture.NativeImage image) {
      boolean handedOff=false;
      try (image) {
        if (!client.isOnThread() || pending.cancelled || job!=pending || !ready() || heldView.client!=client ||
            !engine.matches(pending.session,pending.round) || !mailboxAllows(mailbox) ||
            !fresh(System.currentTimeMillis(),pending.capturedAt)||!fresh(System.currentTimeMillis(),pending.request.requestedAt)) return;
        int srcW=image.getWidth(),srcH=image.getHeight();
        if (srcW<1 || srcH<1 || (long)srcW*srcH>4_194_304L) return;
        double scale=Math.min(1.0,Math.min(512.0/srcW,384.0/srcH));
        int w=Math.max(1,(int)Math.floor(srcW*scale)),h=Math.max(1,(int)Math.floor(srcH*scale));
        int[] pixels=new int[w*h];
        for(int y=0;y<h;y++) for(int x=0;x<w;x++) pixels[y*w+x]=image.getColorArgb(x*srcW/w,y*srcH/h);
        ENCODER.execute(() -> encode(pending,pixels,w,h));
        handedOff=true;
      } catch (IOException | RuntimeException ignored) {
        pending.cancelled=true;
      } finally {
        if (!handedOff) pending.done=true;
      }
    }
    static void encode(Job pending,int[] pixels,int width,int height) {
      try {
        if (pending.cancelled) return;
        var rgb=new java.awt.image.BufferedImage(width,height,java.awt.image.BufferedImage.TYPE_INT_RGB);
        rgb.setRGB(0,0,width,height,pixels,0,width);
        var writers=javax.imageio.ImageIO.getImageWritersByFormatName("jpeg");
        if (!writers.hasNext()) return;
        var writer=writers.next();
        try {
          for(float quality : new float[] {.72f,.55f,.40f}) {
            if (pending.cancelled || !fresh(System.currentTimeMillis(),pending.capturedAt)) return;
            var out=new ByteArrayOutputStream();
            var params=writer.getDefaultWriteParam();
            params.setCompressionMode(javax.imageio.ImageWriteParam.MODE_EXPLICIT);
            params.setCompressionQuality(quality);
            try (var memory=new javax.imageio.stream.MemoryCacheImageOutputStream(out)) {
              writer.setOutput(memory);
              writer.write(null,new javax.imageio.IIOImage(rgb,null,null),params);
              memory.flush();
            }
            if (out.size()>0 && out.size()<=MAX_JPEG) {
              pending.width=width; pending.height=height; pending.dataBase64=Base64.getEncoder().encodeToString(out.toByteArray());
              return;
            }
            writer.reset();
          }
        } finally { writer.dispose(); }
      } catch (IOException | RuntimeException ignored) {
        pending.cancelled=true;
      } finally { pending.done=true; }
    }
    static void publishFrame(Path box,Job completed) throws IOException {
      if (!ready() || !owned(box) || !mailboxAllows(box)) return;
      long now=System.currentTimeMillis();
      if (!fresh(now,completed.capturedAt) || !fresh(now,completed.request.requestedAt)) return;
      Frame f=new Frame("mc-skill/playtest-live-frame@1",completed.session,completed.round,completed.request.id,
          frameSeq+1,completed.tick,completed.observedSeq,completed.capturedAt,completed.width,completed.height,
          "image/jpeg",completed.dataBase64);
      Path tmp=Files.createTempFile(box,".frame-",".tmp");
      try {
        Files.writeString(tmp,JSON.toJson(f),StandardCharsets.UTF_8,NOFOLLOW_LINKS,StandardOpenOption.WRITE);
        now=System.currentTimeMillis();
        if (!ready() || !mailboxAllows(box) || !fresh(now,completed.capturedAt) || !fresh(now,completed.request.requestedAt)) return;
        Files.move(tmp,box.resolve("frame.json"),ATOMIC_MOVE,REPLACE_EXISTING);
        frameSeq++; publishedAt=completed.capturedAt; publishedRequestedAt=completed.request.requestedAt;
      } finally { Files.deleteIfExists(tmp); }
    }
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

export function renderPlaytestLiveFrameMixin(packageName: string): string {
  return `package ${packageName};

import net.minecraft.client.MinecraftClient;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(MinecraftClient.class)
public abstract class PlaytestLiveFrameMixin {
  @Inject(method="render(Z)V", at=@At(value="INVOKE",
      target="Lnet/minecraft/client/render/GameRenderer;render(Lnet/minecraft/client/render/RenderTickCounter;Z)V",
      shift=At.Shift.AFTER), require=1)
  private void mcSkillCaptureFrame(boolean tick, CallbackInfo ci) {
    PlaytestLive.FrameLane.render((MinecraftClient)(Object)this);
  }
}
`;
}