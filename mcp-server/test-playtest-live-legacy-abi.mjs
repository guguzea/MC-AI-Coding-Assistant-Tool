import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { findJavacs, pickJavac } from "./scripts/_lib/find-javac.mjs";

const here=dirname(fileURLToPath(import.meta.url));
const PROBE=String.raw`
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.lang.reflect.Field;

public class VerifyLegacyLive {
  static void check(boolean ok,String reason){ if(!ok) throw new AssertionError(reason); }
  public static void main(String[] args) throws Exception {
    Path game=Paths.get(args[0]), mailbox=game.resolve("playtest-live"), saves=game.resolve("saves");
    String session=args[1],round=args[2],name=args[3],sameId=args[4],junctionName=args[5];
    Path marker=saves.resolve(name).resolve("mc-skill-live-owner.json");
    check(!PlaytestLive.GameView.ownsWorldPath(game,name,session),"missing owner marker accepted");
    byte[] document=Files.readAllBytes(Paths.get(args[6]));
    Files.write(marker,document);
    check(PlaytestLive.GameView.ownsWorldPath(game,name,session),"generated marker rejected");
    check(!PlaytestLive.GameView.ownsWorldPath(game,"../"+name,session),"relative world escaped");
    check(!PlaytestLive.GameView.ownsWorldPath(game,name,sameId),"foreign session accepted");
    check(!PlaytestLive.GameView.ownsWorldPath(game,name,session.toUpperCase(java.util.Locale.ROOT)),"noncanonical session accepted");
    if(!junctionName.isEmpty()) check(!PlaytestLive.GameView.ownsWorldPath(game,junctionName,sameId),"world link accepted");
    Files.write(marker,new String(document,StandardCharsets.UTF_8).replace(session,sameId).getBytes(StandardCharsets.UTF_8));
    check(!PlaytestLive.GameView.ownsWorldPath(game,name,session),"wrong marker session accepted");
    Files.write(marker,new byte[1025]);
    check(!PlaytestLive.GameView.ownsWorldPath(game,name,session),"oversized marker accepted");
    Files.write(marker,document);
    if(args[7].equals("exactPressed")) {
      Field setter=PlaytestLive.GameView.class.getDeclaredField("SET");
      setter.setAccessible(true);check(setter.get(null) instanceof java.lang.invoke.MethodHandle,"actual Minecraft key alias not bound");
    } else {
      check(net.minecraft.client.settings.KeyBinding.class.getMethod("setDown",boolean.class).getReturnType()==Void.TYPE,"actual native key setter missing");
    }
    PlaytestLive.Engine engine=new PlaytestLive.Engine(session,round);
    PlaytestLive.Lease actual=PlaytestLive.readLease(mailbox,engine);
    check(actual!=null && actual.seq()>=1_000_000_000_000_000L,"host lease never reached Java 8 adapter");
    class Control implements PlaytestLive.View {
      int holds,releases; boolean down;
      public boolean safe(){return true;}
      public PlaytestLive.Position position(){return new PlaytestLive.Position(0,64,0);}
      public double yaw(){return 0;}
      public boolean hold(String k){++holds;down=true;return true;}
      public void release(){if(down){++releases;down=false;}}
    }
    Control control=new Control();
    check(engine.turn(control,null,actual,null,1).phase().equals("ready"),"actual Node lease did not arm fixture");
    PlaytestLive.Action a=new PlaytestLive.Action(session,round,"probe-once",1,1,"forward",12);
    check(engine.turn(control,a,actual,null,2).phase().equals("busy") && control.down,"bounded action did not hold fixture");
    check(engine.turn(control,a,actual,null,5_000_000_001L).phase().equals("busy"),"lease must remain held until strictly beyond the engine deadline");
    PlaytestLive.Observation expired=engine.turn(control,a,actual,null,5_000_000_002L);
    check(expired.phase().equals("stopped") && expired.receipt()!=null &&
      expired.receipt().status().equals("cancelled") && expired.receipt().code().equals("lease_expired") &&
      !control.down && control.releases==1,"lease failed closed");
    engine.turn(control,a,actual,null,5_000_000_003L);
    check(control.holds==1 && control.releases==1,"same action was replayed");
    System.out.println("exact legacy runtime symbols, owner marker and actual host lease verified without starting Minecraft");
  }
}
`;
const run=(bin,args,cwd,env)=>{
  const r=spawnSync(bin,args,{cwd,env,encoding:"utf8",timeout:45_000,maxBuffer:8*1024*1024,windowsHide:true});
  assert.equal(r.error,undefined);assert.equal(r.status,0,r.stdout+r.stderr);
  return r;
};
const exactCases=[
  {platform:"rift",version:"1.13",envKey:"RIFT113",schema:"mc-skill/rift113-private-world@1",keyProof:"exactPressed"},
  {platform:"forge",version:"1.13.2",envKey:"FORGE1132",schema:"mc-skill/forge-java8-private-world@1",keyProof:"exactPressed",forge:"25.0.223"},
  {platform:"forge",version:"1.14.4",envKey:"FORGE1144",schema:"mc-skill/forge-java8-private-world@1",keyProof:"exactPressed",forge:"28.2.26"},
  {platform:"forge",version:"1.15.2",envKey:"FORGE1152",schema:"mc-skill/forge-java8-private-world@1",keyProof:"instanceSetter",forge:"31.2.50"},
];
for(const target of exactCases) test("exact "+target.platform+" "+target.version+" CLI output compiles and verifies ownership and the real host lease", {timeout:90_000},t=>{
  const classpath=process.env["MC_SKILL_TEST_"+target.envKey+"_CLASSPATH"];
  const guard=process.env.MC_SKILL_TEST_LEGACY_GUARD || (target.platform==="rift" && process.env.MC_SKILL_TEST_RIFT113_GUARD);
  if(!classpath){t.skip("Exact local classpath MC_SKILL_TEST_"+target.envKey+"_CLASSPATH is not supplied; no dependency is downloaded");return;}
  assert.ok(classpath&&guard,"set both local exact artifact paths and the guard");
  const libs=classpath.split(delimiter).map(f=>realpathSync.native(f));
  const agent=realpathSync.native(guard), jdk=pickJavac(21,{list:findJavacs()});
  assert.ok(jdk,"JDK21 required for the locally supplied guard");
  const java=join(dirname(jdk.path),process.platform==="win32"?"java.exe":"java");
  const parent=realpathSync.native(tmpdir()), tmp=realpathSync.native(mkdtempSync(join(parent,"mc-skill-rift113-")));
  try {
    const auth=join(tmp,"auth"),game=join(auth,"game"),mb=join(game,"playtest-live"), classes=join(tmp,"classes");
    mkdirSync(mb,{recursive:true});mkdirSync(classes);
    const session=randomUUID(), round=randomUUID(), other=randomUUID();
    const env={...process.env,MC_SKILL_PLAYTEST_ALLOW:"1",MC_SKILL_PLAYTEST_ROOT:auth,
      MC_SKILL_CACHE:join(tmp,"cache"),MC_SKILL_SKIP_DOWNLOAD:"1",MC_SKILL_SKIP_DATA_DOWNLOAD:"1"};
    const cli=(...a)=>JSON.parse(run(process.execPath,[join(here,"dist","cli.js"),...a],here,env).stdout).result;
    const r=cli("generate_playtest_driver","--platform="+target.platform,"--version="+target.version,"--driverMode=temporary_client_tick_driver","--liveSessionId="+session);
    const get=name=>r.files["playtest/"+name];
    const meta=JSON.parse(get("live-session.json"));
    if(target.forge){assert.equal(meta.forgeVersion,target.forge);assert.ok(get("META-INF/mods.toml").includes("["+target.forge+"]"));}
    const name=meta.ownership.worldFolder, marker=get("mc-skill-live-owner.json");
    assert.equal(name,"mc-skill-live-"+session);
    assert.deepEqual(JSON.parse(marker),{schema:target.schema,sessionId:session,world:name});
    const packageName=get("PlaytestQaDriver.java").match(/^package ([a-z0-9_.]+);/)[1];
    if(!target.forge) assert.deepEqual(JSON.parse(get("riftmod.json")).listeners,[packageName+".PlaytestQaDriver"]);
    const root=join(game,"saves"), world=join(root,name);
    mkdirSync(world,{recursive:true});
    const escape=join(tmp,"escape");mkdirSync(escape);
    let junctionName="mc-skill-live-"+other;
    writeFileSync(join(escape,"mc-skill-live-owner.json"),JSON.stringify({schema:target.schema,sessionId:other,world:junctionName}));
    try{symlinkSync(escape,join(root,junctionName),process.platform==="win32"?"junction":"dir");}
    catch(e){if(e.code!=="EPERM"&&e.code!=="ENOTSUP") throw e; junctionName="";}
    assert.ok(existsSync(escape));
    writeFileSync(join(mb,"observation.json"),JSON.stringify({schema:"mc-skill/playtest-live@1",sessionId:session,roundId:round,
      seq:1,tick:1,phase:"waiting",nextActionSeq:1,leaseProtocol:"immutable-v2"}));
    const watch=cli("playtest_live","--action=watch","--sandboxDir="+game,"--sessionId="+session,"--confirmed=true");
    assert.equal(watch.code,"LIVE_OBSERVATION");
    assert.match(readdirSync(mb).find(f=>f.startsWith("lease.v2.")),/^lease[.]v2[.]/);
    const sources=["PlaytestLive.java","PlaytestQaDriver.java","VerifyLegacyLive.java"];
    if(get("GameGlFrameReadback.java")) sources.push("GameGlFrameReadback.java");
    for(const f of sources) writeFileSync(join(tmp,f),f.startsWith("Verify")?"package "+packageName+";\n"+PROBE:get(f));
    const descriptor=join(tmp,"owner.json");writeFileSync(descriptor,marker);
    const qaProps=["-Djava.security.manager=allow","-javaagent:"+agent];
    const compiled=run(jdk.path,[...qaProps.map(p=>"-J"+p),"-proc:none","--release","8","-cp",libs.join(delimiter),"-d",classes,...sources],tmp,env);
    assert.match(compiled.stderr,/PLAYTEST_OFFLINE_JAVA_GUARD_ACTIVE/);
    assert.equal(readFileSync(join(classes,...packageName.split("."),"PlaytestQaDriver.class")).readUInt16BE(6),52);
    const measured=run(java,[...qaProps,"-cp",[classes,...libs].join(delimiter),packageName+".VerifyLegacyLive",game,session,round,name,other,junctionName,descriptor,target.keyProof],tmp,env);
    assert.match(measured.stderr,/PLAYTEST_OFFLINE_JAVA_GUARD_ACTIVE/);
    assert.match(measured.stdout,/without starting Minecraft/);
    t.diagnostic(junctionName?"world junction rejected":"world junction unavailable on this host; not exercised");
  }finally{
    const canonical=realpathSync.native(tmp);
    assert.equal(canonical,tmp);assert.equal(dirname(canonical),parent);assert.match(basename(canonical),/^mc-skill-rift113-[a-zA-Z0-9]+$/);
    rmSync(canonical,{recursive:true,force:true});
  }
});
