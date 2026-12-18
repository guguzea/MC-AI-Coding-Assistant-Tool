import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { findJavacs, pickJavac } from "./scripts/_lib/find-javac.mjs";
import { getLiveClientProfile } from "./dist/generators/playtest-live-profiles.js";
import { renderPlaytestLiveJava } from "./dist/generators/playtest-live-client.js";

const java=String.raw`
import java.nio.file.*;
import java.io.*;
import java.awt.image.BufferedImage;
import java.util.concurrent.Executor;
import java.util.function.LongSupplier;
import static java.nio.file.LinkOption.NOFOLLOW_LINKS;

class ReplayQuiltPbo {
  static long wall=100_000L, mono=10_000_000_000L;
  static boolean enabled, lease, wrongDuringPoll;
  static int workerOutput;
  static Runnable work;
  static class Clock {
    static long currentTimeMillis(){return wall;}
    static long nanoTime(){return mono;}
  }
  static class Engine {
    String session="s", round="r1";
    boolean matches(String s,String r){return session.equals(s)&&round.equals(r);}
  }
  static final Engine engine=new Engine();
  static class Framebuffer { int viewportWidth=1280,viewportHeight=720; }
  static class MinecraftClient { Framebuffer fb=new Framebuffer();Framebuffer getFramebuffer(){return fb;} }
  static class GameView { final MinecraftClient client=new MinecraftClient(); }
  static final GameView heldView=new GameView();
  static class GameGlFrameReadback {
    static int starts,polls,cancels;
    static int mode;
    static boolean available(MinecraftClient c){return enabled;}
    static void reclaimRevoked(){}
    record Slot(boolean pending){}
    static Slot tryStart(MinecraftClient c,int w,int h){
      check(w==512&&h==288,"incorrect cap/aspect");
      if(mode==3)return null;
      ++starts;return new Slot(true);
    }
    static BufferedImage poll(Slot p){
      ++polls;
      if(mode==0)return null;
      if(wrongDuringPoll)lease=false;
      return new BufferedImage(2,2,BufferedImage.TYPE_INT_RGB);
    }
    static void cancel(Slot p){++cancels;}
  }
  static void check(boolean ok,String msg){if(!ok)throw new AssertionError(msg);}
  static class FrameLane {
    static final boolean OPTED=true;
    static final long CADENCE=500_000_000L;
    static final Executor ENCODER=(r)->{check(work==null,"multiple queued encodes");work=r;};
    static boolean seenRender;
    static long lastRequest,publishedAt,publishedRequestedAt,frameSeq;
    static Path mailbox;
    static Job job;
    record Request(String key,long requestedAt) {}
    static class Job {
      final String session,round;
      final long started;
      final Request request;
      boolean cancelled,done;
      Job(Request request,Engine e,long t,Path box,long sequence){this.request=request;session=e.session;round=e.round;started=t;}
    }
    static boolean ready(){return enabled&&seenRender;}
    static void trace(String s){}
    static void trace(Job j,String s){}
    static boolean fresh(long now,long when){return when<=now&&now-when<2000;}
    static boolean withinFrameBudget(Job j){return fresh(wall,j.started)&&fresh(wall,j.request.requestedAt());}
    static boolean mailboxAllows(Path p)throws IOException{return lease;}
    static Request claimFrame(Path p,LongSupplier time)throws IOException{
      Files.delete(p.resolve("frame-request.json"));
      return new Request("one",time.getAsLong());
    }
    static void clearPublished(){publishedAt=0;}
    static void drainFinished(){if(job!=null&&job.done)job=null;}
    static void invalidate(){if(job!=null){job.cancelled=true;}clearPublished();}
    static void encode(Job j,int[] pixels,int w,int h){
      if(!j.cancelled && withinFrameBudget(j)){check(pixels.length==4&&w==2&&h==2,"wrong encoder pixels");++workerOutput;}
      j.done=true;
    }
@@LANE@@
  }
  static void issue() throws IOException{Files.writeString(FrameLane.mailbox.resolve("frame-request.json"),"mock request");}
  static void reset(Path root,int no) throws IOException {
    FrameLane.mailbox=Files.createDirectory(root.resolve("round"+no));
    FrameLane.job=null;FrameLane.pbo=null;FrameLane.lastRequest=0;
    enabled=true;lease=true;wall=100_000;mono+=4_000_000_000L;
    engine.round="r1"; wrongDuringPoll=false;work=null;workerOutput=0;
    GameGlFrameReadback.starts=0;GameGlFrameReadback.polls=0;GameGlFrameReadback.cancels=0;GameGlFrameReadback.mode=0;
  }
  public static void main(String[] args)throws Exception{
    var root=Paths.get(args[0]);var client=heldView.client;
    reset(root,1);issue();FrameLane.render(client);check(GameGlFrameReadback.starts==1&&FrameLane.lastRequest==mono,"did not queue once");
    issue();FrameLane.render(client);check(GameGlFrameReadback.starts==1&&work==null,"queued again while pending");
    GameGlFrameReadback.mode=1;FrameLane.render(client);check(work!=null&&workerOutput==0,"worker was not separated");
    work.run();check(workerOutput==1,"worker did not see valid bounded buffer");
    reset(root,2);issue();FrameLane.render(client);enabled=false;FrameLane.render(client);
    check(GameGlFrameReadback.polls==0&&GameGlFrameReadback.cancels==1&&FrameLane.job.done&&work==null,"stop/focus left an active readback");
    reset(root,3);issue();FrameLane.render(client);engine.round="r2";FrameLane.render(client);
    check(GameGlFrameReadback.polls==0&&GameGlFrameReadback.cancels==1&&work==null,"old round polled a private slot");
    reset(root,4);issue();FrameLane.render(client);wall+=2000;FrameLane.render(client);
    check(GameGlFrameReadback.polls==0&&GameGlFrameReadback.cancels==1&&work==null,"expired PBO polled");
    reset(root,5);issue();FrameLane.render(client);GameGlFrameReadback.mode=1;wrongDuringPoll=true;FrameLane.render(client);
    check(GameGlFrameReadback.polls==1&&FrameLane.job.done&&work==null,"lost lease after copy went to encoder");
    reset(root,6);issue();GameGlFrameReadback.mode=3;FrameLane.render(client);
    check(FrameLane.lastRequest==0&&FrameLane.job==null,"failed GPU submission spent cadence");
    issue();GameGlFrameReadback.mode=0;FrameLane.render(client);check(GameGlFrameReadback.starts==1,"next valid request suppressed");
    System.out.println("actual generated PBO render policy replayed with no graphics or game");
  }
}
`;
test("generated Quilt PBO lane refuses stale/foreign/stopped slots and encodes only bounded authorized observations",{timeout:45_000},t=>{
  const jdk=pickJavac(21,{list:findJavacs()});if(!jdk){t.skip("JDK21 required");return;}
  const runtime=join(dirname(jdk.path),process.platform==="win32"?"java.exe":"java");
  const parent=realpathSync.native(tmpdir()),root=realpathSync.native(mkdtempSync(join(parent,"mc-skill-pbo-replay-")));
  try{
    const profile=getLiveClientProfile("quilt","1.21.4","temporary_client_tick_driver");
    assert.equal(profile.framebuffer,"yarn-gl-pbo");
    const src=renderPlaytestLiveJava("example",profile);
    const from=src.indexOf("    static GameGlFrameReadback.Slot pbo;");
    const to=src.indexOf("    static void warmEncoder()",from);
    assert.ok(from>=0&&to>from);
    const policyFrom=src.indexOf("    static final boolean FAST =");
    const policyTo=src.indexOf("    static final java.util.concurrent.ExecutorService ENCODER",policyFrom);
    assert.ok(policyFrom>=0&&policyTo>policyFrom);
    const glue=(src.slice(policyFrom,policyTo)+src.slice(from,to)).replaceAll("System.nanoTime()", "Clock.nanoTime()")
      .replaceAll("System.currentTimeMillis()","Clock.currentTimeMillis()")
      .replaceAll("System::currentTimeMillis","Clock::currentTimeMillis");
    const f=join(root,"ReplayQuiltPbo.java"), data=join(root,"observations");mkdirSync(data);
    writeFileSync(f,java.replace("@@LANE@@",glue));
    const run=spawnSync(runtime,["-Djava.awt.headless=true",f,data],{cwd:root,env:{...process.env,MC_SKILL_PLAYTEST_LIVE_FRAME_FAST:"0"},encoding:"utf8",timeout:30000,windowsHide:true});
    assert.equal(run.error,undefined);assert.equal(run.status,0,run.stdout+run.stderr);
    assert.match(run.stdout,/without graphics|with no graphics/);
  }finally{
    const checked=realpathSync.native(root);
    assert.equal(checked,root);assert.equal(dirname(checked),parent);assert.match(basename(checked),/^mc-skill-pbo-replay-[a-zA-Z0-9]+$/);
    rmSync(checked,{recursive:true,force:true});
  }
});
