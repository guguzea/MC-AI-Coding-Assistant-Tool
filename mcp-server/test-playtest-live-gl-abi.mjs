import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { findJavacs, pickJavac } from "./scripts/_lib/find-javac.mjs";

const dir=dirname(fileURLToPath(import.meta.url));
const PIXELS=String.raw`
import java.nio.ByteBuffer;
import java.awt.image.BufferedImage;
public final class VerifyQuiltFrames {
  static void check(boolean ok,String message){if(!ok)throw new AssertionError(message);}
  static void rejects(ByteBuffer data,int w,int h){
    try{GameGlFrameReadback.rgbaToImage(data,w,h);throw new AssertionError("invalid buffer accepted");}
    catch(IllegalArgumentException expected){}
  }
  public static void main(String[] args){
    ByteBuffer sample=ByteBuffer.allocateDirect(18);
    sample.put((byte)19).put((byte)29);
    sample.put(new byte[]{0,0,(byte)255,9, (byte)255,(byte)255,0,0, (byte)255,0,0,19, 0,(byte)255,0,4});
    sample.flip();sample.position(2);
    BufferedImage img=GameGlFrameReadback.rgbaToImage(sample,2,2);
    check(img.getRGB(0,0)==0xffff0000 && img.getRGB(1,0)==0xff00ff00,"top row incorrectly oriented or decoded");
    check(img.getRGB(0,1)==0xff0000ff && img.getRGB(1,1)==0xffffff00,"bottom row incorrectly oriented or decoded");
    sample.put(10,(byte)0);
    check(img.getRGB(0,0)==0xffff0000 && sample.position()==2,"pixels borrowed from native map or source cursor changed");
    rejects(ByteBuffer.allocate(15),2,2);rejects(ByteBuffer.allocate(17),2,2);
    rejects(ByteBuffer.allocate(0),513,1);rejects(ByteBuffer.allocate(0),1,385);rejects(ByteBuffer.allocate(0),-1,2);
    ByteBuffer max=ByteBuffer.allocateDirect(512*384*4);
    check(GameGlFrameReadback.rgbaToImage(max,512,384).getHeight()==384,"valid max bounded frame rejected");
    System.out.println("exact bounded pixel decoding; no GL context or Minecraft process");
  }
}
`;
const invoke=(bin,args,cwd,env)=>{
  const r=spawnSync(bin,args,{cwd,env,encoding:"utf8",timeout:45_000,maxBuffer:16*1024*1024,windowsHide:true});
  assert.equal(r.error,undefined);assert.equal(r.status,0,r.stdout+r.stderr);
  return r;
};
const targets=[...["1.18.2","1.19.4","1.20.1","1.20.4","1.21.1","1.21.3","1.21.4"].flatMap(t=>["quilt","fabric"].map(p=>[p,t,false])),
  ["forge","1.20.1",true],["forge","1.20.4",true],["neoforge","1.20.4",true],["neoforge","1.21.1",true],["neoforge","1.21.3",true]];
for(const [platform,target,mojmap] of targets) test("exact "+platform+" "+target+" emitted PBO driver/"+(mojmap?"native event":"Mixin")+" compile and bounded pixel fixture", {timeout:90_000},t=>{
  const release=["1.18.2","1.19.4","1.20.1","1.20.4"].includes(target)?17:21;
  const classpath=process.env["MC_SKILL_TEST_"+platform.toUpperCase()+target.replaceAll(".","")+"_CLASSPATH"];
  const offline=release===17?process.env.MC_SKILL_TEST_LEGACY_GUARD17:process.env.MC_SKILL_TEST_LEGACY_GUARD;
  if(!classpath){t.skip("Requires the exact loader/Minecraft/Yarn/LWJGL and Mixin classpath; never downloads.");return;}
  assert.ok(offline,"provide pinned local offline Java QA guard");
  const cp=classpath.split(delimiter).map(x=>realpathSync.native(x)).join(delimiter), guard=realpathSync.native(offline);
  const specific=release===17?process.env.MC_SKILL_TEST_LEGACY_JAVAC17:undefined;
  const javac=specific?realpathSync.native(specific):pickJavac(release,{list:findJavacs()})?.path;assert.ok(javac);
  const jtool=name=>join(dirname(javac),name+(process.platform==="win32"?".exe":""));
  const parent=realpathSync.native(tmpdir()),tmp=realpathSync.native(mkdtempSync(join(parent,"mc-skill-quilt-frame-")));
  try{
    const session=randomUUID(), env={...process.env,MC_SKILL_CACHE:join(tmp,"cache"),MC_SKILL_SKIP_DOWNLOAD:"1",MC_SKILL_SKIP_DATA_DOWNLOAD:"1"};
    const emit=(platform,version)=>JSON.parse(invoke(process.execPath,[join(dir,"dist","cli.js"),"generate_playtest_driver",
      "--platform="+platform,"--version="+version,"--driverMode=temporary_client_tick_driver","--liveSessionId="+session],dir,env).stdout).result.files;
    const files=emit(platform,target),other=emit("fabric","1.16.5");
    const meta=JSON.parse(files["playtest/live-session.json"]);
    assert.equal(meta.frameObservation.backend,"opengl-private-pbo");
    assert.equal(meta.runtimeVerification,"not_run");assert.equal(meta.platform,platform);assert.equal(meta.version,target);
    if(mojmap) assert.equal(files["playtest/PlaytestLive-required-mixins.json"],undefined);
    else assert.equal(JSON.parse(files["playtest/PlaytestLive-required-mixins.json"]).compatibilityLevel,"JAVA_"+release);
    const legacyMeta=JSON.parse(other["playtest/live-session.json"]);
    assert.equal(legacyMeta.frameObservation.supported,true);
    assert.equal(legacyMeta.ownership.scope,"preview_only");
    assert.match(other["playtest/GameGlFrameReadback.java"],/glClientWaitSync\(slot.fence,0,0L\)/);
    const provider=files["playtest/GameGlFrameReadback.java"];
    const pkg=provider.match(/^package ([a-z0-9_.]+);/)[1];
    const names=["PlaytestLive.java","PlaytestQaDriver.java","GameGlFrameReadback.java","VerifyQuiltFrames.java"];
    if(!mojmap) names.push("PlaytestLiveFrameMixin.java");
    const scannable=files["playtest/mixin/PlaytestLiveFrameMixin.java"];
    if(mojmap) {
      assert.equal(scannable,undefined);
      const entry=files["playtest/PlaytestQaDriver.java"];
      assert.match(entry,/EVENT_BUS[.]addListener\(PlaytestQaDriver::renderFrame\)/);
      if(platform==="forge"&&target==="1.20.4") assert.match(entry,/renderFrame\(TickEvent[.]RenderTickEvent[.]Post/);
      else if(platform==="forge"||target==="1.20.4") assert.match(entry,/renderFrame\(TickEvent[.]RenderTickEvent event\) \{\s+if \(event[.]phase != TickEvent[.]Phase[.]END\) return;/);
      else assert.match(entry,/renderFrame\(RenderFrameEvent[.]Post/);
    } else assert.match(scannable,/target="Lnet\/minecraft\/client\/gl\/Framebuffer;draw\(II\)V"/);
    assert.match(provider,/glClientWaitSync\(slot.fence,0,0L\)/);
    assert.doesNotMatch(provider,/java[.]awt[.]Robot|glFinish\(|glGetTexImage\(/);
    for(const n of names)writeFileSync(join(tmp,n),n==="VerifyQuiltFrames.java"?"package "+pkg+";\n"+PIXELS:n==="PlaytestLiveFrameMixin.java"?scannable:files["playtest/"+n]);
    const out=join(tmp,"classes");mkdirSync(out);
    const ga=["-Djava.security.manager=allow","-javaagent:"+guard];
    const compile=invoke(javac,[...ga.map(x=>"-J"+x),"-proc:none","--release",String(release),"-cp",cp,"-d",out,...names],tmp,env);
    assert.match(compile.stderr,/PLAYTEST_OFFLINE_JAVA_GUARD_ACTIVE/);
    assert.equal(readFileSync(join(out,...pkg.split("."),"GameGlFrameReadback.class")).readUInt16BE(6),44+release);
    const bytes=invoke(jtool("javap"),["-p","-c","-classpath",cp,mojmap?"net.minecraft.client.Minecraft":"net.minecraft.client.MinecraftClient"],tmp,env).stdout;
    const render=bytes.split(mojmap?/private void runTick\(boolean\);/:/private void render\(boolean\);/)[1]?.split(/\n  \S.+\(.+\);/)[0];
    assert.ok(render,"require the exact client renderer implementation");
    const game=render.indexOf("GameRenderer.render:");assert.ok(game>=0);
    if(mojmap){
      const hook=render.indexOf(platform==="forge"||target==="1.20.4"?"onRenderTickEnd:":"fireRenderFramePost:");
      const blit=render.indexOf("RenderTarget.blitToScreen:");
      assert.ok(hook>game&&blit>hook,"native frame event must dispatch after game render and before the draw to the window");
    } else {
      assert.equal(render.match(/Framebuffer[.]draw:\(II\)V/g)?.length,1);
      assert.ok(render.indexOf("Framebuffer.draw:")>game);
    }
    const measured=invoke(jtool("java"),[...ga,"-Djava.awt.headless=true","-cp",out+delimiter+cp,pkg+".VerifyQuiltFrames"],tmp,env);
    assert.match(measured.stderr,/PLAYTEST_OFFLINE_JAVA_GUARD_ACTIVE/);
    assert.match(measured.stdout,/no GL context or Minecraft process/);
  }finally{
    const p=realpathSync.native(tmp);
    assert.equal(p,tmp);assert.equal(dirname(p),parent);assert.match(basename(p),/^mc-skill-quilt-frame-[a-zA-Z0-9]+$/);
    rmSync(p,{recursive:true,force:true});
  }
});
