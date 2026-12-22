import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { findJavacs,pickJavac } from "./scripts/_lib/find-javac.mjs";

const here=dirname(fileURLToPath(import.meta.url));
const CHECK=String.raw`
import java.awt.image.BufferedImage;
import java.lang.reflect.Method;
import java.nio.ByteBuffer;
import java.nio.file.*;
import java.util.Arrays;
import java.util.Map;

public final class CheckOldFrame {
  private static void check(boolean ok,String reason){if(!ok)throw new AssertionError(reason);}
  static boolean owns(Method method,Path game,String folder,String session)throws Exception {
    return ((Boolean)method.invoke(null,game,folder,session)).booleanValue();
  }
  public static void main(String[] args)throws Exception {
    final Path game=Paths.get(args[0]);
    final String owner=args[1],round=args[2],world=args[3],other=args[4],linked=args[5];
    final boolean ownsInView="true".equals(args[7]);
    final Class<?> lane=Class.forName(PlaytestLive.class.getName()+"$FrameLane");
    final Class<?> ownerClass=ownsInView?PlaytestLive.GameView.class:lane;
    final Method policy=ownerClass.getDeclaredMethod(ownsInView?"ownsWorldPath":"ownsPreviewPath",Path.class,String.class,String.class);
    policy.setAccessible(true);
    final Path mark=game.resolve("saves").resolve(world).resolve("mc-skill-live-owner.json");
    check(!owns(policy,game,world,owner),"accepted missing marker");
    final byte[] emitted=Files.readAllBytes(Paths.get(args[6]));
    Files.write(mark,emitted);
    check(owns(policy,game,world,owner),"did not accept fresh generated marker");
    check(!owns(policy,game,"../"+world,owner),"accepted traversal");
    check(!owns(policy,game,world,other),"accepted different session");
    if(!linked.isEmpty())check(!owns(policy,game,linked,other),"accepted linked world");
    Files.write(mark,new byte[1025]);check(!owns(policy,game,world,owner),"accepted oversized marker");
    final ByteBuffer src=ByteBuffer.allocateDirect(18);
    src.put((byte)1).put((byte)3);
    src.put(new byte[]{0,0,(byte)255,9,(byte)255,(byte)255,0,0,(byte)255,0,0,4,0,(byte)255,0,3});
    src.flip();src.position(2);
    BufferedImage rgb=GameGlFrameReadback.rgbaToImage(src,2,2);
    check(rgb.getRGB(0,0)==0xffff0000&&rgb.getRGB(1,0)==0xff00ff00,"top row order");
    check(rgb.getRGB(0,1)==0xff0000ff&&rgb.getRGB(1,1)==0xffffff00,"bottom row order");
    src.put(10,(byte)0);check(src.position()==2 && rgb.getRGB(0,0)==0xffff0000,"mapped pixels retained instead of copied");
    try {GameGlFrameReadback.rgbaToImage(ByteBuffer.allocate(0),513,1); throw new AssertionError("oversized"); }
    catch(IllegalArgumentException expected){}
    PlaytestLive.Engine state=new PlaytestLive.Engine(owner,round);
    Path mailbox=game.resolve("playtest-live");
    PlaytestLive.Lease fromHost=PlaytestLive.readLease(mailbox,state);
    check(fromHost!=null && owner.equals(fromHost.sessionId()) && round.equals(fromHost.roundId()),"old Java parser lost the real CLI lease");
    // The old bundled Gson must emit the same frame keys as the newer record-backed schema.
    Class<?> frame=Class.forName(PlaytestLive.class.getName()+"$FrameLane$Frame");
    java.lang.reflect.Constructor<?> ctor=frame.getDeclaredConstructor(String.class,String.class,String.class,String.class,
      long.class,long.class,long.class,long.class,int.class,int.class,String.class,String.class);
    ctor.setAccessible(true);
    Object data=ctor.newInstance("mc-skill/playtest-live-frame@1",owner,round,"0123456789abcdef01234567",
      2L,19L,4L,1000L,2,2,"image/jpeg","synthetic-only");
    String wire=PlaytestLive.JSON.toJson(data);
    for(String key:Arrays.asList("schema","sessionId","roundId","requestId","frameSeq","tick","observedSeq","capturedAt","width","height","mimeType","dataBase64"))
      check(wire.contains("\""+key+"\":"),"missing exact frame field: "+key);
    final Method fresh=lane.getDeclaredMethod("fresh",long.class,long.class);fresh.setAccessible(true);
    check(((Boolean)fresh.invoke(null,3000L,1001L)).booleanValue(),"pre-deadline rejected");
    check(!((Boolean)fresh.invoke(null,3000L,1000L)).booleanValue(),"expired frame published");
    System.out.println("legacy path, Java 8 frame wire, pixel limits, and actual CLI lease verified; no display");
  }
}
`;
const cases=[
  {id:"RIFT113",platform:"rift",version:"1.13",entry:"PlaytestQaDriver",schema:"mc-skill/rift113-private-world@1",
    symbol:"org.dimdev.rift.mixin.hook.client.MixinGuiIngame",callback:"OverlayRenderer"},
  {id:"FORGE1122",platform:"forge",version:"1.12.2",entry:"ForgeLiveClient1122",schema:"mc-skill/lwjgl2-private-frame-world@1",
    symbol:"net.minecraft.client.Minecraft",callback:"RenderTickEvent"},
  {id:"FORGE1132",platform:"forge",version:"1.13.2",entry:"PlaytestQaDriver",schema:"mc-skill/forge-java8-private-world@1",
    symbol:"net.minecraft.client.Minecraft",callback:"RenderTickEvent"},
  {id:"FORGE1144",platform:"forge",version:"1.14.4",entry:"PlaytestQaDriver",schema:"mc-skill/forge-java8-private-world@1",
    symbol:"net.minecraft.client.Minecraft",callback:"RenderTickEvent"},
  {id:"FORGE1152",platform:"forge",version:"1.15.2",entry:"PlaytestQaDriver",schema:"mc-skill/forge-java8-private-world@1",
    symbol:"net.minecraft.client.Minecraft",callback:"RenderTickEvent"},
  {id:"LITE1122",platform:"liteloader",version:"1.12.2",entry:"LiteModPlaytestLive1122",schema:"mc-skill/lwjgl2-private-frame-world@1",
    symbol:"com.mumfrey.liteloader.client.mixin.MixinMinecraft",callback:"preRenderFBO"},
];
function run(bin,args,cwd,env){
  const r=spawnSync(bin,args,{cwd,env,encoding:"utf8",windowsHide:true,timeout:45000,maxBuffer:16*1024*1024});
  assert.equal(r.error,undefined);assert.equal(r.status,0,r.stdout+r.stderr);
  return r;
}
for(const c of cases) test("exact legacy GL "+c.platform+" "+c.version+" emits Java 8 native hook and bounded preview",{timeout:90000},t=>{
  const local=process.env["MC_SKILL_TEST_GL_"+c.id+"_CLASSPATH"];
  const guard=process.env.MC_SKILL_TEST_LEGACY_GUARD;
  if(!local){t.skip("exact locally installed artifact classpath is not supplied; never downloads");return;}
  assert.ok(guard);
  const artifacts=local.split(delimiter).map(p=>realpathSync.native(p)).join(delimiter);
  const jdk=pickJavac(21,{list:findJavacs()});assert.ok(jdk);
  const suffix=process.platform==="win32"?".exe":"";
  const jtool=n=>join(dirname(jdk.path),n+suffix);
  const sandbox=realpathSync.native(tmpdir()), temp=realpathSync.native(mkdtempSync(join(sandbox,"mc-skill-legacy-gl-")));
  try{
    const root=join(temp,"allowed"),game=join(root,"game"),mail=join(game,"playtest-live"),build=join(temp,"classes");
    mkdirSync(mail,{recursive:true});mkdirSync(build);
    const session=randomUUID(),round=randomUUID(),other=randomUUID();
    const env={...process.env,MC_SKILL_PLAYTEST_ROOT:root,MC_SKILL_PLAYTEST_ALLOW:"1",MC_SKILL_CACHE:join(temp,"cache"),
      MC_SKILL_SKIP_DOWNLOAD:"1",MC_SKILL_SKIP_DATA_DOWNLOAD:"1"};
    const cli=(...p)=>JSON.parse(run(process.execPath,[join(here,"dist","cli.js"),...p],here,env).stdout).result;
    const generated=cli("generate_playtest_driver","--platform="+c.platform,"--version="+c.version,
      "--driverMode=temporary_client_tick_driver","--liveSessionId="+session);
    const file=n=>generated.files["playtest/"+n], entry=file(c.entry+".java"), readback=file("GameGlFrameReadback.java");
    const meta=JSON.parse(file("live-session.json"));
    assert.equal(meta.runtimeVerification,"not_run");assert.equal(meta.frameObservation.backend,"legacy-opengl-private-pbo");
    assert.equal(generated.files["playtest/mixin/PlaytestLiveFrameMixin.java"],undefined);
    assert.doesNotMatch(entry,/PostRenderListener/);
    assert.match(entry,new RegExp(c.callback));
    assert.match(readback,/glClientWaitSync\(slot.fence,0,0L\)/);
    assert.doesNotMatch(readback,/java[.]awt[.]Robot|glFinish\(|glGetTexImage\(/);
    if(c.platform==="liteloader")assert.match(entry,/source==mc[.]getFramebuffer\(\)/);
    const bind=meta.ownership;
    const marker=file("mc-skill-live-owner.json");
    assert.deepEqual(JSON.parse(marker),{schema:c.schema,sessionId:session,world:"mc-skill-live-"+session});
    mkdirSync(join(game,"saves",bind.worldFolder),{recursive:true});
    const target=join(temp,"other-container");mkdirSync(target);
    const linked="mc-skill-live-"+other;
    writeFileSync(join(target,"mc-skill-live-owner.json"),JSON.stringify({schema:c.schema,sessionId:other,world:linked}));
    let link=linked;
    try{symlinkSync(target,join(game,"saves",linked),process.platform==="win32"?"junction":"dir");}
    catch(e){if(e.code!=="EPERM"&&e.code!=="ENOTSUP")throw e;link="";}
    const hold=join(temp,"owner.json");writeFileSync(hold,marker);
    writeFileSync(join(mail,"observation.json"),JSON.stringify({schema:"mc-skill/playtest-live@1",sessionId:session,roundId:round,
      seq:1,tick:1,phase:"waiting",nextActionSeq:1,leaseProtocol:"immutable-v2"}));
    assert.equal(cli("playtest_live","--action=watch","--sandboxDir="+game,"--sessionId="+session,"--confirmed=true").code,"LIVE_OBSERVATION");
    assert.ok(readdirSync(mail).some(n=>n.startsWith("lease.v2.")));
    const pkg=readback.match(/^package ([a-z0-9_.]+);/)[1];
    const sources=["PlaytestLive.java",c.entry+".java","GameGlFrameReadback.java","CheckOldFrame.java"];
    for(const name of sources)writeFileSync(join(temp,name),name==="CheckOldFrame.java"?"package "+pkg+";\n"+CHECK:file(name));
    const javaGuard=["-Djava.security.manager=allow","-javaagent:"+realpathSync.native(guard)];
    const buildResult=run(jdk.path,[...javaGuard.map(p=>"-J"+p),"-proc:none","--release","8","-cp",artifacts,"-d",build,...sources],temp,env);
    assert.match(buildResult.stderr,/PLAYTEST_OFFLINE_JAVA_GUARD_ACTIVE/);
    assert.equal(readFileSync(join(build,...pkg.split("."),"GameGlFrameReadback.class")).readUInt16BE(6),52);
    const native=run(jtool("javap"),["-c","-p","-v","-classpath",artifacts,c.symbol],temp,env).stdout;
    const gameBytecode=run(jtool("javap"),["-c","-p","-classpath",artifacts,"net.minecraft.client.Minecraft"],temp,env).stdout;
    const gl3=c.version!=="1.12.2";
    const begin=c.version==="1.15.2"?/private void runTick\(boolean\);/:gl3?/private void runGameLoop\(boolean\);/:/private void runGameLoop\(\) throws java[.]io[.]IOException;/;
    const render=gameBytecode.split(begin)[1]?.split(/\n  \S.+\([^;]*\)(?: throws [^;]+)?;/)[0];
    assert.ok(render,"exact legacy game frame method missing");
    const renderName=c.version==="1.15.2"?"GameRenderer.render":c.platform==="forge"&&gl3?"GameRenderer.updateCameraAndRender":"EntityRenderer.updateCameraAndRender";
    const worldIndex=render.indexOf(renderName),drawIndex=render.indexOf(c.version==="1.15.2"?"Framebuffer.blitToScreen":"Framebuffer.framebufferRender");
    assert.ok(worldIndex>=0&&drawIndex>worldIndex);
    if(c.platform==="rift"){assert.match(native,/method=\["renderGameOverlay"\][\s\S]{0,140}value="RETURN"/);assert.match(native,/OverlayRenderer\.renderOverlay:\(\)V/);}
    else if(c.platform==="forge"){const hook=render.indexOf("onRenderTickEnd");assert.ok(hook>worldIndex&&hook<drawIndex);}
    else {
      assert.match(native,/framebufferRender\(II\)V/);assert.match(native,/(?:preRenderFBO|onPreRenderFBO)/);
      assert.match(native,/runGameLoop/);
    }
    const measured=run(jtool("java"),[...javaGuard,"-Djava.awt.headless=true","-cp",build+delimiter+artifacts,pkg+".CheckOldFrame",
      game,session,round,bind.worldFolder,other,link,hold,String(gl3)],temp,env);
    assert.match(measured.stderr,/PLAYTEST_OFFLINE_JAVA_GUARD_ACTIVE/);
    assert.match(measured.stdout,/actual CLI lease verified; no display/);
    if(link)t.diagnostic("legacy preview world junction rejected");
  }finally{
    const checked=realpathSync.native(temp);
    assert.equal(checked,temp);assert.equal(dirname(checked),sandbox);assert.match(basename(checked),/^mc-skill-legacy-gl-[a-zA-Z0-9]+$/);
    rmSync(checked,{recursive:true,force:true});
  }
});

// No Minecraft client, Display, or GL context is constructed. Exercise the actual generated
// callbacks: false unregisters the hook in ModLoader, it does not just skip one tick.
test("exact ModLoader 1.2.5 waits for its owned world and still revokes on exit", {timeout:90_000}, t=>{
  const local=process.env.MC_SKILL_TEST_MODLOADER125_CLASSPATH;
  if(!local){t.skip("requires the exact local 1.2.5 ModLoader classpath; never downloads");return;}
  const explicit=process.env.MC_SKILL_TEST_LEGACY_JAVAC17;
  const javac=explicit || pickJavac(21,{list:findJavacs()})?.path;
  const guard=explicit?process.env.MC_SKILL_TEST_LEGACY_GUARD17:process.env.MC_SKILL_TEST_LEGACY_GUARD;
  assert.ok(javac && guard,"provide the matching local offline Java toolchain and guard");
  const cp=local.split(delimiter).map(p=>realpathSync.native(p)).join(delimiter);
  const sandbox=realpathSync.native(tmpdir()),temp=realpathSync.native(mkdtempSync(join(sandbox,"mc-skill-legacy-gl-")));
  try{
    const session=randomUUID(),env={...process.env,MC_SKILL_SKIP_DOWNLOAD:"1",MC_SKILL_SKIP_DATA_DOWNLOAD:"1",
      MC_SKILL_CACHE:join(temp,"cache"),MC_SKILL_PLAYTEST_LIVE_SESSION:session,MC_SKILL_PLAYTEST_LIVE_FRAME:"0"};
    const generated=JSON.parse(run(process.execPath,[join(here,"dist","cli.js"),"generate_playtest_driver","--platform=modloader",
      "--version=1.2.5","--driverMode=temporary_client_tick_driver","--liveSessionId="+session],here,env).stdout).result.files;
    const names=["PlaytestLive.java","GameGlFrameReadback.java","mod_mcskill_live125.java"];
    for(const name of names)writeFileSync(join(temp,name),generated["playtest/"+name]);
    writeFileSync(join(temp,"CheckCallbacks.java"),`public final class CheckCallbacks {
  static void check(boolean ok,String why){if(!ok)throw new AssertionError(why);}
  public static void main(String[] args){
    mod_mcskill_live125 hook=new mod_mcskill_live125(); vp menu=new vp();
    for(int exit=0;exit<3;exit++){
      PlaytestLive.disabled=false; PlaytestLive.engine=new PlaytestLive.Engine(args[0],"round");
      PlaytestLive.heldView=new PlaytestLive.GameView(null);
      check(hook.onTickInGUI(0,null,menu),"startup menu unregistered the hook before ownership");
      check(hook.onTickInGame(0,null),"startup with no world unregistered the hook");
      check(!PlaytestLive.disabled && !PlaytestLive.engine.armed && PlaytestLive.heldView.owned==null,"startup gained authority");
      // Fixture represents the state *after* the generated GameView.safe() bound its owner.
      PlaytestLive.heldView.gameThread=Thread.currentThread(); PlaytestLive.engine.armed=true;
      afu key=new afu("test-owned-key",17); key.e=true; PlaytestLive.heldView.owned=key;
      boolean keep=exit==0?hook.onTickInGUI(0,null,menu):exit==1?hook.onTickInGame(0,null):hook.onTickInGUI(0,null,null);
      check(!keep && PlaytestLive.disabled && !key.e && PlaytestLive.heldView.owned==null,"lost world/menu failed to revoke");
    }
    check(!hook.onTickInGUI(0,null,menu),"terminal state rearmed");
    PlaytestLive.disabled=false; PlaytestLive.engine=new PlaytestLive.Engine(args[0],"pending");
    PlaytestLive.heldView=new PlaytestLive.GameView(null); PlaytestLive.stop();
    check(!hook.onTickInGame(0,null) && !hook.onTickInGUI(0,null,menu),"STOP during startup rearmed callbacks");
  }
}`);
    const ga=["-Djava.security.manager=allow","-javaagent:"+realpathSync.native(guard)];
    const built=run(javac,[...ga.map(x=>"-J"+x),"-proc:none","--release","8","-cp",cp,"-d",temp,...names,"CheckCallbacks.java"],temp,env);
    assert.match(built.stderr,/PLAYTEST_OFFLINE_JAVA_GUARD_ACTIVE/);
    const java=join(dirname(javac),process.platform==="win32"?"java.exe":"java");
    const got=run(java,[...ga,"-Djava.awt.headless=true","-cp",temp+delimiter+cp,"CheckCallbacks",session],temp,env);
    assert.match(got.stderr,/PLAYTEST_OFFLINE_JAVA_GUARD_ACTIVE/);
  }finally{
    const checked=realpathSync.native(temp);
    assert.equal(checked,temp);assert.equal(dirname(checked),sandbox);assert.match(basename(checked),/^mc-skill-legacy-gl-[a-zA-Z0-9]+$/);
    rmSync(checked,{recursive:true,force:true});
  }
});
