import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import assert from "node:assert/strict";
import { test } from "node:test";
import { findJavacs, pickJavac } from "./scripts/_lib/find-javac.mjs";
import { renderLegacyGui125Pilot } from "./dist/generators/playtest-legacy-gui125.js";

const config={roundId:"48bfbdd1-81d9-4ab3-b598-ce5b112bb1f2",slot:2,itemId:4,damage:0,slotDelta:-2,inventoryDelta:2};
test("emitted legacy model counts distinct game ticks and rejects missing transfer evidence", {timeout:45000}, t => {
  const files=renderLegacyGui125Pilot(config);
  assert.ok(files["mod_bandd_gui_pilot.java"].includes("setInGameHook(this,true,false)"));
  const src=files["LegacyGui125Pilot.java"];
  assert.ok(src.includes("mc.h.V") && src.includes("mc.c.a(window,SLOT,0,true,mc.h)"));
  assert.match(src, /\baan item=selected\.b\(\);/);
  assert.doesNotMatch(src, /\bd\.a\(SLOT\)/);
  assert.throws(()=>renderLegacyGui125Pilot({...config,inventoryDelta:3}));
  const model=src.split("// MODEL START")[1].split("// MODEL END")[0];
  const opt=process.env.MC_SKILL_TEST_JAVA;
  const selected=opt ? null : pickJavac(21,{list:findJavacs({roots:[join(homedir(),".gradle","jdks")]})}) || pickJavac(21);
  if(!opt && !selected) return t.skip("JDK 21+ unavailable");
  const java=opt || join(dirname(selected.path),process.platform==="win32"?"java.exe":"java");
  const parent=realpathSync(tmpdir()), dir=mkdtempSync(join(parent,"legacy-125-model-"));
  try {
    writeFileSync(join(dir,"Replay.java"),`class Replay {
${model}
  static void check(boolean v){if(!v)throw new AssertionError();}
  public static void main(String[] args){
    check(Model.fresh(0) && Model.fresh(20000) && !Model.fresh(-1) && !Model.fresh(20001));
    Model m=new Model(-2,2);
    check(!m.start(9,1,5)); check(m.start(10,4,5)); check(!m.start(10,4,5));
    for(int i=0;i<8;i++)check(m.observe(10,true,2,7)==null);
    check(m.stable==0); check(m.observe(11,true,2,7)==null);
    for(int i=0;i<8;i++)check(m.observe(11,true,2,7)==null);
    check(m.stable==1); check(m.observe(12,true,2,7)==null);
    check("observed".equals(m.observe(13,true,2,7)));
    m=new Model(-2,2); check(m.start(10,4,5));
    check("unverified".equals(m.observe(11,false,2,7)));
    m=new Model(-2,2); check(m.start(10,4,5));
    check("unverified".equals(m.observe(9,true,2,7)));
    m=new Model(-2,2); check(m.start(10,4,5));
    for(int tick=11;tick<30;tick++)check(m.observe(tick,true,4,5)==null);
    check("failed".equals(m.observe(30,true,4,5)));
    m=new Model(-2,2); check(m.start(10,4,5));
    for(int tick=11;tick<30;tick++)check(m.observe(tick,true,2,5)==null);
    check("failed".equals(m.observe(30,true,2,5)));
  }
}
`);
    const result=spawnSync(java,["Replay.java"],{cwd:dir,encoding:"utf8",timeout:15000,windowsHide:true});
    assert.equal(result.error,undefined);
    assert.equal(result.status,0,result.stderr);
  } finally {
    const actual=realpathSync(dir);
    assert.equal(actual,dir);
    assert.equal(dirname(actual),parent);
    assert.match(basename(actual),/^legacy-125-model-[a-zA-Z0-9]+$/);
    rmSync(actual,{recursive:true,force:true});
  }
});
