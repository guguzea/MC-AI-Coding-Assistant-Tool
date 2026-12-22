import { spawnSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import { basename, dirname, join } from "node:path";
import { mkdtempSync, realpathSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const cwd = dirname(fileURLToPath(import.meta.url));
const name = "generate_playtest_driver";
const transfer = "gui_transfer slot=2 item=example:output slotDelta=-1 inventoryDelta=1 timeout=80";
const plan = ["# comment", "mark old:case", "gui", transfer];
const base = { platform:"fabric", version:"1.21.11", driverMode:"temporary_client_tick_driver" };
const preflight = {...base, preflightOnly:true, plan};
const newFabricVersions = ["1.20.1","1.21.1","1.21.3","1.21.4"];
const env = {...process.env, MC_SKILL_SKIP_DOWNLOAD:"1", MC_SKILL_SKIP_DATA_DOWNLOAD:"1", NO_UPDATE_NOTIFIER:"1"};
function cli(args, ok) {
  const run = spawnSync(process.execPath, [join(cwd,"dist","cli.js"), name,
    ...Object.entries(args).map(([key,value]) => "--"+key+"="+(Array.isArray(value) ? JSON.stringify(value) : value))],
    {cwd,env,encoding:"utf8",timeout:30_000,maxBuffer:10*1024*1024,windowsHide:true});
  assert.equal(run.error,undefined);
  assert.equal(run.status,ok ? 0 : 1,run.stdout?.slice(0,3000)+"\n"+run.stderr);
  const parsed = JSON.parse(run.stdout);
  assert.equal(parsed.success,ok);
  return parsed.result;
}

test("Playtest step contracts through Node CLI and MCP stdio", {timeout:120_000}, async () => {
  const result = cli(preflight,true);
  const c = result.planContract;
  assert.ok(c.schema);
  assert.equal(c.ok,true);
  assert.equal(c.status,"ready");
  assert.equal(c.runtimeVerification,"not_run");
  assert.match(c.planSha256,/^[0-9a-f]{64}$/);
  assert.equal(c.steps.length,3);
  assert.equal(new Set(c.steps.map(s=>s.id)).size,3);
  assert.deepEqual(c.steps.map(s=>s.action),["mark","gui","gui_transfer"]);
  assert.deepEqual(c.steps[2].timeout,{kind:"ticks",ticks:80});
  assert.ok(c.steps[2].expect);
  assert.equal(c.issues.length,0);
  const same = cli({...preflight,plan:["  mark    old:case  ","# relocated"," gui  ",transfer.replace(" item=", "   item=")]},true).planContract;
  assert.equal(same.planSha256,c.planSha256);
  assert.deepEqual(same.steps,c.steps);
  assert.deepEqual(same.executablePlan,c.executablePlan);

  const invalid = [
    [...plan.slice(0,3),transfer+" slot=2"],
    [...plan.slice(0,3),transfer.replace("slotDelta=-1","slotDelta=0")],
    [...plan.slice(0,3),transfer.replace("timeout=80","timeout=0")],
    ["not_an_action"],
  ];
  for (const bad of invalid) {
    const contract = cli({...preflight,plan:bad},false).planContract;
    assert.equal(contract.status,"invalid");
    assert.equal(contract.ok,false);
    assert.ok(contract.issues.length>0);
  }
  assert.equal(cli({...preflight,driverMode:"in_jvm_player_agent"},false).planContract.status,"unsupported");
  const legacyForge = {...preflight,platform:"forge",version:"1.21.1"};
  assert.equal(cli(legacyForge,false).planContract.status,"unsupported");
  assert.equal(cli({...preflight,plan:["mark old:case","gui"]},true).planContract.status,"ready");

  const driver = cli({...base,plan},true);
  assert.deepEqual(JSON.parse(driver.files["playtest/step-contract.json"]),c);
  const java = Object.entries(driver.files).filter(([p])=>p.endsWith(".java")).map(([,text])=>text).join("\n");
  for (const step of c.executablePlan) assert.ok(java.includes(JSON.stringify(step)),"generated plan lacks "+step);
  const compat = new Map();
  for (const version of newFabricVersions) {
    const args = {...preflight,version};
    const planned = cli(args,true).planContract;
    assert.equal(planned.target.version,version);
    assert.equal(planned.runtimeVerification,"not_run");
    assert.equal(planned.status,"ready");
    assert.deepEqual(planned.steps[2],c.steps[2]);
    const emitted = cli({...base,version,plan},true);
    assert.deepEqual(JSON.parse(emitted.files["playtest/step-contract.json"]),planned);
    const java = emitted.files["playtest/PlaytestQaDriver.java"];
    assert.ok(java.includes("if (guiTransferTick(client, player, rest)) next();"),version+" omitted the Java transfer adapter");
    assert.ok(java.includes(JSON.stringify(transfer)),version+" did not use the same executable plan");
    assert.ok(java.includes("guiTransferStepIds"),version+" omitted the round-bound receipt requirement");
    compat.set(version,planned);
  }
  const unsupported = [
    {...preflight,version:"1.21.5"},
    {...preflight,version:"1.21.1",driverMode:"in_jvm_player_agent"},
    {...preflight,version:"1.21.1",driverMode:"external_bridge"},
    {...preflight,platform:"neoforge",version:"1.20.5"},
  ];
  for (const args of unsupported) {
    const refused = cli(args,false);
    assert.equal(refused.planContract.status,"unsupported");
    assert.ok(refused.planContract.issues.some(i=>i.code==="GUI_TRANSFER_UNSUPPORTED"),JSON.stringify(refused.planContract.issues));
    assert.deepEqual(refused.planContract.executablePlan,[]);
    assert.equal(refused.files,undefined);
  }
  const defaults = cli(base,true);
  const defaultJava = Object.entries(defaults.files).filter(([p])=>p.endsWith(".java")).map(([,text])=>text).join("\n");
  for (const step of ["wait 40", "mark smoke:move", "mark smoke:break", "mark smoke:gui", "shot testId=smoke"]) {
    assert.ok(defaultJava.includes(JSON.stringify(step)), "default smoke missing "+step);
  }

  const transport = new StdioClientTransport({command:process.execPath,args:[join(cwd,"dist","index.js")],cwd,env,stderr:"pipe"});
  const client = new Client({name:"playtest-contract-fixture",version:"1"},{capabilities:{}});
  try {
    await client.connect(transport);
    const mcp = async (args, ok) => {
      const out = await client.callTool({name,arguments:args});
      assert.equal(Boolean(out.isError),!ok);
      return JSON.parse(out.content.find(part=>part.type==="text").text);
    };
    assert.deepEqual((await mcp(preflight,true)).planContract,c);
    for (const [version,contract] of compat) {
      assert.deepEqual((await mcp({...preflight,version},true)).planContract,contract);
    }
    for (const args of unsupported) {
      assert.ok((await mcp(args,false)).planContract.issues.some(i=>i.code==="GUI_TRANSFER_UNSUPPORTED"));
    }
    assert.equal((await mcp({...preflight,plan:invalid[0]},false)).planContract.status,"invalid");
    assert.equal((await mcp(legacyForge,false)).planContract.status,"unsupported");

    // A ready plan still cannot be emitted as an exclusive near-live session.
    const rejected = await mcp({...base,plan,liveSessionId:"12345678-1234-4321-8765-123456789abc"},false);
    assert.equal(rejected.ok,false);
    assert.equal(rejected.planContract.status,"ready");
    assert.match(rejected.errors[0],/^LIVE_UNSUPPORTED:/);
    assert.equal(rejected.files,undefined);
    const generated = await client.callTool({name,arguments:{...base,plan}});
    assert.equal(generated.isError,undefined);
    assert.ok(JSON.parse(generated.content[0].text).files["playtest/PlaytestQaDriver.java"]);

    const warmup = await client.callTool({name:"get_server_status",arguments:{warmup:true}});
    assert.equal(warmup.isError,true);
    const warmupError = JSON.parse(warmup.content[0].text);
    assert.equal(warmupError.ok,false);
    assert.equal(warmupError.action.code,"VERSION_REQUIRED");
    assert.equal(warmupError.action.relatedTools[0],"detect_mod_project");
    const lookup = await client.callTool({name:"query_registry",arguments:{query:"minecraft:stone"}});
    assert.equal(lookup.isError,undefined);
    const lookupResult = JSON.parse(lookup.content[0].text);
    assert.equal(lookupResult.found,false);
    assert.equal(lookupResult.action.code,"VERSION_REQUIRED");
  } finally {
    await transport.close();
  }
});

test("script stop publishes one terminal round and never resumes watching", {timeout:60_000}, t=>{
  // Replay the exact emitted switch arm and terminal publisher, without a client, a window or OS input.
  const java=process.env.MC_SKILL_TEST_JAVA || "java";
  const ver=spawnSync(java,["-version"],{encoding:"utf8",windowsHide:true,timeout:5000});
  const major=Number(/version "(\d+)/.exec((ver.stderr||"")+(ver.stdout||""))?.[1]);
  if(ver.status!==0 || !(major>=17))return t.skip("requires local Java 17+ for source-file replay");
  const root=realpathSync.native(tmpdir()),dir=mkdtempSync(join(root,"mc-skill-plan-stop-"));
  try {
    for(const watchPlan of [false,true]){
      const j=cli({...base,watchPlan,plan:["mark before","stop"]},true).files["playtest/PlaytestQaDriver.java"];
      const method=name=>{
        const start=j.search(new RegExp("    private static (?:void|String) "+name+"\\("));
        const end=j.indexOf("\n    }",start);
        assert.ok(start>=0 && end>start,"missing generated method "+name);return j.slice(start,end+6);
      };
      const stop=j.slice(j.indexOf('                case "stop":'),j.indexOf('                case "intent":'));
      assert.match(stop,/case "stop":/);
      const assertion=j.slice(j.indexOf('                case "assert":'),j.indexOf('                case "waitfor":'));
      const failBody=method("failIntent").match(/if \(!activeIntentFromMailbox\) \{[\s\S]*?return;\s*\}/)?.[0];
      assert.ok(failBody);
      // Guard the preceding assertion's independent, terminal failure path as well.
      assert.match(j,/if \(!av\.ok\) \{\s*writeState\(client, player\);\s*failIntent\(client, player, "assert_failed", [^;]+;\s*return;/);
      assert.match(j,/if \(name\.equals\("stop"\)\) \{\s*finish\(true, "intent stop/);
      writeFileSync(join(dir,"Replay.java"),`import java.nio.file.*; import java.nio.charset.StandardCharsets; import java.io.*;
class Replay {
  static String EVIDENCE_DIR,EXIT_CODE_FILE="exit-code.txt",roundId="r",activeIntent="",INTENT_LOG="";
  static StringBuilder QA=new StringBuilder(); static String[] plan,savedPlan; static Object mc=new Object();
  static int roundNo=1,stepIdx,savedStepIdx,intentsThisRound,stepTicks,ticks;
  static java.util.Set<String> held=new java.util.HashSet<>(java.util.List.of("forward","attack","use"));
  static boolean WATCH_PLAN=${watchPlan},done,registered=true,roundActive=true;
  static void log(String s){QA.append(s).append("\\n");} static Object client0Screen(){return null;}
  static void clientSetScreenNull(){throw new AssertionError();} static void press(Object c,String k,boolean down){
    if(down)throw new AssertionError("stop pressed a key"); held.remove(k);
  }
  static String stateJson(){return "{}";} static void next(){stepIdx++;stepTicks=0;}
  ${["nl","jsonEsc","releaseAll","writeEvidenceAtomically","publishRoundStatus","finish"].map(method).join("\n")}
  static class Verdict {boolean ok=false;String detail="fixture assertion fails";}
  static Verdict condEval(Object p,String k,String o){return new Verdict();} static void writeState(Object c,Object p){}
  static void failIntent(Object c,Object p,String kind,String detail){boolean activeIntentFromMailbox=false;${failBody}throw new AssertionError();}
  static void runStep(){Object client=mc,player=null;String rest="moved";switch(plan[stepIdx]){${assertion}${stop} default: throw new AssertionError();}}
  public static void main(String[] args)throws Exception{
    EVIDENCE_DIR=args[0];plan=args[1].equals("last")?new String[]{"mark before","stop"}:new String[]{"mark before","stop","assert remaining"};
    boolean priorFailure=args[1].equals("assertion"); if(priorFailure)plan=new String[]{"assert","stop"};
    stepIdx=priorFailure?0:1;Files.createDirectories(Path.of(EVIDENCE_DIR));publishRoundStatus(Path.of(EVIDENCE_DIR),"running",null);
    runStep();
    if(!Files.exists(Path.of(EVIDENCE_DIR,EXIT_CODE_FILE)))throw new AssertionError("script stop left the round running without an exit code");
    if(roundActive||!held.isEmpty())throw new AssertionError("terminal cleanup incomplete");
    if(!priorFailure && (!done||!registered))throw new AssertionError("explicit stop did not seal driver");
    if(priorFailure && done==WATCH_PLAN)throw new AssertionError("ordinary failing round changed watch semantics");
  }
}`);
      for(const [mode,ok,n,progress] of [["last",true,2,2],["early",false,3,2],["assertion",false,2,0]]){
        const out=join(dir,String(watchPlan)+"-"+mode);
        const r=spawnSync(java,["-Djava.awt.headless=true","Replay.java",out,mode],{cwd:dir,encoding:"utf8",timeout:12_000,windowsHide:true});
        assert.equal(r.error,undefined);assert.equal(r.status,0,r.stderr+r.stdout);
        assert.deepEqual(JSON.parse(readFileSync(join(out,"round-status.json"),"utf8")),{roundId:"r",phase:"complete",exitCode:ok?0:1});
        const rows=readFileSync(join(out,"rounds.jsonl"),"utf8").trim().split(/\r?\n/).map(JSON.parse);
        assert.equal(rows.length,1);assert.equal(rows[0].ok,ok);assert.equal(rows[0].steps,n);assert.equal(rows[0].done,progress);
      }
    }
  }finally{
    const checked=realpathSync.native(dir);
    assert.equal(dirname(checked),root);assert.match(basename(checked),/^mc-skill-plan-stop-[a-zA-Z0-9]+$/);
    rmSync(checked,{recursive:true,force:true});
  }
});
