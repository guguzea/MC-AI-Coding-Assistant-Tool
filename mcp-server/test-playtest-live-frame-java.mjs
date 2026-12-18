import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import assert from "node:assert/strict";
import { findJavacs, pickJavac } from "./scripts/_lib/find-javac.mjs";
import { renderPlaytestLiveJava } from "./dist/generators/playtest-live-client.js";
const body = String.raw`import java.io.*;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import static java.nio.file.LinkOption.NOFOLLOW_LINKS;
import static java.nio.file.StandardCopyOption.*;
class Replay {
  // Deterministic product clock for generated frame TTL/cadence. Real worker waits below
  // still use the system clock; this no-game replay is not a latency benchmark.
  static class FixtureClock {
    static volatile long wall=100_000L, mono=10_000_000_000L;
    static long currentTimeMillis(){return wall;}
    static long nanoTime(){return mono;}
    static void advanceMillis(long ms){wall+=ms;mono+=ms*1_000_000L;}
  }
  static boolean disabled;
  static GameView heldView = new GameView();
  static Engine engine = new Engine();
  static final JSON JSON = new JSON();
  static class JSON {String toJson(FrameLane.Frame f){return f.dataBase64();}}
  record Lease(String sessionId,String roundId,long seq) {}
  static class Engine {
    String sessionId="s", roundId="r", phase="ready";
    long tick=9,seq=7,lastLease=1_800_000_000_000_000L,leaseAt=FixtureClock.nanoTime();
    boolean stopped;
    boolean matches(String s,String r){return sessionId.equals(s)&&roundId.equals(r);}
  }
  static class GameView {
    boolean good=true;
    MinecraftClient client=new MinecraftClient();
    boolean safe(){return good;}
  }
  static class MinecraftClient {
    final Framebuffer fb=new Framebuffer();
    boolean isInSingleplayer(){return true;}
    boolean isOnThread(){return true;}
    Object getOverlay(){return null;}
    Server getServer(){return new Server();}
    Framebuffer getFramebuffer(){return fb;}
  }
  static class Server {boolean isRemote(){return false;}}
  static class Framebuffer {
    int textureWidth=1280,textureHeight=720;
    static int blits;
    boolean usable=true; Object getColorAttachment(){return usable?this:null;}
    Object getColorAttachmentView(){return this;}
    void drawBlit(Object target){check(target instanceof SimpleFramebuffer,"blit target outside private resize buffer");blits++;}
  }
  static class SimpleFramebuffer extends Framebuffer {
    static int deleted;
    SimpleFramebuffer(String n,int w,int h,boolean depth){check(!depth,"unneeded depth allocation");textureWidth=w;textureHeight=h;}
    void delete(){deleted++;}
  }
  static class RenderSystem {static RenderSystem getDevice(){return new RenderSystem();} RenderSystem createCommandEncoder(){return this;}
    void clearColorTexture(Object target,int color){check(target instanceof SimpleFramebuffer && color==0xff000000,"cleared an unrelated target");}}
  static class net {static class minecraft {static class client {
    static class texture {
      static class NativeImage implements AutoCloseable {
        boolean closed; final int w,h; NativeImage(int w,int h){this.w=w;this.h=h;}
        int getWidth(){return w;}
        int getHeight(){return h;}
        int getColorArgb(int x,int y){return 0xff000000|(x%256<<16)|(y%256<<8)|0x40;}
        public void close(){closed=true;}
      }
    }
    static class util {
      static class ScreenshotRecorder {
        static java.util.function.Consumer<texture.NativeImage> pending;
        static int calls,w,h;
        static void takeScreenshot(Framebuffer fb,int n,java.util.function.Consumer<texture.NativeImage> callback) {
          if(pending!=null) throw new AssertionError("duplicate GPU request");
          check(n==1,"capture must not copy full source before CPU resize");w=fb.textureWidth;h=fb.textureHeight;pending=callback;calls++;
        }
        static texture.NativeImage complete(){
          var image=new texture.NativeImage(w,h); var cb=pending; pending=null; cb.accept(image); return image;
        }
      }
    }
  }}}
  static Map<String,String> read(Path p) throws IOException {
    if(!Files.isRegularFile(p,NOFOLLOW_LINKS)) return null;
    Map<String,String> out=new HashMap<>();
    for(String line:Files.readAllLines(p)){
      String[] pair=line.split("=",2); if(pair.length!=2)return null;
      out.put(pair[0],pair[1]);
    }
    return out;
  }
@@NUMBER@@
@@LEASE@@
  static boolean required(Map<String,String> m,String... keys){return m.size()==keys.length&&m.keySet().containsAll(List.of(keys));}
  static void check(boolean ok,String why){if(!ok)throw new AssertionError(why);}
  static void request(Path box,String id,long at) throws IOException {
    Files.writeString(box.resolve("frame-request.json"),"sessionId=s\nroundId=r\nrequestId="+id+"\nrequestedAt="+at+"\n");
  }
  static void lease(Path box) throws IOException {Files.writeString(box.resolve("lease.json"),"sessionId=s\nroundId=r\nseq=1800000000000000\n");}
  static void settled() throws InterruptedException {
    long deadline=System.nanoTime()+5_000_000_000L;
    while(!FrameLane.job.done && System.nanoTime()<deadline) Thread.sleep(5);
    check(FrameLane.job.done,"encoder did not finish");
  }
  public static void main(String[] args) throws Exception {
    Path box=Files.createDirectory(Path.of("mailbox").toAbsolutePath().normalize());
    check(number(Map.of("seq","1800000000000000"),"seq")==1_800_000_000_000_000L,"watch lease rejected");
    check(number(Map.of("seq","9007199254740992"),"seq")==-1,"unsafe JS integer accepted");
    lease(box); MinecraftClient c=heldView.client;
    var gate=new java.util.concurrent.CountDownLatch(1);
    FrameLane.ENCODER.execute(()->{try {gate.await();}catch(InterruptedException e){Thread.currentThread().interrupt();}});
    heldView.good=false; FrameLane.tick(box);
    check(!FrameLane.warmQueued,"unsafe world must not prewarm the encoder");
    heldView.good=true; FrameLane.tick(box); FrameLane.tick(box); FrameLane.render(c);
    check(FrameLane.warmQueued && !FrameLane.encoderReady && !FrameLane.ready(),"cold worker must not make the frame lane ready");
    check(!Files.exists(box.resolve("frame.json")) && net.minecraft.client.util.ScreenshotRecorder.calls==0,"invented a frame while warming");
    heldView.good=false; gate.countDown();
    long warmDeadline=System.nanoTime()+5_000_000_000L;
    while(!FrameLane.encoderReady && System.nanoTime()<warmDeadline) Thread.sleep(5);
    check(FrameLane.encoderReady && !FrameLane.ready() && !Files.exists(box.resolve("frame.json")),"encoder warmup resurrected frame scope or did not finish");
    try(var files=Files.list(box)){check(net.minecraft.client.util.ScreenshotRecorder.calls==0 && files.count()==1,"warmup read the game or wrote an artifact");}
    heldView.good=true;
    engine.leaseAt=FixtureClock.nanoTime();
    String one="100000000000000000000001", two="100000000000000000000002";
    // The writer may publish after render began; sample time only after the request is taken from disk.
    long renderEntry=10_000;
    request(box,"200000000000000000000001",renderEntry+1);
    check(FrameLane.claimFrame(box,()->renderEntry+1)!=null,"fresh request after render entry was discarded");
    request(box,"200000000000000000000002",renderEntry+2);
    check(FrameLane.claimFrame(box,()->renderEntry+1)==null,"truly future timestamp was accepted");
    request(box,"200000000000000000000003",renderEntry-2000);
    check(FrameLane.claimFrame(box,()->renderEntry+1)==null,"late request was accepted");
    FrameLane.render(c);
    check(FrameLane.lastRequest==0,"idle render consumed the capture cooldown");
    Files.writeString(box.resolve("frame-request.json"),"sessionId=s\nroundId=wrong\nrequestId=300000000000000000000001\nrequestedAt="+FixtureClock.currentTimeMillis()+"\n");
    FrameLane.render(c); check(FrameLane.lastRequest==0,"wrong round consumed cadence");
    c.fb.usable=false;request(box,"300000000000000000000002",FixtureClock.currentTimeMillis());FrameLane.render(c);
    check(FrameLane.lastRequest==0,"unusable GPU target consumed cadence");c.fb.usable=true;
    request(box,one,FixtureClock.currentTimeMillis()); FrameLane.render(c);
    check(FrameLane.ready() && net.minecraft.client.util.ScreenshotRecorder.calls==1,"missing first readback");
    int expectedWidth=FrameLane.FAST?384:512,expectedHeight=FrameLane.FAST?216:288;
    check(net.minecraft.client.util.ScreenshotRecorder.w==expectedWidth&&net.minecraft.client.util.ScreenshotRecorder.h==expectedHeight&&Framebuffer.blits==1,"must queue only resized GPU target");
    check(FrameLane.TTL_MS==2000 && FrameLane.CADENCE==500_000_000L,"preview preset relaxed TTL/cadence");
    check(FrameLane.captureScale(320,180)==1.0,"must never upscale a small source");
    FrameLane.render(c); check(net.minecraft.client.util.ScreenshotRecorder.calls==1,"overlapping readback");
    check(net.minecraft.client.util.ScreenshotRecorder.complete().closed&&SimpleFramebuffer.deleted==1,"native image or private framebuffer not closed");
    settled();
    Path frame=box.resolve("frame.json");
    check(!Files.exists(frame),"worker wrote frame directly");
    Path staged=FrameLane.job.draft;check(staged!=null && Files.exists(staged) && staged.getFileName().toString().endsWith(".tmp"),"no private bounded draft");
    FrameLane.tick(box); check(FrameLane.frameSeq==1 && Files.exists(frame) && !Files.exists(staged),"game tick did not hand off completed draft");
    byte[] jpeg=Base64.getDecoder().decode(Files.readString(frame));
    var image=javax.imageio.ImageIO.read(new ByteArrayInputStream(jpeg));
    check(image!=null&&image.getWidth()<=512&&image.getHeight()<=384&&jpeg.length<=96*1024,"unbounded/invalid JPEG");
    FrameLane.lastRequest=FixtureClock.nanoTime(); request(box,two,FixtureClock.currentTimeMillis()); FrameLane.render(c);
    check(net.minecraft.client.util.ScreenshotRecorder.calls==1 && Files.exists(box.resolve("frame-request.json")),"a genuine second request bypassed cadence");
    FrameLane.lastRequest=FixtureClock.nanoTime()-FrameLane.CADENCE-1; FrameLane.render(c);
    check(net.minecraft.client.util.ScreenshotRecorder.calls==2,"second readback absent");
    heldView.good=false; FrameLane.render(c); check(!Files.exists(frame),"unsafe frame not removed");
    check(net.minecraft.client.util.ScreenshotRecorder.complete().closed&&SimpleFramebuffer.deleted==2,"late image or private target leaked");
    heldView.good=true; FrameLane.lastRequest=0; FrameLane.render(c);
    check(!Files.exists(frame)&&FrameLane.frameSeq==1,"published a late frame after regain");
    request(box,one,FixtureClock.currentTimeMillis()-2100); FrameLane.lastRequest=0; FrameLane.render(c);
    check(net.minecraft.client.util.ScreenshotRecorder.calls==2,"accepted stale request");
    String three="100000000000000000000003";FrameLane.lastRequest=0;request(box,three,FixtureClock.currentTimeMillis());FrameLane.render(c);
    check(net.minecraft.client.util.ScreenshotRecorder.complete().closed,"third readback did not close");settled();
    Path revokedDraft=FrameLane.job.draft;check(revokedDraft!=null && Files.exists(revokedDraft),"no draft before revoke");
    heldView.good=false;FrameLane.tick(box);check(!Files.exists(revokedDraft)&&!Files.exists(frame),"revoked draft escaped");
    heldView.good=true;FrameLane.render(c);check(FrameLane.frameSeq==1,"old draft resurrected");
    String four="100000000000000000000004";FrameLane.lastRequest=0;request(box,four,FixtureClock.currentTimeMillis());FrameLane.render(c);
    check(net.minecraft.client.util.ScreenshotRecorder.complete().closed,"expiring draft readback did not close");settled();
    Path expiredDraft=FrameLane.job.draft;check(expiredDraft!=null && Files.exists(expiredDraft),"no draft to test deadline");
    FixtureClock.advanceMillis(2000);FrameLane.tick(box);
    check(FrameLane.frameSeq==1&&!Files.exists(expiredDraft)&&!Files.exists(frame),"draft published at the two-second deadline");
    FixtureClock.advanceMillis(3000);check(!FrameLane.ready(),"five-second lease did not expire at the boundary");
    Files.delete(box.resolve("lease.json")); FrameLane.lastRequest=0; FrameLane.render(c);
    check(!Files.exists(frame),"published without lease");
  }
@@LANE@@
}`;
for(const fast of ["0","1"]) test("generated framebuffer lane ["+(fast==="1"?"fast":"default")+"]: freshness, one job, JPEG and no late publication", {timeout:45000}, t=>{
  const exe=process.platform==="win32"?".exe":"";
  const compiler=pickJavac(21,{list:findJavacs()});
  const java=process.env.MC_SKILL_TEST_JAVA || (compiler && join(dirname(compiler.path),"java"+exe));
  if(!java) return t.skip("JDK21+ required");
  const parent=realpathSync(tmpdir()), dir=mkdtempSync(join(parent,"mc-live-frame-replay-"));
  const src=renderPlaytestLiveJava("example");
  const lane=src.slice(src.indexOf("  private static final class FrameLane"),src.indexOf("  static final class GameView implements View"))
    .replaceAll("System.currentTimeMillis()", "FixtureClock.currentTimeMillis()")
    .replaceAll("System::currentTimeMillis", "FixtureClock::currentTimeMillis")
    .replaceAll("System.nanoTime()", "FixtureClock.nanoTime()");
  assert.ok(lane.includes("static void onReadback"));
  try {
    const f=join(dir,"Replay.java"); writeFileSync(f,body.replace("@@LANE@@",lane).replace("@@LEASE@@",src.slice(src.indexOf("  // LEASE READ START"),src.indexOf("  // LEASE READ END"))).replace("@@NUMBER@@",src.slice(src.indexOf("  static long number("),src.indexOf("  static Map<String,String> claim("))));
    const run=spawnSync(java,["-Djava.awt.headless=true","Replay.java"],{cwd:dir,env:{...process.env,MC_SKILL_PLAYTEST_LIVE_FRAME:"1",MC_SKILL_PLAYTEST_LIVE_FRAME_DIAGNOSTICS:"1",MC_SKILL_PLAYTEST_LIVE_FRAME_FAST:fast},encoding:"utf8",timeout:30000,windowsHide:true});
    assert.equal(run.error,undefined);
    assert.equal(run.status,0,run.stdout+run.stderr);
    assert.equal((run.stderr.match(/phase=encoder_warm_start/g)??[]).length,1);
    assert.match(run.stderr,/phase=encoder_warm_ready/);
    assert.match(run.stderr,/phase=gpu_queue/);
    assert.match(run.stderr,/phase=readback_callback/);
    assert.match(run.stderr,/phase=encode_ok/);
    assert.match(run.stderr,/phase=published/);
  } finally {
    const target=realpathSync(dir);
    assert.equal(target,resolve(dir));
    assert.equal(dirname(target),parent);
    assert.match(basename(target),/^mc-live-frame-replay-[a-zA-Z0-9]+$/);
    rmSync(target,{recursive:true,force:true});
  }
});
