import { spawnSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const cwd = dirname(fileURLToPath(import.meta.url));
const name = "generate_playtest_driver";
const transfer = "gui_transfer slot=2 item=example:output slotDelta=-1 inventoryDelta=1 timeout=80";
const plan = ["# comment", "mark old:case", "gui", transfer];
const base = { platform:"fabric", version:"1.21.11", driverMode:"temporary_client_tick_driver" };
const preflight = {...base, preflightOnly:true, plan};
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
  const legacyForge = {...preflight,platform:"forge",version:"1.20.1"};
  assert.equal(cli(legacyForge,false).planContract.status,"unsupported");
  assert.equal(cli({...preflight,plan:["mark old:case","gui"]},true).planContract.status,"ready");

  const driver = cli({...base,plan},true);
  assert.deepEqual(JSON.parse(driver.files["playtest/step-contract.json"]),c);
  const java = Object.entries(driver.files).filter(([p])=>p.endsWith(".java")).map(([,text])=>text).join("\n");
  for (const step of c.executablePlan) assert.ok(java.includes(JSON.stringify(step)),"generated plan lacks "+step);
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
    assert.equal((await mcp({...preflight,plan:invalid[0]},false)).planContract.status,"invalid");
    assert.equal((await mcp(legacyForge,false)).planContract.status,"unsupported");
  } finally {
    await transport.close();
  }
});
