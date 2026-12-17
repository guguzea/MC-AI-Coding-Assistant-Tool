import assert from "node:assert/strict";
import { createHash,randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const here = dirname(dirname(fileURLToPath(import.meta.url)));
const uu = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const raw=process.argv.slice(2);
const explicitClient=raw.filter(x=>x.startsWith("--expected-client="));
const input=raw.filter(x=>!x.startsWith("--expected-client="));
const supportedFixtures=new Set(["fabric/1.21.11","quilt/1.21.11","neoforge/1.21.11"]);
const target=explicitClient[0]?.slice("--expected-client=".length) ?? "fabric/1.21.11";
const [loader,version]=target.split("/");
const [confirm, mode, approvalRoot, declaredGame, sessionId, oldRound] = input;
const modes=["move-frame-reconnect","frame-first","frame-only","stop","escape","focus-loss","expiry-reconnect","new-round"];
if (confirm!=="--confirm-disposable-only" || explicitClient.length>1 || !supportedFixtures.has(target) || !modes.includes(mode) || input.length < 5 ||
    input.length > 6 || !isAbsolute(approvalRoot) || !isAbsolute(declaredGame) ||
    !uu.test(sessionId) || (mode==="new-round" ? !uu.test(oldRound) : ((mode==="move-frame-reconnect" || mode==="frame-first") && oldRound ? !uu.test(oldRound) : !!oldRound))) {
  console.error("node scripts/verify-playtest-live-native.mjs --confirm-disposable-only MODE ABS_AUTHORIZED_ROOT ABS_GAME_DIR SESSION_UUID [OLD_ROUND_UUID] [--expected-client=LOADER/MC]");
  console.error("Modes: "+modes.join(", ")+". Does not launch or focus a window.");
  process.exit(2);
}

const auth=realpathSync.native(approvalRoot);
const game=realpathSync.native(declaredGame);
const sub=relative(auth,game);
assert.ok(sub && !sub.startsWith("..") && !isAbsolute(sub), "The dedicated game directory must be an authorized child");
assert.equal(relative(declaredGame,game),"","Use the canonical existing game directory");
assert.equal(relative(approvalRoot,auth),"","Use the canonical authorized root");
assert.ok(!/^\\\\/.test(game),"No network directory");
const mail=join(game,"playtest-live");
const dirIdentity=checkedDir(game);
const dirs=new Map([[game,dirIdentity]]);
const dirsStillMatch=(p)=>{
  const now=checkedDir(p), was=dirs.get(p);
  if(was) assert.deepEqual(now,was,"Sandbox changed during test");
  else dirs.set(p,now);
};
function checkedDir(p){
  const st=lstatSync(p);
  assert.ok(st.isDirectory() && !st.isSymbolicLink() && realpathSync.native(p)===p,"No linked directories");
  return {ino:st.ino,dev:st.dev};
}
function readJson(p, file, max){
  dirsStillMatch(p);
  const path=join(p,file), st=lstatSync(path);
  assert.ok(st.isFile() && !st.isSymbolicLink() && st.nlink===1 && st.size>=2 && st.size<=max &&
    realpathSync.native(path)===path,"Expected a bounded local test fixture file");
  const f=openSync(path,constants.O_RDONLY|(process.platform==="win32"?0:(constants.O_NOFOLLOW??0)));
  try {
    const d=fstatSync(f);
    assert.deepEqual([d.dev,d.ino,d.size,d.nlink],[st.dev,st.ino,st.size,1],"Fixture changed before read");
    const bytes=Buffer.alloc(d.size);
    let offset=0;
    while(offset<bytes.length){
      const n=readSync(f,bytes,offset,bytes.length-offset,offset);
      assert.ok(n>0,"Incomplete local fixture file");
      offset+=n;
    }
    const text=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    dirsStillMatch(p);
    return JSON.parse(text);
  } finally {closeSync(f);}
}
const marker=readJson(game,"playtest-native-fixture.json",1024);
assert.deepEqual(marker,{schema:"mc-skill/native-fixture@1",version,loader,sessionId},"No matching disposable-client marker");
const env={...process.env, MC_SKILL_PLAYTEST_ALLOW:"1",MC_SKILL_PLAYTEST_ROOT:auth,
  MC_SKILL_SKIP_DOWNLOAD:"1",MC_SKILL_SKIP_DATA_DOWNLOAD:"1",NO_UPDATE_NOTIFIER:"1"};
let transport, client, roundId, released=false;
const report={schema:"mc-skill/native-live-smoke@1",mode,gameVersion:marker.version,loader:marker.loader,
  movement:[],frames:[],unobservedFrames:[],verification:"not_completed"};
const safe=(x)=>x ? {roundId:x.roundId,phase:x.phase,seq:x.seq,tick:x.tick,nextActionSeq:x.nextActionSeq,frameOptIn:x.frameOptIn===true} : null;
async function connect(){
  transport=new StdioClientTransport({command:process.execPath,args:[join(here,"dist","index.js")],cwd:here,env,stderr:"pipe"});
  client=new Client({name:"local-disposable-smoke",version:"1"},{capabilities:{}});
  await client.connect(transport);
}
async function disconnect(){ const t=transport; transport=undefined; if(t) await t.close(); }
async function tool(action, a={}){
  dirsStillMatch(game);
  const r=await client.callTool({name:"playtest_live",arguments:{action,sandboxDir:game,sessionId,
    confirmed:true,timeoutMs:1000,...a}});
  assert.ok(r.content.length && r.content.every(x=>x.type==="text"),"Unexpected image in MCP");
  const text=r.content[0].text;
  assert.ok(!text.includes("dataBase64"),"MCP must not expose pixels");
  return JSON.parse(text);
}
const probeKeys=["forward","back","left","right"];
function currentProbe(){
  const x=readJson(game,"playtest-native-probe.json",4096);
  assert.equal(x.schema,"mc-skill/native-probe@1");
  assert.equal(x.sessionId,sessionId);
  assert.ok(Number.isSafeInteger(x.clientTick)&&x.clientTick>0&&Number.isSafeInteger(x.observedAt)&&
    Date.now()>=x.observedAt&&Date.now()-x.observedAt<1500,"Probe must be current");
  assert.equal(typeof x.focused,"boolean");
  assert.equal(typeof x.escapePressed,"boolean");
  assert.equal(x.localWorld,true,"Not a private integrated test world");
  assert.ok(x.movementPressed && probeKeys.every(k=>typeof x.movementPressed[k]==="boolean"),"Incomplete physical/client-key probe");
  return x;
}
async function ready(){
  // Wait for startup (including the private JPEG worker's opt-in warmup), separately from each
  // actual frame's unchanged request deadline.
  const startupDeadline=performance.now()+7000;
  while(performance.now()<startupDeadline){
    const r=await tool("watch",roundId?{roundId}:{});
    if(r.ok && r.observation?.phase==="ready" && r.observation.frameOptIn===true){
      roundId=r.observation.roundId;
      assert.equal(currentProbe().focused,true,"Client not on its own focused window");
      return r.observation;
    }
    if(r.observation?.phase==="stopped") throw Error("This client round is already stopped; manually restart the disposable run. It must not revive.");
    await sleep(100);
  }
  throw Error("No focused, private, frame-opted-in ready client; leave formal clients untouched");
}
function action(r,key,ticks){
  return tool("act",{roundId,id:"smoke-"+randomUUID(),key,ticks,actionSeq:r.nextActionSeq,observedSeq:r.seq,timeoutMs:1500});
}
function round2(n){return Math.round(n*1000)/1000;}
async function movement(obs,key){
  const start=performance.now(), result=await action(obs,key,5);
  assert.equal(result.ok,true,[result.code,result.message].filter(Boolean).join(": "));
  const r=result.receipt;
  assert.equal(r.status,"observed"); assert.equal(r.actionSeq,obs.nextActionSeq);
  assert.equal(result.observation.roundId,roundId);
  const yaw=obs.yaw*Math.PI/180, dx=r.after.x-r.before.x, dz=r.after.z-r.before.z;
  const along=(-Math.sin(yaw)*dx+Math.cos(yaw)*dz)*(key==="back"?-1:1);
  assert.ok(Number.isFinite(along)&&along>0.001,"No positive directional displacement in real receipt");
  report.movement.push({key,actionSeq:r.actionSeq,blocks:round2(along),roundTripMs:Math.round(performance.now()-start)});
}
async function capture(seq=0){
  const start=performance.now(), result=await tool("frame",{roundId,afterFrameSeq:seq,timeoutMs:2000});
  if (result.ok===false && result.code==="LIVE_FRAME_NOT_OBSERVED")
    throw Object.assign(Error("No fresh matching game frame"),{code:result.code,roundTripMs:Math.round(performance.now()-start)});
  assert.equal(result.ok,true,[result.code,result.message].filter(Boolean).join(": "));
  const f=result.frame;
  assert.equal(result.runtimeVerification,"frame_only");
  assert.equal(f.roundId,roundId); assert.equal(f.sessionId,sessionId);
  assert.ok(f.frameSeq>seq && f.width>=1 && f.width<=512 && f.height>=1 && f.height<=384 && f.mimeType==="image/jpeg");
  // On-disk pixels stay inside this exact game mailbox and never enter the smoke summary.
  const disk=readJson(mail,"frame.json",134000);
  assert.equal(disk.frameSeq,f.frameSeq); assert.equal(disk.sessionId,sessionId); assert.equal(disk.roundId,roundId);
  assert.equal(disk.capturedAt,f.capturedAt);
  const data=Buffer.from(disk.dataBase64,"base64");
  assert.ok(data.length>=4&&data.length<=98304&&data[0]===255&&data[1]===216&&data.at(-2)===255&&data.at(-1)===217);
  report.frames.push({frameSeq:f.frameSeq,tick:f.tick,width:f.width,height:f.height,bytes:data.length,sha256:createHash("sha256").update(data).digest("hex"),roundTripMs:Math.round(performance.now()-start)});
  return f.frameSeq;
}
async function captureMeasurement(afterSeq,label) {
  try { return await capture(afterSeq); }
  catch (e) {
    // This is a scheduled independent observation, not a silent retry or an acceptable frame.
    // Retain any real control results even if a sample timed out. Wrong scope, invalid frame,
    // revoked session, an unsafe client, or any other error still aborts the entire smoke.
    if (e?.code!=="LIVE_FRAME_NOT_OBSERVED") throw e;
    report.unobservedFrames.push({label,reason:e.code,roundTripMs:e.roundTripMs});
    return afterSeq;
  }
}
async function stoppedAndClear(r, before){
  assert.equal(r?.phase,"stopped", "Client did not acknowledge stop");
  assert.equal(r.roundId,roundId);
  let seen;
  for(let i=0;i<20;i++){
    try{
      const p=currentProbe();
      if(p.clientTick>before && probeKeys.every(k=>!p.movementPressed[k])){seen=p;break;}
    }catch{ /* allow an atomic probe replacement */ }
    await sleep(50);
  }
  assert.ok(seen,"Did not observe real movement bindings cleared after stop");
  const noImage=await tool("frame",{roundId,timeoutMs:100});
  assert.equal(noImage.ok,false,"Stopped frame must not be shown");
  assert.equal(noImage.code,"LIVE_FRAME_REVOKED","Must observe a revocation, not a timeout");
  try { lstatSync(join(mail,"frame.json")); assert.fail("Old frame was not cleared from the local mailbox"); }
  catch(e){if(e.code!=="ENOENT") throw e;}
  report.stopped={...safe(r),bindingReleaseTick:seen.clientTick,focus:seen.focused};
  released=true;
}
async function stopNow(tc){
  report.hostStopInvokedAt=Date.now();
  const r=await tool("stop",{roundId});
  if(r.stopTiming)report.hostStopTiming=r.stopTiming;
  assert.equal(r.ok,true,r.code);
  await stoppedAndClear(r.observation,tc);
}

async function verifyProductStopWhileHeld(obs) {
  // The passive probe is independent of the host socket/lease files. Poll it directly:
  // asking the host to watch each sample competes with the action and renews the lease.
  const arm=currentProbe().clientTick;
  let completion, settled=false;
  const pending=action(obs,"forward",12).then(r=>{completion=r;settled=true;return r;});
  let held;
  const deadline=performance.now()+1450;
  while(!settled && performance.now()<deadline) {
    try {
      const p=currentProbe();
      if (p.focused && p.clientTick>arm && p.movementPressed.forward) {held=p;break;}
    } catch { /* read again if the test-only atomic probe changed mid-read */ }
    await sleep(15);
  }
  if(!held){
    await pending;
    report.heldStopVerification="not_observed";
    report.heldActionAdmission={code:completion?.code??null,receiptStatus:completion?.receipt?.status??null};
    throw Error("Did not observe the requested held movement before stop ("+(completion?.code??"no terminal receipt")+")");
  }
  report.heldProbeTick=held.clientTick;
  report.heldProbeSampleAt=held.observedAt; report.heldProbeNoticedAt=Date.now();
  await stopNow(held.clientTick);
  const ended=await pending;
  report.heldActionAdmission={code:ended.code??null,receiptStatus:ended.receipt?.status??null};
  assert.equal(ended.receipt?.actionSeq,obs.nextActionSeq);
  assert.equal(ended.receipt?.status,"cancelled","Pending action must return cancellation, not observed success");
  report.heldStopVerification="observed_in_dedicated_client";
  report.productStopCancelledHeldAction=true;
}
async function readyForHuman(which, tc) {
  const deadline=performance.now()+18000;
  console.error(which==="escape"?"Within 18s press physical Escape in the dedicated window.":"Within 18s switch focus from the dedicated window using your own controls.");
  let physical=false;
  while(performance.now()<deadline){
    try{const p=currentProbe(); physical ||= which==="escape" ? p.escapePressed : !p.focused;}catch{}
    const r=await tool("watch",{roundId,timeoutMs:100});
    if(r.observation?.phase==="stopped"){
      // A normal Escape can be shorter than a probe tick; only count a sampled physical-key signal.
      const p=currentProbe();
      physical ||= which==="escape" ? p.escapePressed || p.escapeSeenSinceArm===true : !p.focused || p.focusLossSeenSinceArm===true;
      assert.ok(physical,"Stop observed but the requested manual input was not sampled; do not count it");
      return stoppedAndClear(r.observation,tc);
    }
    await sleep(35);
  }
  throw Error("Manual takeover was not observed; abort without treating it as pass");
}
try{
  await connect();
  const obs=await ready(); report.round=roundId;
  const p=currentProbe();
  if(mode==="frame-only"){
    await capture();
    await stopNow(p.clientTick);
  }else if(mode==="move-frame-reconnect" || mode==="frame-first"){
    let f=0, initial=obs;
    if(mode==="frame-first"){
      f=await captureMeasurement(0,"before-movement"); report.frameBeforeMovement=f>0;
      initial=await ready();
      assert.equal(initial.nextActionSeq,obs.nextActionSeq,"A frame is not a movement action");
    }
    await movement(initial,"forward");
    await sleep(450); // let real movement inertia settle before measuring the opposite direction
    const next=await ready();
    assert.equal(next.nextActionSeq,obs.nextActionSeq+1);
    await movement(next,"back");
    report.movementVerification="observed_in_dedicated_client";
    const before=await ready();
    f=await captureMeasurement(f,"after-movement");
    await disconnect(); await connect();
    const after=await ready();
    assert.equal(after.roundId,before.roundId);
    assert.equal(after.nextActionSeq,before.nextActionSeq,"Disconnect/reconnect cannot create or repeat an action");
    f=await captureMeasurement(f,"after-reconnect");
    await sleep(520); await ready(); await captureMeasurement(f,"follow-up");
    if(oldRound) {
      assert.notEqual(roundId,oldRound,"Live must not share bootstrap identity");
      const wrong=await tool("frame",{roundId:oldRound,timeoutMs:100});
      assert.equal(wrong.ok,false);
      assert.equal(wrong.code,"LIVE_SESSION_MISMATCH");
      report.priorBootstrapRoundRejected=true;
    }
    report.frameVerification=report.unobservedFrames.length ? "not_completed" : "observed_in_dedicated_client";
    await verifyProductStopWhileHeld(await ready());
    if(report.unobservedFrames.length) throw Error(report.unobservedFrames.length+" scheduled real frame sample(s) were not observed; control evidence is recorded separately.");
  } else if(mode==="stop"){
    await verifyProductStopWhileHeld(obs);
  } else if(mode==="expiry-reconnect"){
    const pending=action(obs,"forward",12).catch(()=>null);
    let busy;
    for(let i=0;i<12;i++){
      const r=await tool("watch",{roundId});
      const live=currentProbe();
      if(r.observation?.phase==="busy" && live.movementPressed.forward){busy=live;break;}
      await sleep(15);
    }
    if(!busy){await pending;throw Error("Did not see a held binding before disconnect");}
    // Deliberately no watch, frame or lease renewal during this wait; remain on the game display.
    await disconnect();
    await sleep(5600);
    await connect();
    const expired=await tool("watch",{roundId});
    await stoppedAndClear(expired.observation,busy.clientTick);
    report.expiryReconnect=true;
  } else if(mode==="escape" || mode==="focus-loss"){
    await capture(); await readyForHuman(mode,p.clientTick);
  } else {
    assert.notEqual(roundId,oldRound,"A client restart must create a new round");
    const wrong=await tool("frame",{roundId:oldRound,timeoutMs:100});
    assert.equal(wrong.ok,false,"Previous round was allowed to expose a frame");
    assert.equal(wrong.code,"LIVE_SESSION_MISMATCH","Must reject the wrong round explicitly");
    await capture();
    await stopNow(p.clientTick);
  }
  report.verification="observed_in_dedicated_client";
  console.log(JSON.stringify(report,null,2));
} catch(e) {
  console.log(JSON.stringify(report,null,2)); // retain only independently verified partial observations
  console.error("NOT VERIFIED: "+String(e.message??e));
  process.exitCode=1;
} finally {
  if(roundId && !released && transport){
    try{ await tool("stop",{roundId,timeoutMs:350}); }catch{/* user may use Escape */}
  }
  await disconnect();
}
