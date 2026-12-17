import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, realpathSync, rmSync } from "node:fs";
import { resolve, join, dirname, basename } from "node:path";
import { homedir, tmpdir } from "node:os";
import { test } from "node:test";
import assert from "node:assert/strict";
import { findJavacs, javacMajor, pickJavac } from "./scripts/_lib/find-javac.mjs";
import { renderPlaytestLiveJava } from "./dist/generators/playtest-live-client.js";

test("the generated Java live state machine replays local control and fail-closed stops", {timeout:45_000}, t => {
  const suffix=process.platform==="win32"?".exe":"";
  let java=process.env.MC_SKILL_TEST_JAVA;
  if (!java) {
    const homeJavac=process.env.JAVA_HOME && join(process.env.JAVA_HOME,"bin","javac"+suffix);
    const pathMajor=javacMajor("javac"+suffix);
    const selected=homeJavac && javacMajor(homeJavac)>=21 ? {path:homeJavac}
      : pathMajor>=21 ? {path:"javac"+suffix}
      : pickJavac(21,{list:findJavacs({roots:[join(homedir(),".gradle","jdks")]})}) || pickJavac(21);
    if(!selected) return t.skip("JDK 21+ unavailable; set MC_SKILL_TEST_JAVA");
    java=join(dirname(selected.path),"java"+suffix);
  }
  const available=spawnSync(java,["-version"],{encoding:"utf8",timeout:8000,windowsHide:true});
  assert.equal(available.status,0,available.stderr);
  const version=/version "([0-9]+)/.exec(available.stderr+available.stdout);
  assert.ok(version && Number(version[1])>=21,"expected JDK 21+ launcher");
  const emitted=renderPlaytestLiveJava("example");
  const engine=emitted.split("// ENGINE START")[1]?.split("// ENGINE END")[0];
  assert.ok(engine?.includes("class Engine"));
  const mailbox = emitted.slice(emitted.indexOf("  static Map<String,String> claim("), emitted.indexOf("  static Map<String,String> read("));
  assert.ok(mailbox.includes("ATOMIC_MOVE"));
  const parent=realpathSync(tmpdir()), dir=mkdtempSync(join(parent,"mc-live-replay-"));
  try {
    const file=join(dir,"Replay.java");
    writeFileSync(file,`import java.util.*;
import java.io.*;
import java.nio.file.*;
import static java.nio.file.LinkOption.*;
import static java.nio.file.StandardCopyOption.*;
class Replay {
${engine}
${mailbox}
  static Map<String,String> read(Path p) throws IOException {return Map.of("receipt",Files.readString(p));}
  static final class V implements View {
    boolean safe=true; double x=0,y=0,z=0,heading=0; String key;
    public boolean safe(){return safe;}
    public Position position(){return new Position(x,y,z);}
    public double yaw(){return heading;}
    public boolean hold(String k){if(key!=null)return false;key=k;return true;}
    public void release(){key=null;}
  }
  static final Lease L=new Lease("s","r",1);
  static Action action(String id,long n,long seen){return new Action("s","r",id,n,seen,"forward",1);}
  static void check(boolean ok){if(!ok)throw new AssertionError();}
  public static void main(String[] args) throws IOException {
    Path root=Files.createDirectory(Path.of("mailbox")); Path request=root.resolve("request.json");
    Files.writeString(request,"first"); check(claim(root).get("receipt").equals("first")); check(claim(root)==null);
    Files.writeString(request,"second",StandardOpenOption.CREATE_NEW); check(claim(root).get("receipt").equals("second"));
    try(var files=Files.list(root)){check(files.count()==0);}
    V v=new V(); Engine waiting=new Engine("s","r");
    check(waiting.turn(v,null,null,null,1).phase().equals("waiting"));
    check(waiting.turn(v,null,null,null,6_000_000_000L).phase().equals("waiting"));
    check(waiting.turn(v,null,L,null,6_000_000_001L).phase().equals("ready"));
    Engine e=new Engine("s","r");
    var o=e.turn(v,null,null,null,0);
    check(o.phase().equals("waiting"));
    o=e.turn(v,null,L,null,1);
    check(o.phase().equals("ready"));
    o=e.turn(v,new Action("s","other","x",1,o.seq(),"forward",1),L,null,2);
    check(v.key==null);
    for(int i=0;i<9;i++)o=e.turn(v,null,L,null,3+i);
    o=e.turn(v,action("stale",1,1),L,null,13);
    check(v.key==null && o.nextActionSeq()==1);
    o=e.turn(v,action("one",1,o.seq()),L,null,14);
    check(o.phase().equals("busy") && v.key.equals("forward") && o.receipt()==null);
    v.z=0.25;
    o=e.turn(v,action("one",1,o.seq()),L,null,15);
    check(v.key==null && o.receipt().status().equals("observed") && o.receipt().after().z()==0.25);
    o=e.turn(v,action("one",2,o.seq()),L,null,16);
    check(v.key==null && o.nextActionSeq()==2);
    o=e.turn(v,action("two",2,o.seq()),L,null,17);
    check(v.key!=null);
    v.y=1;
    o=e.turn(v,null,L,null,18);
    check(o.receipt().status().equals("failed") && v.key==null);
    o=e.turn(v,action("three",3,o.seq()),L,null,19);
    o=e.turn(v,action("four",4,o.seq()),L,new Stop("s","r"),20);
    check(v.key==null && o.phase().equals("stopped") && o.receipt().status().equals("cancelled"));
    check(e.turn(v,null,L,null,21)==null);
    v=new V();e=new Engine("s","r");
    o=e.turn(v,null,L,null,1);
    o=e.turn(v,action("wrong-way",1,o.seq()),L,null,2);
    v.z=-0.2;
    o=e.turn(v,null,L,null,3);
    check(o.receipt().status().equals("failed") && o.nextActionSeq()==2);
    v.heading=90;
    o=e.turn(v,action("west",2,o.seq()),L,null,4);
    v.x=-0.2;
    o=e.turn(v,null,L,null,5);
    check(o.receipt().status().equals("observed") && o.receipt().actionSeq()==2 && o.yaw()==90.0);
    for(int reason=0;reason<3;reason++){
      v=new V();e=new Engine("s","r");
      o=e.turn(v,null,L,null,1);
      o=e.turn(v,action("a",1,o.seq()),L,null,2);
      check(v.key!=null);
      if(reason==0)v.safe=false;
      o=e.turn(v,null,reason==1 ? null : L,null,reason==2 ? 5_000_000_010L : 3L);
      check(v.key==null && o.phase().equals("stopped") && o.receipt().status().equals("cancelled"));
    }
  }
}
`);
    const run=spawnSync(java,["Replay.java"],{cwd:dir,encoding:"utf8",timeout:30_000,windowsHide:true});
    assert.equal(run.error,undefined);
    assert.equal(run.status,0,run.stderr+run.stdout);
  } finally {
    const target=realpathSync(dir);
    assert.equal(target,resolve(dir));
    assert.equal(dirname(target),parent);
    assert.match(basename(target),/^mc-live-replay-[a-zA-Z0-9]+$/);
    rmSync(target,{recursive:true,force:true});
  }
});
