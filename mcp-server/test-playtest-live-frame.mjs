import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const base = dirname(fileURLToPath(import.meta.url));
// Synthetic red-ish 2x2 JPEG. Fixture setup does not read a real screen or game.
const jpeg = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABQf/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCEAFqm/9k=";
const tmpParent = realpathSync.native(tmpdir());
const tmp = realpathSync.native(mkdtempSync(join(tmpParent, "mc-skill-live-frame-")));
const root = join(tmp, "auth"), sandboxDir = join(root, "fixture");
const mail = join(sandboxDir, "playtest-live"), outside = join(tmp, "outside");
mkdirSync(mail, {recursive:true}); mkdirSync(outside);
const env = {...process.env, MC_SKILL_PLAYTEST_ALLOW:"1", MC_SKILL_PLAYTEST_ROOT:root,
  MC_SKILL_SKIP_DOWNLOAD:"1", MC_SKILL_SKIP_DATA_DOWNLOAD:"1", MC_SKILL_CACHE:join(tmp,"cache")};
const sessionId = randomUUID(), roundId = randomUUID();
const frameArgs = { action:"frame", sandboxDir, sessionId, roundId, confirmed:true, timeoutMs:1500 };
const at = name => join(mail, name);
const without = name => {if(existsSync(at(name)))unlinkSync(at(name));};
const atomic = (name, val) => {
  const stage=at("." + randomUUID());
  writeFileSync(stage,JSON.stringify(val));
  renameSync(stage,at(name));
};
const obs = (patch={}) => atomic("observation.json", {schema:"mc-skill/playtest-live@1",
  sessionId,roundId,seq:20,tick:40,nextActionSeq:1,phase:"ready",frameOptIn:true,...patch});
const frame = (request,patch={}) => ({schema:"mc-skill/playtest-live-frame@1",sessionId,roundId,
  requestId:request.requestId,frameSeq:10,tick:40,observedSeq:20,capturedAt:Date.now(),width:2,height:2,
  mimeType:"image/jpeg",dataBase64:jpeg,...patch});
function safeEnvelope(payload) {
  const raw = JSON.stringify(payload);
  assert.ok(!raw.includes(jpeg.slice(0,50)), "MCP/CLI disclosed JPEG bytes");
  assert.ok(!raw.includes("dataBase64") && !raw.includes("frame.json"), "MCP/CLI disclosed frame internals");
}
function assertMeta(result) {
  assert.equal(result.ok,true);
  assert.equal(result.code,"LIVE_FRAME");
  const x = result.frame;
  assert.deepEqual(Object.keys(x).sort(),["capturedAt","frameSeq","height","mimeType","observedSeq","roundId","sessionId","tick","width"].sort());
  assert.deepEqual([x.sessionId,x.roundId,x.frameSeq,x.tick,x.observedSeq,x.width,x.height,x.mimeType],
    [sessionId,roundId,10,40,20,2,2,"image/jpeg"]);
  assert.ok(Number.isSafeInteger(x.capturedAt));
}
function cli(args, success) {
  return new Promise((yes,no)=>execFile(process.execPath,[join(base,"dist","cli.js"),"playtest_live",
    ...Object.entries(args).map(([k,v])=>"--"+k+"="+v)],{cwd:base,env,encoding:"utf8",timeout:12000,windowsHide:true},
  (error,out,stderr)=>{try{
    assert.equal(error?.code??0,success?0:1,out+"\n"+stderr);
    const response=JSON.parse(out);
    assert.equal(response.success,success); safeEnvelope(response);
    assert.equal(response.result.ok,success,JSON.stringify(response));
    if(!success) assert.match(response.result.code,/^LIVE_/);
    yes(response.result);
  }catch(e){no(e);}}));
}
const client = new Client({name:"frame-metadata-fixture",version:"1"},{capabilities:{}});
const tr = new StdioClientTransport({command:process.execPath,args:[join(base,"dist","index.js")],cwd:base,env,stderr:"pipe"});
async function mcp(args,success) {
  const response = await client.callTool({name:"playtest_live",arguments:args});
  assert.equal(response.isError===true,!success,JSON.stringify(response));
  assert.ok(response.content.length && response.content.every(x=>x.type==="text"),"unexpected MCP visual payload");
  safeEnvelope(response);
  const result=JSON.parse(response.content[0].text);
  assert.equal(result.ok,success,JSON.stringify(response));
  if(!success)assert.match(result.code,/^LIVE_/);
  return result;
}
async function outstanding() {
  const until=performance.now()+5000;
  while(!existsSync(at("frame-request.json"))){
    assert.ok(performance.now()<until,"fixture did not see a new frame-request");
    await sleep(8);
  }
  const q = JSON.parse(readFileSync(at("frame-request.json"),"utf8"));
  assert.equal(q.sessionId,sessionId); assert.equal(q.roundId,roundId);
  assert.match(q.requestId,/^[a-f0-9]{24}$/);
  assert.ok(Number.isSafeInteger(q.requestedAt));
  return q;
}
async function exchange(run,success,reply,args=frameArgs) {
  without("frame-request.json"); without("frame.json"); obs();
  const [result]=await Promise.all([run(args,success),(async()=>reply(await outstanding()))()]);
  return result;
}
let connected=false;
try {
  obs({frameOptIn:false});
  await cli(frameArgs,false);
  assert.equal(existsSync(at("frame-request.json")),false);
  obs();
  await cli({...frameArgs,sessionId:randomUUID()},false);
  await cli({...frameArgs,roundId:randomUUID()},false);
  assert.equal(existsSync(at("frame-request.json")),false);

  assertMeta(await exchange(cli,true,q=>atomic("frame.json",frame(q))));
  assert.equal(existsSync(at("request.json")),false);
  assert.equal(existsSync(at("lease.json")),false);
  await client.connect(tr); connected=true;
  assert.ok((await client.listTools()).tools.some(tool=>tool.name==="playtest_live"));
  assertMeta(await exchange(mcp,true,q=>atomic("frame.json",frame(q))));
  await exchange(mcp,false,q=>atomic("frame.json",frame(q,{requestId:"f".repeat(24)})),{...frameArgs,timeoutMs:300});
  await exchange(cli,false,q=>atomic("frame.json",frame(q,{capturedAt:q.requestedAt-30000})),{...frameArgs,timeoutMs:300});
  await exchange(cli,false,q=>atomic("frame.json",frame(q)),{...frameArgs,afterFrameSeq:10,timeoutMs:300});
  await exchange(mcp,false,()=>{}, {...frameArgs,timeoutMs:100});
  await exchange(cli,false,q=>atomic("frame.json",frame(q,{width:3})), {...frameArgs,timeoutMs:300});
  await exchange(cli,false,q=>atomic("frame.json",frame(q,{dataBase64:"A".repeat(140000)})), {...frameArgs,timeoutMs:300});
  await exchange(mcp,false,q=>atomic("frame.json",frame(q,{dataBase64:jpeg.slice(0,-4)})), {...frameArgs,timeoutMs:300});
  await exchange(mcp,false,q=>{
    atomic("stop.json",{sessionId,roundId});
    atomic("frame.json",frame(q));
  }, {...frameArgs,timeoutMs:300});
  without("stop.json");
  await exchange(mcp,false,q=>{
    obs({frameOptIn:false,seq:21}); // captured data arrived after client revoked capture
    atomic("frame.json",frame(q));
  }, {...frameArgs,timeoutMs:300});
  without("frame-request.json"); without("frame.json"); obs();
  const waiting = mcp({...frameArgs,timeoutMs:800},true);
  const request = await outstanding();
  await mcp({...frameArgs,timeoutMs:50},false); // an existing request is never overwritten
  assert.equal((await outstanding()).requestId,request.requestId);
  atomic("frame.json",frame(request));
  assertMeta(await waiting);
  await exchange(mcp,false,q=>{
    obs({phase:"stopped",seq:21});
    atomic("frame.json",frame(q));
  });
  await exchange(cli,false,q=>{
    obs({roundId:randomUUID(),seq:21});
    atomic("frame.json",frame(q));
  });
  const external=join(outside,"owner-sentinel");
  await exchange(cli,false,q=>{
    writeFileSync(external,JSON.stringify(frame(q)));
    linkSync(external,at("frame.json"));
  },{...frameArgs,timeoutMs:300});
  assert.ok(readFileSync(external,"utf8").includes(jpeg));
  const alias=join(root,"alias");
  symlinkSync(outside,alias,process.platform==="win32"?"junction":"dir");
  await cli({...frameArgs,sandboxDir:alias},false);
  assert.equal(existsSync(join(outside,"frame-request.json")),false);

  assert.equal(existsSync(at("lease.json")),false);
  assert.equal(existsSync(at("request.json")),false);
  assert.equal(existsSync(at("stop.json")),false);
  obs({frameOptIn:false});
  const normal = await cli({...frameArgs,action:"watch"},true);
  assert.equal(normal.code,"LIVE_OBSERVATION");
  assert.equal(normal.observation.nextActionSeq,1);
  assert.equal(existsSync(at("lease.json")),true);
  // Force a publication just before the directory listener would have arrived; do not
  // deliver an event. The first post-subscription read must see it without a timer tick.
  const watchOriginal=fs.watch, keys=["MC_SKILL_PLAYTEST_ALLOW","MC_SKILL_PLAYTEST_ROOT"];
  const saved=keys.map(k=>process.env[k]); let opened=0,closed=0;
  without("frame.json");without("frame-request.json");obs();
  try {
    for(const k of keys) process.env[k]=env[k];
    fs.watch=(dir,...args)=>{
      if(dir!==mail) return watchOriginal(dir,...args);
      opened++;
      const request=JSON.parse(readFileSync(at("frame-request.json"),"utf8"));
      atomic("frame.json",frame(request));
      return {on(){return this;},close(){closed++;}};
    };
    syncBuiltinESMExports();
    const {playtestLive}=await import("./dist/playtest-live/index.js");
    const reply=playtestLive(frameArgs);
    const first=await Promise.race([reply,new Promise(ok=>setImmediate(()=>ok(null)))]);
    if(first===null) await reply; // Finish any fallback probe before fixture cleanup.
    assert.ok(first,"frame missed the first read after watcher registration");
    assertMeta(first);assert.equal(opened,1);assert.equal(closed,1);
  } finally {
    fs.watch=watchOriginal;syncBuiltinESMExports();
    keys.forEach((k,i)=>{if(saved[i]===undefined)delete process.env[k];else process.env[k]=saved[i];});
  }
  console.log("playtest-live frame actual CLI and MCP stdio fixture: ok; no game, images or action writes");
} finally {
  if(connected)await client.close();
  // tmp is an exclusively generated, canonical directory for this fixture.
  const cleanup = realpathSync.native(tmp);
  assert.equal(cleanup,tmp);
  assert.equal(dirname(cleanup),tmpParent);
  assert.ok(basename(cleanup).startsWith("mc-skill-live-frame-"));
  rmSync(cleanup,{recursive:true,force:true});
}
