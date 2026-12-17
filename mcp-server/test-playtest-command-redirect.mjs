import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync,realpathSync,rmSync,writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename,dirname,join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { findJavacs,pickJavac } from "./scripts/_lib/find-javac.mjs";
const here=dirname(fileURLToPath(import.meta.url));
const run=(file,args,cwd=here)=>{
  const r=spawnSync(file,args,{cwd,windowsHide:true,encoding:"utf8",timeout:20000,maxBuffer:8*1024*1024,
    env:{...process.env,MC_SKILL_SKIP_DOWNLOAD:"1",MC_SKILL_SKIP_DATA_DOWNLOAD:"1",NO_UPDATE_NOTIFIER:"1"}});
  assert.equal(r.error,undefined);
  assert.equal(r.status,0,r.stderr);
  return r.stdout;
};
const extractor=(platform,version)=>{
  const r=JSON.parse(run(process.execPath,[join(here,"dist","cli.js"),"generate_playtest_driver","--platform="+platform,
    "--version="+version,"--driverMode=temporary_client_tick_driver",'--plan=["cmd tp @s"]'])).result;
  const java=r.files["playtest/PlaytestQaDriver.java"]??r.code;
  const m=java?.match(/String parseErr = !pr[.]getExceptions\(\)[.]isEmpty\(\)[\s\S]*?;\s*if \(parseErr != null\)/);
  assert.ok(m,"The generated command precheck must be directly tested");
  return m[0].slice(0,m[0].lastIndexOf("if (parseErr")).trim();
};
const cmds=[["neoforge","1.21.11"],["fabric","1.18.2"]];
test("actual CLI command generation checks the final executable Brigadier context",()=>{
  for(const [l,v] of cmds){
    const check=extractor(l,v);
    assert.ok(check.includes("getLastChild().getCommand()"));
    assert.ok(check.includes("getReader().getRemaining()"));
  }
});
test("the exact live-generated predicate accepts a real redirect and keeps invalid commands blocked", t=>{
  if(!process.env.MC_SKILL_TEST_BRIGADIER_JAR)return t.skip("Provide the offline exact Mojang Brigadier JAR to run the native command replay.");
  const lib=realpathSync.native(process.env.MC_SKILL_TEST_BRIGADIER_JAR);
  const jdk=pickJavac(21,{list:findJavacs()}); assert.ok(jdk);
  const java=join(dirname(jdk.path),"java"+(process.platform==="win32"?".exe":""));
  const parent=realpathSync.native(tmpdir()), tmp=realpathSync.native(mkdtempSync(join(parent,"mc-skill-command-redirect-")));
  try {
    const [n,f]=cmds.map(([l,v])=>extractor(l,v));
    const file=join(tmp,"RedirectReplay.java");
    writeFileSync(file,[
      "import com.mojang.brigadier.*; import com.mojang.brigadier.builder.LiteralArgumentBuilder;",
      "class RedirectReplay {",
      "static String neo(ParseResults<String> pr){"+n+" return parseErr;}",
      "static String yarn(ParseResults<String> pr){"+f+" return parseErr;}",
      "static void check(boolean x,String reason){if(!x)throw new AssertionError(reason);}",
      'public static void main(String[] args)throws Exception{var d=new CommandDispatcher<String>();',
      'var target=d.register(LiteralArgumentBuilder.<String>literal("teleport").then(LiteralArgumentBuilder.<String>literal("@s").executes(c->7)));',
      'd.register(LiteralArgumentBuilder.<String>literal("tp").redirect(target));',
      'var p=d.parse("tp @s","fixture"); check(p.getContext().getCommand()==null,"alias test must exercise the root mismatch");',
      'check(neo(p)==null && yarn(p)==null && d.execute(p)==7,"real executable redirect");',
      'p=d.parse("teleport @s","fixture"); check(neo(p)==null && yarn(p)==null && d.execute(p)==7,"canonical command still works");',
      'for(String bad:new String[]{"missing","tp","tp invalid","tp @s invalid"}){var q=d.parse(bad,"fixture"); check(neo(q)!=null&&yarn(q)!=null,"incomplete or trailing input accepted: "+bad);}',
      "}}"
    ].join("\n"));
    run(jdk.path,["--release","21","-proc:none","-encoding","UTF-8","-cp",lib,"-d",tmp,file],tmp);
    run(java,["-cp",[tmp,lib].join(process.platform==="win32"?";":":"),"RedirectReplay"],tmp);
  }finally{
    const checked=realpathSync.native(tmp);
    assert.equal(checked,tmp);assert.equal(dirname(checked),parent);
    assert.ok(basename(checked).startsWith("mc-skill-command-redirect-"));
    rmSync(checked,{recursive:true,force:true});
  }
});
