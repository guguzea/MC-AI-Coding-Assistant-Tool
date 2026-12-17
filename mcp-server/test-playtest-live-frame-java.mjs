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
  static boolean disabled;
  static GameView heldView = new GameView();
  static Engine engine = new Engine();
  static final JSON JSON = new JSON();
  static class JSON {String toJson(FrameLane.Frame f){return f.dataBase64();}}
  static class Engine {
    String sessionId="s", roundId="r", phase="ready";
    long tick=9,seq=7,lastLease=1_800_000_000_000_000L,leaseAt=System.nanoTime();
    boolean stopped;
    boolean matches(String s,String r){return sessionId.equals(s)&&roundId.equals(r);}
  }
  static class GameView {
    boolean good=true;
    MinecraftClient client=new MinecraftClient();
    boolean safe(){return good;}
  }
  static class MinecraftClient {
    final FB fb=new FB();
    boolean isInSingleplayer(){return true;}
    boolean isOnThread(){return true;}
    Object getOverlay(){return null;}
    Server getServer(){return new Server();}
    FB getFramebuffer(){return fb;}
  }
  static class Server {boolean isRemote(){return false;}}
  static class FB {
    int textureWidth=1280,textureHeight=720;
    Object getColorAttachment(){return this;}
  }
  static class net {static class minecraft {static class client {
    static class texture {
      static class NativeImage implements AutoCloseable {
        boolean closed;
        int getWidth(){return 1280;}
        int getHeight(){return 720;}
        int getColorArgb(int x,int y){return 0xff000000|(x%256<<16)|(y%256<<8)|0x40;}
        public void close(){closed=true;}
      }
    }
    static class util {
      static class ScreenshotRecorder {
        static java.util.function.Consumer<texture.NativeImage> pending;
        static int calls;
        static void takeScreenshot(FB fb,int n,java.util.function.Consumer<texture.NativeImage> callback) {
          if(pending!=null) throw new AssertionError("duplicate GPU request");
          pending=callback; calls++;
        }
        static texture.NativeImage complete(){
          var image=new texture.NativeImage(); var cb=pending; pending=null; cb.accept(image); return image;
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
  static boolean required(Map<String,String> m,String... keys){return m.size()==keys.length&&m.keySet().containsAll(List.of(keys));}
  static void check(boolean ok,String why){if(!ok)throw new AssertionError(why);}
  static void request(Path box,String id,long at) throws IOException {
    Files.writeString(box.resolve("frame-request.json"),"sessionId=s\nroundId=r\nrequestId="+id+"\nrequestedAt="+at+"\n");
  }
  static void lease(Path box) throws IOException {Files.writeString(box.resolve("lease.json"),"sessionId=s\nroundId=r\nseq=1800000000000000\n");}
  static void settled() throws InterruptedException {
    long deadline=System.nanoTime()+1_000_000_000L;
    while(!FrameLane.job.done && System.nanoTime()<deadline) Thread.sleep(5);
    check(FrameLane.job.done,"encoder did not finish");
  }
  public static void main(String[] args) throws Exception {
    Path box=Files.createDirectory(Path.of("mailbox").toAbsolutePath().normalize());
    check(number(Map.of("seq","1800000000000000"),"seq")==1_800_000_000_000_000L,"watch lease rejected");
    check(number(Map.of("seq","9007199254740992"),"seq")==-1,"unsafe JS integer accepted");
    lease(box); MinecraftClient c=heldView.client;
    FrameLane.tick(box); check(!FrameLane.ready(),"faked render opt-in");
    String one="100000000000000000000001", two="100000000000000000000002";
    request(box,one,System.currentTimeMillis()); FrameLane.render(c);
    check(FrameLane.ready() && net.minecraft.client.util.ScreenshotRecorder.calls==1,"missing first readback");
    FrameLane.render(c); check(net.minecraft.client.util.ScreenshotRecorder.calls==1,"overlapping readback");
    check(net.minecraft.client.util.ScreenshotRecorder.complete().closed,"native image not closed");
    settled();
    Path frame=box.resolve("frame.json");
    check(!Files.exists(frame),"worker wrote frame directly");
    FrameLane.render(c); check(FrameLane.frameSeq==1 && Files.exists(frame),"main render did not publish");
    byte[] jpeg=Base64.getDecoder().decode(Files.readString(frame));
    var image=javax.imageio.ImageIO.read(new ByteArrayInputStream(jpeg));
    check(image!=null&&image.getWidth()<=512&&image.getHeight()<=384&&jpeg.length<=96*1024,"unbounded/invalid JPEG");
    FrameLane.lastRequest=0; request(box,two,System.currentTimeMillis()); FrameLane.render(c);
    check(net.minecraft.client.util.ScreenshotRecorder.calls==2,"second readback absent");
    heldView.good=false; FrameLane.render(c); check(!Files.exists(frame),"unsafe frame not removed");
    check(net.minecraft.client.util.ScreenshotRecorder.complete().closed,"late native image leaked");
    heldView.good=true; FrameLane.lastRequest=0; FrameLane.render(c);
    check(!Files.exists(frame)&&FrameLane.frameSeq==1,"published a late frame after regain");
    request(box,one,System.currentTimeMillis()-2100); FrameLane.lastRequest=0; FrameLane.render(c);
    check(net.minecraft.client.util.ScreenshotRecorder.calls==2,"accepted stale request");
    Files.delete(box.resolve("lease.json")); FrameLane.lastRequest=0; FrameLane.render(c);
    check(!Files.exists(frame),"published without lease");
  }
@@LANE@@
}`;
test("generated framebuffer lane: freshness, one job, JPEG and no late publication", {timeout:45000}, t=>{
  const exe=process.platform==="win32"?".exe":"";
  const compiler=pickJavac(21,{list:findJavacs()});
  const java=process.env.MC_SKILL_TEST_JAVA || (compiler && join(dirname(compiler.path),"java"+exe));
  if(!java) return t.skip("JDK21+ required");
  const parent=realpathSync(tmpdir()), dir=mkdtempSync(join(parent,"mc-live-frame-replay-"));
  const src=renderPlaytestLiveJava("example");
  const lane=src.slice(src.indexOf("  static final class FrameLane"),src.indexOf("  static final class GameView implements View"));
  assert.ok(lane.includes("static void onReadback"));
  try {
    const f=join(dir,"Replay.java"); writeFileSync(f,body.replace("@@LANE@@",lane).replace("@@NUMBER@@",src.slice(src.indexOf("  static long number("),src.indexOf("  static Map<String,String> claim("))));
    const run=spawnSync(java,["-Djava.awt.headless=true","Replay.java"],{cwd:dir,env:{...process.env,MC_SKILL_PLAYTEST_LIVE_FRAME:"1"},encoding:"utf8",timeout:30000,windowsHide:true});
    assert.equal(run.error,undefined);
    assert.equal(run.status,0,run.stdout+run.stderr);
  } finally {
    const target=realpathSync(dir);
    assert.equal(target,resolve(dir));
    assert.equal(dirname(target),parent);
    assert.match(basename(target),/^mc-live-frame-replay-[a-zA-Z0-9]+$/);
    rmSync(target,{recursive:true,force:true});
  }
});
