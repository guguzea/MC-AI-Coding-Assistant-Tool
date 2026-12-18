import assert from "node:assert/strict";
import { spawn,spawnSync } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { closeSync,mkdirSync,mkdtempSync,openSync,readFileSync,readdirSync,realpathSync,rmSync,unlinkSync,writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename,dirname,join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findJavacs, pickJavac } from "./scripts/_lib/find-javac.mjs";

import { renderPlaytestLiveJava } from "./dist/generators/playtest-live-client.js";

const here = dirname(fileURLToPath(import.meta.url));
test("a real CLI watch lease is accepted by the generated Java mailbox reader and expires once", {timeout:50_000}, t=>{
  const gson=process.env.MC_SKILL_LIVE_FRAME_GSON_JAR;
  if(!gson) return t.skip("Set MC_SKILL_LIVE_FRAME_GSON_JAR to the Gson 2.13.2 dependency of the exact Minecraft client; this test does not download libraries.");
  const lib=realpathSync.native(gson);
  const jdk=pickJavac(21,{list:findJavacs()}); assert.ok(jdk,"JDK21+ is required");
  const java=join(dirname(jdk.path),"java"+(process.platform==="win32"?".exe":""));
  const parent=realpathSync.native(tmpdir());
  const tmp=realpathSync.native(mkdtempSync(join(parent,"mc-skill-live-cross-")));
  try {
    const auth=join(tmp,"auth"), game=join(auth,"game"), mailbox=join(game,"playtest-live");
    mkdirSync(mailbox,{recursive:true});
    const sessionId=randomUUID(), roundId=randomUUID();
    writeFileSync(join(mailbox,"observation.json"),JSON.stringify({schema:"mc-skill/playtest-live@1",
      sessionId,roundId,seq:1,tick:1,phase:"waiting",nextActionSeq:1,leaseProtocol:"immutable-v2"}));
    const env={...process.env, MC_SKILL_PLAYTEST_ALLOW:"1", MC_SKILL_PLAYTEST_ROOT:auth,
      MC_SKILL_SKIP_DOWNLOAD:"1",MC_SKILL_SKIP_DATA_DOWNLOAD:"1",MC_SKILL_CACHE:join(tmp,"cache")};
    const cli=(args)=>JSON.parse(run(process.execPath,[join(here,"dist","cli.js"),...args],here,env)).result;
    const watch=cli(["playtest_live","--action=watch","--sandboxDir="+game,"--sessionId="+sessionId,"--confirmed=true"]);
    assert.equal(watch.code,"LIVE_OBSERVATION");
    const leaseFile=join(mailbox,readdirSync(mailbox).find(x=>x.startsWith("lease.v2.")));
    assert.match(leaseFile,/lease[.]v2[.][0-9]{16}[.]/);
    const realLease=JSON.parse(readFileSync(leaseFile,"utf8"));
    assert.deepEqual(Object.keys(realLease).sort(),["roundId","seq","sessionId"]);
    assert.ok(realLease.seq>=1_000_000_000_000_000 && Number.isSafeInteger(realLease.seq));
    const result=cli(["generate_playtest_driver","--platform=fabric","--version=1.21.11",
      "--driverMode=temporary_client_tick_driver","--liveSessionId="+sessionId]);
    const full=result.files["playtest/PlaytestLive.java"];
    const crop=(a,b)=>{
      const from=full.indexOf(a),to=full.indexOf(b,from+1);
      assert.ok(from>=0 && to>from, "Production Java functions must remain directly exercised");
      return full.slice(from,to);
    };
    const engine=crop("  // ENGINE START","  // ENGINE END");
    const number=crop("  static boolean required(","  static Map<String,String> claim(");
    const reader=crop("  static Map<String,String> read(","  // LEASE READ START");
    const leaseRead=crop("  // LEASE READ START","  // LEASE READ END");
    const src=[
      "import com.google.gson.stream.*; import com.google.gson.Strictness;",
      "import java.io.*; import java.nio.file.*; import java.nio.charset.StandardCharsets; import java.util.*;",
      "import static java.nio.file.LinkOption.NOFOLLOW_LINKS;",
      "class LeaseCross {",engine,number,reader,leaseRead,
      'static void check(boolean v,String why){if(!v)throw new AssertionError(why);}',
      'public static void main(String[] a)throws Exception {',
      'var f=read(Path.of(a[0])); check(f!=null && required(f,"sessionId","roundId","seq"),"read actual CLI lease");',
      'long nonce=number(f,"seq"); check(nonce==Long.parseLong(a[1]),"actual 16-digit sequence accepted without truncation");',
      'var state=new Engine(a[2],a[3]); var lease=readLease(Path.of(a[0]).getParent(),state); check(lease!=null && lease.seq()==nonce,"v2 lease selected by round and ordinal");',
      'var view=new View(){ public boolean safe(){return true;} public Position position(){return new Position(1,2,3);} public double yaw(){return 0;} public boolean hold(String k){return false;} public void release(){} };',
      'check(state.turn(view,null,lease,null,1).phase().equals("ready"),"real lease arms Java");',
      'check(state.turn(view,null,lease,null,5_000_000_000L).phase().equals("ready"),"same nonce before expiry");',
      'check(state.turn(view,null,lease,null,5_000_000_002L).phase().equals("stopped"),"same nonce does not extend lease on replay");',
      'check(state.turn(view,null,lease,null,5_000_000_003L)==null,"expired session cannot revive");',
      'check(number(read(Path.of(a[4])),"seq")==9_007_199_254_740_991L,"accept JS maximum exact integer");',
      'check(number(read(Path.of(a[5])),"seq")==-1,"reject above JS exact integer"); } }',
    ].join("\n");
    const target=join(tmp,"LeaseCross.java");
    const boundary=n=>join(tmp,n+".json");
    writeFileSync(target,src);
    for(const n of ["9007199254740991","9007199254740992"])writeFileSync(boundary(n),'{"seq":'+n+'}');
    run(jdk.path,["--release","21","-proc:none","-encoding","UTF-8","-cp",lib,"-d",tmp,target],tmp,env);
    run(java,["-cp",[tmp,lib].join(process.platform==="win32"?";":":"),"LeaseCross",leaseFile,String(realLease.seq),sessionId,roundId,
      boundary("9007199254740991"),boundary("9007199254740992")],tmp,env);
  } finally {
    const checked=realpathSync.native(tmp);
    assert.equal(checked,tmp); assert.equal(dirname(checked),parent);
    assert.ok(basename(checked).startsWith("mc-skill-live-cross-"));
    rmSync(checked,{recursive:true,force:true});
  }
});

function run(exec,args,cwd,env,expected=0){
  const p=spawnSync(exec,args,{cwd,env,encoding:"utf8",windowsHide:true,timeout:25000,maxBuffer:20*1024*1024});
  assert.equal(p.error,undefined);
  assert.equal(p.status,expected,p.stdout?.slice(-3000)+"\n"+p.stderr);
  return p.stdout;
}


// This uses the normal Node file handle and the generated Java callback itself, not a mocked IOException.
test("Windows live snapshots publish past held reads, retain bounded history and never replay input", {timeout:70_000}, async t=>{
  if(process.platform!=="win32") return t.skip("Windows MoveFileEx sharing semantics");
  const gson=process.env.MC_SKILL_LIVE_FRAME_GSON_JAR;
  if(!gson) return t.skip("Set MC_SKILL_LIVE_FRAME_GSON_JAR to the exact client's Gson jar; no download.");
  const lib=realpathSync.native(gson);
  const jdk=pickJavac(21,{list:findJavacs()}); assert.ok(jdk,"JDK21+ is required");
  const java=join(dirname(jdk.path),"java.exe");
  const parent=realpathSync.native(tmpdir()), tmp=realpathSync.native(mkdtempSync(join(parent,"mc-skill-live-cross-")));
  const session=randomUUID(), round=randomUUID();
  const full=renderPlaytestLiveJava("ignore");
  const from=full.indexOf("  // ENGINE START"), to=full.indexOf("  // OBSERVATION PUBLISH END");
  assert.ok(from>=0&&to>from);
  const source=[
    "import com.google.gson.*; import com.google.gson.stream.*;",
    "import java.nio.file.*; import java.nio.charset.StandardCharsets; import java.io.*; import java.util.*;",
    "import static java.nio.file.LinkOption.*; import static java.nio.file.StandardCopyOption.*;",
    "class Collision {", full.slice(from,to),
    'static final class MinecraftClient {final File runDirectory;MinecraftClient(File f){runDirectory=f;}}',
    'static final class FrameLane {static final boolean OPTED=false; static void invalidate(){} static void tick(Path p){} static boolean ready(){return false;} }',
    'static final class GameView implements View {final MinecraftClient client; String held; double z; int holds;',
    'GameView(MinecraftClient c){client=c;} public boolean safe(){return true;} public Position position(){return new Position(0,64,z);}',
    'public double yaw(){return 0;} public boolean hold(String k){if(held!=null)return false;held=k;holds++;return true;} public void release(){held=null;} }',
    'static void check(boolean value,String why){if(!value)throw new AssertionError(why);}',
    'static void blockedWriter()throws Exception {',
    'var entered=new java.util.concurrent.CountDownLatch(1);var release=new java.util.concurrent.CountDownLatch(1);',
    'var published=new java.util.concurrent.CopyOnWriteArrayList<Long>();',
    'var lane=new AsyncObservationLane((p,valid)->{',
    '  if(p.state().seq()==1) {entered.countDown();try{if(!release.await(5,java.util.concurrent.TimeUnit.SECONDS))throw new IOException("fixture timed out");}catch(InterruptedException e){throw new IOException(e);}}',
    '  if(valid.getAsBoolean()){published.add(p.state().seq());return true;}return false;});',
    'var p=Path.of("."); long now=System.currentTimeMillis();',
    'java.util.function.LongFunction<Snapshot> update=n->new Snapshot(p,new Observation("schema","s","r",n,n,"ready",2,null,null,null),false,now);',
    'lane.offer(update.apply(1));check(entered.await(3,java.util.concurrent.TimeUnit.SECONDS),"writer did not start");',
    'try{for(long n=2;n<=1000;n++)lane.offer(update.apply(n));check(lane.ordinary.state().seq()==1000,"ordinary queue not coalesced");',
    'var rec=new Receipt("bound",1,"observed",null,null,"test");',
    'lane.offer(new Snapshot(p,new Observation("schema","s","r",1001,1001,"ready",2,null,null,rec),false,now));',
    'check(lane.ordinary==null && !lane.allowsRequest(),"earlier normal state not purged or premature action admission");',
    'lane.offer(update.apply(1002));',
    'lane.revoke(new Snapshot(p,new Observation("schema","s","r",1003,1003,"stopped",2,null,null,rec),false,now));',
    'check(lane.ordinary==null && lane.receipt!=null && lane.stopped!=null && !lane.allowsRequest(),"revocation did not bound queued states");',
    '}finally{release.countDown();}',
    'long until=System.nanoTime()+3_000_000_000L;while(lane.writtenSeq<1003&&lane.failure==null&&System.nanoTime()<until)Thread.sleep(2);',
    'check(published.equals(List.of(1001L,1003L)),"old snapshots resurrected or exact terminal receipt lost: "+published);',
    'check(lane.writtenSeq==1003&&!lane.allowsRequest(),"terminal remains retired");}',
    'public static void main(String[] a)throws Exception {if(a.length==1&&a[0].equals("blocked")){blockedWriter();return;} var client=new MinecraftClient(new File(a[0]));',
    'try(var input=new BufferedReader(new InputStreamReader(System.in,StandardCharsets.UTF_8))){ String line;',
    'InputStream heldFile=null; while((line=input.readLine())!=null){',
    'if(line.equals("hold_legacy")){heldFile=Files.newInputStream(Path.of(a[0],"playtest-live","lease.json"),NOFOLLOW_LINKS); System.out.println("{}");continue;}',
    'if(line.equals("hold_v2")){try(var ls=Files.list(Path.of(a[0],"playtest-live"))){heldFile=Files.newInputStream(ls.filter(p->p.getFileName().toString().startsWith("lease.v2.")).sorted().reduce((l,r)->r).orElseThrow(),NOFOLLOW_LINKS);}System.out.println("{}");continue;}',
    'if(line.equals("release_legacy")){if(heldFile!=null)heldFile.close();heldFile=null;System.out.println("{}");continue;}',
    'if(heldView!=null)heldView.z+=Double.parseDouble(line); tick(client,a[1],a[2]);',
    'long proposed=engine.seq;long until=System.nanoTime()+3_000_000_000L;while(observations.writtenSeq<proposed&&observations.failure==null&&System.nanoTime()<until)Thread.sleep(1);',
    'System.out.println(JSON.toJson(Map.of("disabled",disabled,',
    '"held",heldView.held!=null,"holds",heldView.holds,"phase",engine.phase,"seq",engine.seq,"lease",engine.lastLease)));} if(heldFile!=null)heldFile.close();}}}',
  ].join("\n");
  const target=join(tmp,"Collision.java");
  const cases=async(name,fn)=>{
    const game=join(tmp,name), box=join(game,"playtest-live"); mkdirSync(box,{recursive:true});
    const lease=join(box,"lease.json"), req=join(box,"request.json");
    const names=()=>readdirSync(box).filter(n=>/^observation[.]v2[.].*[.]json$/.test(n)).sort();
    const observe=()=>join(box,names().at(-1));
    writeFileSync(lease,JSON.stringify({sessionId:session,roundId:round,seq:Date.now()*1024}));
    const child=spawn(java,["-cp",[tmp,lib].join(";"),"Collision",game,session,round],{
      cwd:tmp,env:{...process.env,MC_SKILL_PLAYTEST_LIVE_SESSION:session,MC_SKILL_PLAYTEST_LIVE_SANDBOX:game},
      windowsHide:true,stdio:["pipe","pipe","pipe"],
    });
    let errors="",fd;
    child.stderr.setEncoding("utf8").on("data",x=>{errors+=x;});
    const exited=once(child,"exit");
    const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
    const step=async(z=0)=>{
      child.stdin.write(z+"\n");
      const out=await lines.next(); assert.equal(out.done,false,errors);
      return JSON.parse(out.value);
    };
    const lock=()=>{assert.equal(fd,undefined);fd=openSync(observe(),"r");};
    const unlock=()=>{if(fd!==undefined){closeSync(fd);fd=undefined;}};
    const disk=()=>JSON.parse(readFileSync(observe(),"utf8"));
    const action=(id,actionSeq,observedSeq,ticks)=>writeFileSync(req,JSON.stringify({
      sessionId:session,roundId:round,id,actionSeq,observedSeq,key:"forward",ticks,
    }),{flag:"wx"});
    try {
      assert.equal((await step()).phase,"ready");
      await fn({step,lock,unlock,disk,names,box,action,errors:()=>errors});
    } finally {
      unlock();
      child.stdin.end();
      // Child has no window and only reads this pipe; force-stop only this owned fixture if needed.
      const timer=setTimeout(()=>child.kill(),2000);
      try{const [code]=await exited;assert.equal(code,0,errors);}finally{clearTimeout(timer);}
    }
  };
  try {
    writeFileSync(target,source);
    run(jdk.path,["--release","21","-proc:none","-encoding","UTF-8","-cp",lib,"-d",tmp,target],tmp,process.env);
    run(java,["-cp",[tmp,lib].join(";"),"Collision","blocked"],tmp,process.env);
    await cases("transient",async({step,lock,unlock,disk,box,action})=>{
      const old=disk();
      lock(); // keep the exact previously published path open across multiple Java ticks on NTFS
      action("first",1,old.seq,1);
      const busy=await step();assert.equal(busy.phase,"busy");assert.equal(busy.held,true);
      const complete=await step(0.098);assert.equal(complete.disabled,false);assert.equal(complete.held,false);
      const receipt=disk().receipt;assert.equal(receipt.id,"first");assert.equal(receipt.actionSeq,1);
      assert.equal(receipt.status,"observed");assert.equal(receipt.after.z,0.098);
      action("first",2,busy.seq,1);assert.equal((await step()).holds,1);assert.equal(disk().nextActionSeq,2);
      unlock();
      const env={...process.env, MC_SKILL_PLAYTEST_ALLOW:"1", MC_SKILL_PLAYTEST_ROOT:tmp,
        MC_SKILL_SKIP_DOWNLOAD:"1",MC_SKILL_SKIP_DATA_DOWNLOAD:"1",NO_UPDATE_NOTIFIER:"1"};
      const scope=["--sandboxDir="+dirname(box),"--sessionId="+session,"--confirmed=true"];
      const cli=(x,expected=0)=>JSON.parse(run(process.execPath,[join(here,"dist","cli.js"),"playtest_live",...scope,...x],here,env,expected)).result;
      writeFileSync(join(box,"observation.json"),JSON.stringify({...old,roundId:randomUUID()}));
      await step("hold_legacy");
      const nonceBefore=disk().seq;
      const read=cli(["--action=watch","--roundId="+round]);
      assert.equal(read.observation.receipt.id,"first");assert.equal(read.observation.nextActionSeq,2);
      const leases=readdirSync(box).filter(x=>x.startsWith("lease.v2."));assert.equal(leases.length,1);
      const current=JSON.parse(readFileSync(join(box,leases[0]),"utf8"));
      const after=await step();assert.equal(after.lease,current.seq);assert.ok(after.seq>nonceBefore);
      await step("release_legacy");
      await step("hold_v2");
      const repeated=cli(["--action=watch","--roundId="+round]);assert.equal(repeated.ok,true);
      const update=await step();assert.ok(update.lease>current.seq);
      await step("release_legacy");
      const wrong=cli(["--action=frame","--roundId="+randomUUID()],1);
      assert.equal(wrong.code,"LIVE_SESSION_MISMATCH");
      action("held-during-stop",2,disk().seq,12);
      assert.equal((await step()).held,true);
      lock();
      writeFileSync(join(box,"stop.json"),JSON.stringify({sessionId:session,roundId:round}));
      const stopped=await step();assert.equal(stopped.phase,"stopped");assert.equal(stopped.held,false);
      assert.equal(stopped.disabled,true);assert.equal(stopped.holds,2);
      const final=disk();assert.equal(final.seq,stopped.seq);assert.equal(final.phase,"stopped");
      assert.equal(final.receipt.id,"held-during-stop");assert.equal(final.receipt.status,"cancelled");
      unlock();
    });
    await cases("revoked-host",async({box,disk,step})=>{
      writeFileSync(join(box,"revoked.v2."+round+".json"),JSON.stringify({sessionId:session,roundId:round}),{flag:"wx"});
      const env={...process.env,MC_SKILL_PLAYTEST_ALLOW:"1", MC_SKILL_PLAYTEST_ROOT:tmp,MC_SKILL_SKIP_DOWNLOAD:"1",MC_SKILL_SKIP_DATA_DOWNLOAD:"1",NO_UPDATE_NOTIFIER:"1"};
      const scope=["--sandboxDir="+dirname(box),"--sessionId="+session,"--roundId="+round,"--confirmed=true"];
      const cli=(extra)=>JSON.parse(run(process.execPath,[join(here,"dist","cli.js"),"playtest_live",...scope,...extra],here,env,1)).result;
      assert.equal(cli(["--action=frame"]).code,"LIVE_FRAME_REVOKED");
      await step();const old=disk();assert.equal(old.phase,"ready");
      assert.equal(cli(["--action=act","--id=no-revive","--key=forward","--actionSeq=1","--ticks=1","--observedSeq="+old.seq]).code,"LIVE_SCOPE_REVOKED");
      await step();assert.equal(cli(["--action=watch"]).code,"LIVE_SCOPE_REVOKED");
      assert.equal(readdirSync(box).includes("request.json"),false);
    });
    await cases("retention",async({step,lock,unlock,names,disk,box})=>{
      const oldest=names()[0];lock();
      for(let i=0;i<40;i++) assert.equal((await step()).disabled,false);
      assert.ok(names().length>=16&&names().length<=17,"history is bounded even with one old read handle");
      assert.equal(disk().seq,41);
      unlock();
      assert.equal((await step()).disabled,false);
      assert.equal(names().length,16);
      assert.ok(!names().includes(oldest));
      assert.equal(readdirSync(box).some(n=>n.endsWith(".tmp")),false);
    });
    await cases("lease-cap",async({step,box})=>{
      const start=Date.now()*1024;
      const hostGame=join(tmp,"host-lease-cap"), hostBox=join(hostGame,"playtest-live");
      mkdirSync(hostBox,{recursive:true});
      // A previous protocol peer can negotiate immutable leases without timestamped snapshots.
      // The host cap and the actual Java worker's rejection are asserted independently so slow
      // test setup cannot trip the unrelated 2s observation freshness gate.
      writeFileSync(join(hostBox,"observation.json"),JSON.stringify({
        schema:"mc-skill/playtest-live@1",sessionId:session,roundId:round,seq:1,tick:1,
        phase:"ready",nextActionSeq:1,leaseProtocol:"immutable-v2",
      }));
      for(let i=0;i<65;i++){const seq=start+i, name="lease.v2."+String(seq).padStart(16,"0")+"."+round+".json";
        const body=JSON.stringify({sessionId:session,roundId:round,seq});
        for(const dir of [box,hostBox])writeFileSync(join(dir,name),body,{flag:"wx"});}
      const env={...process.env,MC_SKILL_PLAYTEST_ALLOW:"1",MC_SKILL_PLAYTEST_ROOT:tmp,MC_SKILL_SKIP_DOWNLOAD:"1",MC_SKILL_SKIP_DATA_DOWNLOAD:"1",NO_UPDATE_NOTIFIER:"1"};
      const r=JSON.parse(run(process.execPath,[join(here,"dist","cli.js"),"playtest_live","--action=watch","--confirmed=true",
        "--sandboxDir="+hostGame,"--sessionId="+session,"--roundId="+round],here,env,1)).result;
      assert.equal(r.code,"LIVE_LEASE_LIMIT");
      const stopped=await step();assert.equal(stopped.disabled,true);assert.equal(stopped.held,false);
    });
    await cases("refuse-overwrite",async({step,disk,names,box,action})=>{
      action("hard",1,disk().seq,12);assert.equal((await step()).held,true);
      const parts=names().at(-1).split(".");
      parts[2]=String(Number(parts[2])+1).padStart(16,"0");
      const target=join(box,parts.join("."));
      writeFileSync(target,"untouched",{flag:"wx"});
      const failed=await step();assert.equal(failed.disabled,false);
      const stopped=await step();assert.equal(stopped.disabled,true);assert.equal(stopped.held,false);
      assert.equal(readFileSync(target,"utf8"),"untouched");
    });
  } finally {
    const checked=realpathSync.native(tmp);assert.equal(checked,tmp);assert.equal(dirname(checked),parent);
    assert.ok(basename(checked).startsWith("mc-skill-live-cross-"));rmSync(checked,{recursive:true,force:true});
  }
});
