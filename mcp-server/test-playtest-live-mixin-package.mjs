import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here=dirname(fileURLToPath(import.meta.url));
const args=["generate_playtest_driver","--platform=fabric","--version=1.21.11",
  "--driverMode=temporary_client_tick_driver","--modId=livefixture"];
const c=(...flags)=>{
  const p=spawnSync(process.execPath,[join(here,"dist","cli.js"),...args,...flags],{
    cwd:here,env:{...process.env,MC_SKILL_SKIP_DOWNLOAD:"1",MC_SKILL_SKIP_DATA_DOWNLOAD:"1"},
    encoding:"utf8",windowsHide:true,timeout:25000,maxBuffer:10*1024*1024,
  });
  assert.equal(p.error,undefined);assert.equal(p.status,0,p.stdout?.slice(-1500)+"\n"+p.stderr);
  const out=JSON.parse(p.stdout);assert.equal(out.success,true);
  return out.result.files;
};
test("standalone live generator reserves only the Mixin leaf package; normal driver and script remain loadable",()=>{
  const live=c("--liveSessionId=43e622c4-1826-432b-a45f-ecf3f327b272");
  const config=JSON.parse(live["playtest/mc-skill-playtest-live-frame.mixins.json"]);
  assert.deepEqual(config.client,["PlaytestLiveFrameMixin"]);
  const mixinKey="playtest/mixin/PlaytestLiveFrameMixin.java";
  assert.ok(live[mixinKey]);
  assert.equal(live["playtest/PlaytestLiveFrameMixin.java"],undefined,"old placement reserves the wrong package");
  const pkg=txt=>txt.match(/^package ([A-Za-z0-9_.]+);/m)?.[1];
  const caller=pkg(live["playtest/PlaytestQaDriver.java"]);
  const runtime=pkg(live["playtest/PlaytestLive.java"]);
  assert.ok(caller && runtime);
  assert.equal(runtime,caller);
  assert.equal(config.package,caller+".mixin");
  assert.equal(pkg(live[mixinKey]),config.package);
  const covered=Object.entries(live).filter(([file,src])=>file.endsWith(".java") &&
    (pkg(src)===config.package || pkg(src)?.startsWith(config.package+"."))).map(([file])=>file);
  assert.deepEqual(covered,[mixinKey],"Mixin reserves only the Mixin class package; normal entrypoints must not live in it");
  assert.match(live[mixinKey],/\bimport [A-Za-z0-9_.]+\.PlaytestLive;/);
  assert.match(live["playtest/PlaytestQaDriver.java"],/\blive session registered/);
  const script=c("--evidenceDir=script-proof");
  assert.equal(script[mixinKey],undefined);
  assert.equal(script["playtest/mc-skill-playtest-live-frame.mixins.json"],undefined);
  assert.match(script["playtest/PlaytestQaDriver.java"],/beginRoundEvidence\(Path\.of\(EVIDENCE_DIR\), EXIT_CODE_FILE\)/);
});
