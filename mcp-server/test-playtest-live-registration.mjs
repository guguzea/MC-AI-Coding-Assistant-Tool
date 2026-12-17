import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename,dirname,join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findJavacs,pickJavac } from "./scripts/_lib/find-javac.mjs";

const here=dirname(fileURLToPath(import.meta.url));
function run(bin,args,cwd,env=process.env) {
  const p=spawnSync(bin,args,{cwd,env,encoding:"utf8",windowsHide:true,timeout:25_000,maxBuffer:15*1024*1024});
  assert.equal(p.error,undefined);
  assert.equal(p.status,0,p.stdout?.slice(-1600)+"\n"+p.stderr);
  return p.stdout;
}
const cli= (extra) => {
  const base=["generate_playtest_driver","--platform=fabric","--version=1.21.11","--driverMode=temporary_client_tick_driver"];
  const p=JSON.parse(run(process.execPath,[join(here,"dist","cli.js"),...base,...extra],here,
    {...process.env,MC_SKILL_SKIP_DOWNLOAD:"1",MC_SKILL_SKIP_DATA_DOWNLOAD:"1",NO_UPDATE_NOTIFIER:"1"}));
  assert.equal(p.success,true);
  return p.result.files["playtest/PlaytestQaDriver.java"];
};
function register(source) {
  const start=source.indexOf("    public static void register() {");
  const end=source.indexOf("\n    }\n",start);
  assert.ok(start>=0 && end>start);
  return source.slice(start,end+6);
}
function evidence(source) {
  const x=source.match(/private static final String EVIDENCE_DIR = ("[^"\r\n]+");/);
  assert.ok(x);
  return x[1];
}
test("actual CLI keeps default near-live registration out of scripted evidence; old scripted registration is intact",
  {timeout:60_000}, t=>{
  const near=cli(["--liveSessionId="+randomUUID()]), scripted=cli(["--evidenceDir=script-proof"]);
  assert.match(near,/PlaytestLive\.tick/);
  assert.doesNotMatch(register(near),/beginRoundEvidence|Path\.of/);
  assert.match(register(scripted),/beginRoundEvidence\(Path\.of\(EVIDENCE_DIR\), EXIT_CODE_FILE\)/);
  const jdk=pickJavac(17,{list:findJavacs()});
  if(!jdk) return t.skip("Source emission verified; JVM fixture requires JDK17+.");
  const java=join(dirname(jdk.path),"java"+(process.platform==="win32"?".exe":""));
  const parent=realpathSync.native(tmpdir()), tmp=realpathSync.native(mkdtempSync(join(parent,"mc-live-register-")));
  try {
    for(const [source,isLive] of [[near,true],[scripted,false]]) {
      const klass="PlaytestQaDriver";
      const src=[
        "import java.nio.file.*;",
        "class "+klass+" {",
        "private static final String EVIDENCE_DIR="+evidence(source)+";",
        'private static final String EXIT_CODE_FILE="exit-code.txt", EXPECT_ITEM="";',
        "private static final int EXPECT_SLOT=0; private static final boolean USE_INTERPRETER=true;",
        "private static final String[] PLAN={};",
        "private static boolean registered; private static int beginCount, tickCount; private static Path begun;",
        "static boolean beginRoundEvidence(Path p,String ignored){beginCount++;begun=p;return true;}",
        "static class Game{}",
        "static class ClientTickEvents{static final Hook END_CLIENT_TICK=new Hook();}",
        "static class Hook{java.util.function.Consumer<Game> callback; void register(java.util.function.Consumer<Game> f){if(callback!=null)throw new AssertionError(); callback=f;}}",
        "static class ClientReceiveMessageEvents{static final Handler GAME=new Handler();}",
        "static class Message{String getString(){return \"\";}} static class Handler{void register(java.util.function.BiConsumer<Message,Boolean> ignored){}}",
        'static String lastGameMessage; static void onInterpTick(Game g){tickCount++;} static void onEndTick(Game g){tickCount++;} static void log(String msg){}',
        register(source),
        "public static void main(String[] a){",
        isLive ? 'if(System.getProperty("os.name").startsWith("Windows")) { try {Path.of(EVIDENCE_DIR);throw new AssertionError("Windows rejects the legacy placeholder");}catch(InvalidPathException expected){} }' : "",
        'register();register(); ClientTickEvents.END_CLIENT_TICK.callback.accept(new Game());',
        'if(!registered||tickCount!=1||beginCount!='+(isLive?0:1)+')throw new AssertionError("unexpected registration calls");',
        isLive ? '' : 'if(!Path.of("script-proof").equals(begun)) throw new AssertionError("script evidence path changed");',
        "} }",
      ].join("\n");
      writeFileSync(join(tmp,klass+".java"),src);
      run(jdk.path,["--release","17","-proc:none","-encoding","UTF-8","-d",tmp,join(tmp,klass+".java")],tmp);
      run(java,["-cp",tmp,klass],tmp);
    }
  } finally {
    const path=realpathSync.native(tmp);
    assert.equal(path,tmp);assert.equal(dirname(path),parent);
    assert.ok(basename(path).startsWith("mc-live-register-"));
    rmSync(path,{recursive:true,force:true});
  }
});
