import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { basename, dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { findJavacs, pickJavac } from "./scripts/_lib/find-javac.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const name = "generate_playtest_driver";
const roundId = "5919ac3f-b377-4288-ade1-fa33aeac1f7c";
const legacyGuiPilot = { roundId, slot: 2, itemId: 1, damage: 0, slotDelta: -1, inventoryDelta: 1 };
const args = { platform: "modloader", version: "1.2.5", legacyGuiPilot };
const env = { ...process.env, MC_SKILL_SKIP_DOWNLOAD: "1", MC_SKILL_SKIP_DATA_DOWNLOAD: "1", NO_UPDATE_NOTIFIER: "1" };
const prefix = "playtest/legacy-gui-pilot/";

function cli(a, ok) {
  const p = spawnSync(process.execPath, [join(here, "dist", "cli.js"), name,
    ...Object.entries(a).map(([k,v]) => "--" + k + "=" + (typeof v === "object" ? JSON.stringify(v) : v))],
    { cwd: here, env, windowsHide: true, encoding: "utf8", timeout: 30_000, maxBuffer: 15 * 1024 * 1024 });
  assert.equal(p.error, undefined);
  assert.equal(p.status, ok ? 0 : 1, p.stdout?.slice(0, 3000) + "\n" + p.stderr);
  const output = JSON.parse(p.stdout);
  assert.equal(output.success, ok);
  return output.result;
}

test("actual CLI/MCP emit isolated opt-in pilot; existing GUI matrix stays nonpassing at 1.2.5", {timeout:120_000}, async () => {
  const out = cli(args,true);
  assert.equal(out.runtimeVerification, "not_run");
  assert.equal(out.pilot,true);
  const contract = JSON.parse(out.files[prefix+"contract.json"]);
  assert.equal(contract.identity,"numeric_item_id_and_damage");
  assert.equal(contract.roundId,roundId);
  assert.equal(contract.damage,0);
  assert.match(out.files[prefix+"mod_bandd_gui_pilot.java"],/onTickInGame/);
  assert.match(out.files[prefix+"LegacyGui125Pilot.java"],/\.V\b/);
  for(const wrong of [
    {...args,version:"1.5.2"}, {...args,version:"1.6.2"}, {...args,platform:"rift",version:"1.13.2"},
    {...args,write:true}, {...args,plan:["gui"]}, {...args,legacyGuiPilot:{...legacyGuiPilot,inventoryDelta:2}},
    {...args,guiCoverageOnly:true}, {...args,liveCoverageOnly:true}, {...args,liveSessionId:roundId},
  ]) assert.equal(cli(wrong,false).code, "LEGACY_GUI_PILOT_UNSUPPORTED");
  const matrix = cli({platform:"fabric",version:"1.21.11",guiCoverageOnly:true},true);
  assert.equal(matrix.count,58);
  assert.equal(matrix.coverage.filter(x=>x.guiTransfer==="implemented").length,54);
  assert.equal(matrix.coverage.find(x=>x.platform==="modloader"&&x.version==="1.2.5").guiTransfer,"different_client_route");

  const transport = new StdioClientTransport({ command: process.execPath, args: [join(here,"dist","index.js")], cwd:here, env, stderr:"pipe" });
  const client = new Client({name:"legacy-gui-pilot-fixture",version:"1.0.0"},{capabilities:{}});
  try {
    await client.connect(transport);
    const reply = await client.callTool({name,arguments:args});
    assert.equal(Boolean(reply.isError),false);
    assert.deepEqual(JSON.parse(reply.content.find(x=>x.type==="text").text),out);
    for(const mixed of [{write:true},{liveCoverageOnly:true},{liveSessionId:roundId}]) {
      const rejected=await client.callTool({name,arguments:{...args,...mixed}});
      assert.equal(rejected.isError,true);
      const body=JSON.parse(rejected.content.find(x=>x.type==="text").text);
      assert.equal(body.ok,false);
      assert.equal(body.code,"LEGACY_GUI_PILOT_UNSUPPORTED");
      assert.equal(body.files,undefined);
    }
  } finally { await transport.close(); }
});

test("an experimental pilot receipt cannot make the normal Playtest verdict green", () => {
  const parent = realpathSync.native(os.tmpdir());
  const temp = mkdtempSync(join(parent,"mc-legacy-gui125-inspect-"));
  try {
    writeFileSync(join(temp,roundId+".receipt.json"),JSON.stringify({
      schema:"mc-skill/legacy-gui-pilot@1",roundId,status:"observed",stableTicks:3,
    }),"utf8");
    const p=spawnSync(process.execPath,[join(here,"dist","cli.js"),"inspect_playtest_evidence","--evidenceDir="+temp],
      {cwd:here,env:{...env,MC_SKILL_PLAYTEST_ALLOW:"1",MC_SKILL_PLAYTEST_ROOT:temp},encoding:"utf8",windowsHide:true,timeout:30000});
    assert.equal(p.status,1,p.stdout+"\n"+p.stderr);
    const out=JSON.parse(p.stdout);
    assert.equal(out.success,false);
    assert.equal(out.result.verdict,"inconclusive");
  } finally {
    const p = realpathSync.native(temp);
    if(dirname(p)!==parent || !basename(p).startsWith("mc-legacy-gui125-inspect-")) throw Error("Unsafe fixture cleanup path");
    rmSync(p,{recursive:true,force:true});
  }
});

test("official 1.2.5 bytecode accepts the generated native helper and the standalone callback signature", {timeout:60_000}, t => {
  const jar = process.env.MC_SKILL_LEGACY125_CLIENT_JAR;
  const lwjgl = process.env.MC_SKILL_LEGACY125_LWJGL_JAR;
  if (!jar || !lwjgl) return t.skip("Set MC_SKILL_LEGACY125_CLIENT_JAR and MC_SKILL_LEGACY125_LWJGL_JAR to the exact official artifacts; no artifact is downloaded.");
  const windowApi = readFileSync(lwjgl);
  assert.equal(windowApi.length,994633);
  assert.equal(createHash("sha1").update(windowApi).digest("hex"),"5654d06e61a1bba7ae1e7f5233e1106be64c91cd");
  const bytes = readFileSync(jar);
  assert.equal(bytes.length,4032098,"unexpected exact client size");
  assert.equal(createHash("sha1").update(bytes).digest("hex"),"4a2fac7504182a97dcbcd7560c6392d7c8139928");
  const jdk = pickJavac(17,{list:findJavacs()});
  assert.ok(jdk,"JDK 17+ required for offline --release 8 compilation");
  const out = cli(args,true);
  const parent = realpathSync.native(os.tmpdir());
  const temp = mkdtempSync(join(parent,"mc-legacy-gui125-"));
  try {
    for (const f of ["LegacyGui125Pilot.java","mod_bandd_gui_pilot.java"]) writeFileSync(join(temp,f),out.files[prefix+f],"utf8");
    // A compilation signature stub for the external ModLoader loader is NOT a loader runtime test.
    writeFileSync(join(temp,"BaseMod.java"),"import net.minecraft.client.Minecraft; abstract class BaseMod { public abstract String getVersion(); public abstract void load(); public boolean onTickInGame(float partial, Minecraft mc){return true;} }","utf8");
    writeFileSync(join(temp,"ModLoader.java"),"class ModLoader { static void setInGameHook(BaseMod mod,boolean enabled,boolean viaClock) {} }","utf8");
    const p = spawnSync(jdk.path,["--release","8","-proc:none","-encoding","UTF-8","-cp",[jar,lwjgl].map(p=>realpathSync.native(p)).join(process.platform==="win32" ? ";" : ":"),"-d",temp,
      "LegacyGui125Pilot.java","mod_bandd_gui_pilot.java","BaseMod.java","ModLoader.java"],
      {cwd:temp,encoding:"utf8",timeout:30_000,windowsHide:true});
    assert.equal(p.error,undefined);
    assert.equal(p.status,0,p.output.join("\n"));
  } finally {
    const p = realpathSync.native(temp);
    if(dirname(p)!==parent || !basename(p).startsWith("mc-legacy-gui125-")) throw Error("Unsafe fixture cleanup path");
    rmSync(p,{recursive:true,force:true});
  }
});
