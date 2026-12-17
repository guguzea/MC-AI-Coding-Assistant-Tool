import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync,mkdtempSync, readFileSync,realpathSync,rmSync,writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename,dirname,join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findJavacs, pickJavac } from "./scripts/_lib/find-javac.mjs";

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
      sessionId,roundId,seq:1,tick:1,phase:"waiting",nextActionSeq:1}));
    const env={...process.env, MC_SKILL_PLAYTEST_ALLOW:"1", MC_SKILL_PLAYTEST_ROOT:auth,
      MC_SKILL_SKIP_DOWNLOAD:"1",MC_SKILL_SKIP_DATA_DOWNLOAD:"1",MC_SKILL_CACHE:join(tmp,"cache")};
    const cli=(args)=>JSON.parse(run(process.execPath,[join(here,"dist","cli.js"),...args],here,env)).result;
    const watch=cli(["playtest_live","--action=watch","--sandboxDir="+game,"--sessionId="+sessionId,"--confirmed=true"]);
    assert.equal(watch.code,"LIVE_OBSERVATION");
    const leaseFile=join(mailbox,"lease.json");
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
    const reader=crop("  static Map<String,String> read(","  static void publish(");
    const src=[
      "import com.google.gson.stream.*; import com.google.gson.Strictness;",
      "import java.io.*; import java.nio.file.*; import java.nio.charset.StandardCharsets; import java.util.*;",
      "import static java.nio.file.LinkOption.NOFOLLOW_LINKS;",
      "class LeaseCross {",engine,number,reader,
      'static void check(boolean v,String why){if(!v)throw new AssertionError(why);}',
      'public static void main(String[] a)throws Exception {',
      'var f=read(Path.of(a[0])); check(f!=null && required(f,"sessionId","roundId","seq"),"read actual CLI lease");',
      'long nonce=number(f,"seq"); check(nonce==Long.parseLong(a[1]),"actual 16-digit sequence accepted without truncation");',
      'var lease=new Lease(f.get("sessionId"),f.get("roundId"),nonce);',
      'var state=new Engine(a[2],a[3]);',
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

function run(exec,args,cwd,env){
  const p=spawnSync(exec,args,{cwd,env,encoding:"utf8",windowsHide:true,timeout:25000,maxBuffer:20*1024*1024});
  assert.equal(p.error,undefined);
  assert.equal(p.status,0,p.stdout?.slice(-3000)+"\n"+p.stderr);
  return p.stdout;
}
