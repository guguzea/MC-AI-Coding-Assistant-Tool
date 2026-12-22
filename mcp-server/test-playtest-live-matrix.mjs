import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join,dirname } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const here=dirname(fileURLToPath(import.meta.url));
const env={...process.env,MC_SKILL_SKIP_DOWNLOAD:"1",MC_SKILL_SKIP_DATA_DOWNLOAD:"1",NO_UPDATE_NOTIFIER:"1"};
const id="11111111-1111-4111-8111-111111111111";
const cli=(...args)=>{
  const p=spawnSync(process.execPath,[join(here,"dist","cli.js"),"generate_playtest_driver",...args],
    {cwd:here,env,windowsHide:true,encoding:"utf8",timeout:10000,maxBuffer:8*1024*1024});
  assert.equal(p.error,undefined);
  return {code:p.status,data:JSON.parse(p.stdout)};
};
const sameProof=(rows)=>{
  const grouped={};
  for(const r of rows)grouped[r.platform]=(grouped[r.platform]??0)+1;
  assert.deepEqual(grouped,{fabric:18,forge:10,liteloader:1,modloader:3,neoforge:14,quilt:10,rift:2});
  assert.equal(new Set(rows.map(r=>r.platform+"/"+r.version)).size,58);
  const baseline=rows.filter(r=>r.frameEvidence==="dedicated_client_observed");
  assert.deepEqual(baseline.map(r=>r.platform+"/"+r.version),["fabric/1.21.11","neoforge/1.21.10","neoforge/1.21.11","quilt/1.21.11"]);
  assert.deepEqual(rows.filter(r=>r.nativeRoundVerified).map(r=>r.platform+"/"+r.version),["fabric/1.21.11","neoforge/1.21.10","quilt/1.21.11"]);
  assert.equal(baseline.every(r=>r.movementEvidence==="dedicated_client_observed"),true);
  assert.match(baseline.find(r=>r.platform==="quilt").recordedNativeSummarySha256,/^[a-f0-9]{64}$/);
  const r=rows.find(r=>r.platform==="fabric" && r.version==="1.21.1");
  assert.equal(r.movement,"source_available"); assert.equal(r.localFrame,"source_available");
  assert.equal(r.frameEvidence,"not_run");
  const old=rows.find(r=>r.platform==="liteloader" && r.version==="1.12.2");
  assert.equal(old.recordedOfflineEvidence,"exact_generated_compile");
  assert.equal(old.movement,"source_available");
  assert.equal(old.localFrame,"source_available");
  assert.equal(old.frameEvidence,"not_run");
  const rift=rows.find(r=>r.platform==="rift" && r.version==="1.13");
  assert.equal(rift.recordedOfflineEvidence,"exact_generated_compile");
  assert.equal(rift.movement,"source_available");
  assert.equal(rift.localFrame,"source_available");
  assert.equal(rift.frameEvidence,"not_run");
  assert.equal(rift.nativeRoundVerified,false);
  const rift132=rows.find(r=>r.platform==="rift" && r.version==="1.13.2");
  assert.equal(rift132.movement,"source_available");
  assert.equal(rift132.localFrame,"source_available");
  assert.equal(rift132.recordedOfflineEvidence,"exact_generated_compile");
  assert.equal(rift132.nativeRoundVerified,false);
  assert.equal(rift132.clientRoute,"temporary_client_tick_driver");
  assert.equal(rift132.guiClientRoute,"two_in_one_mod");
  const quilt=rows.find(r=>r.platform==="quilt"&&r.version==="1.21.4");
  assert.equal(quilt.localFrame,"source_available");
  assert.equal(quilt.frameEvidence,"not_run");
  assert.equal(rows.find(r=>r.platform==="fabric"&&r.version==="1.21.4").localFrame,"source_available");
  assert.equal(rows.find(r=>r.platform==="fabric"&&r.version==="1.21.4").frameEvidence,"not_run");
  for(const platform of ["fabric","quilt"])for(const version of ["1.18.2","1.19.4","1.20.1","1.20.4","1.21.1","1.21.3","1.21.4"]){
    const pbo=rows.find(r=>r.platform===platform&&r.version===version);
    assert.equal(pbo.localFrame,"source_available");
    assert.equal(pbo.frameEvidence,"not_run");
    assert.equal(pbo.recordedOfflineEvidence,"exact_generated_compile");
  }
  for(const version of ["1.13.2","1.14.4","1.15.2"]) {
    const row=rows.find(r=>r.platform==="forge"&&r.version===version);
    assert.equal(row.recordedOfflineEvidence,"exact_generated_compile");
    assert.equal(row.movement,"source_available");
    assert.equal(row.movementEvidence,"not_run");
    assert.equal(row.localFrame,"source_available");
    assert.equal(row.frameEvidence,"not_run");
  }
  for(const [platform,version] of [["forge","1.20.1"],["forge","1.20.4"],["neoforge","1.20.4"],["neoforge","1.21.1"],["neoforge","1.21.3"]]) {
    const gl=rows.find(r=>r.platform===platform&&r.version===version);
    assert.equal(gl.localFrame,"source_available");assert.equal(gl.frameEvidence,"not_run");
    assert.equal(gl.recordedOfflineEvidence,"exact_generated_compile");
  }
  assert.equal(rows.length,rows.filter(r=>r.movement==="source_available").length);
  for(const version of ["1.2.5","1.5.2","1.6.2"]){
    const legacy=rows.find(r=>r.platform==="modloader"&&r.version===version);
    assert.equal(legacy.movementEvidence,"dedicated_client_observed");
    assert.equal(legacy.heldStopEvidence,"dedicated_client_observed");
    assert.equal(legacy.localFrame,"source_available");
    assert.equal(legacy.frameEvidence,"not_run");
    assert.equal(legacy.nativeRoundVerified,false);
    assert.match(legacy.recordedNativeSummarySha256,/^[a-f0-9]{64}$/);
  }
  const neo1201=rows.find(r=>r.platform==="neoforge"&&r.version==="1.20.1");
  assert.equal(neo1201.recordedOfflineEvidence,"exact_generated_compile");
  assert.equal(neo1201.localFrame,"source_available");
  assert.equal(neo1201.nativeRoundVerified,false);
  const oldGap=rows.find(r=>r.platform==="forge"&&r.version==="1.16.5");
  assert.equal(oldGap.recordedOfflineEvidence,"exact_generated_compile");
  assert.equal(oldGap.movement,"source_available");
  assert.equal(oldGap.localFrame,"source_available");
  const forge=rows.find(r=>r.platform==="forge" && r.version==="1.20.1");
  assert.equal(forge.recordedOfflineEvidence,"exact_generated_compile");
  assert.equal(forge.movementEvidence,"not_run");assert.equal(forge.localFrame,"source_available");
  assert.equal(forge.frameEvidence,"not_run");
};
test("playtest live matrix through actual CLI/MCP distinguishes source, frame and recorded runtime",async()=>{
  const m=cli("--platform=fabric","--version=1.21.11","--liveCoverageOnly");
  assert.equal(m.code,0);
  assert.equal(m.data.result.count,58);assert.equal(m.data.result.runtimeVerification,"not_run");
  const rows=m.data.result.coverage, stats=m.data.result.summary;
  assert.equal(stats.movementSource,rows.filter(r=>r.movement==="source_available").length);
  assert.equal(stats.frameSource,rows.filter(r=>r.localFrame==="source_available").length);
  assert.equal(stats.exactCompiled,rows.filter(r=>r.recordedOfflineEvidence==="exact_generated_compile").length);
  assert.equal(stats.historicalLoaderCompiled,0);
  assert.equal(stats.exactCompiled,58);
  assert.ok(rows.every(r=>r.recordedOfflineEvidence==="exact_generated_compile"));
  assert.match(rows.find(r=>r.platform==="fabric"&&r.version==="1.14.4").reason,/will not install/);
  assert.equal(stats.nativeMovement,rows.filter(r=>r.movementEvidence==="dedicated_client_observed").length);
  assert.equal(stats.nativeFrames,rows.filter(r=>r.frameEvidence==="dedicated_client_observed").length);
  assert.equal(stats.nativeHeldStops,rows.filter(r=>r.heldStopEvidence==="dedicated_client_observed").length);
  assert.equal(stats.nativeFull,rows.filter(r=>r.nativeRoundVerified).length);
  sameProof(m.data.result.coverage);
  const c=new Client({name:"live-matrix-fixture",version:"1"},{capabilities:{}});
  const t=new StdioClientTransport({command:process.execPath,args:[join(here,"dist","index.js")],cwd:here,env,stderr:"pipe"});
  try{
    await c.connect(t);
    const answer=await c.callTool({name:"generate_playtest_driver",arguments:{platform:"fabric",version:"1.21.11",liveCoverageOnly:true}});
    assert.equal(answer.isError,undefined);
    const data=JSON.parse(answer.content[0].text);
    assert.deepEqual(data.coverage,m.data.result.coverage);
    assert.deepEqual(data.summary,m.data.result.summary);
    assert.equal(data.summary.movementSource,58);
    assert.equal(data.summary.frameSource,58);
    for(const row of data.coverage) {
      const response=await c.callTool({name:"generate_playtest_driver",arguments:{
        platform:row.platform,version:row.version,driverMode:row.clientRoute,liveSessionId:id}});
      const out=JSON.parse(response.content[0].text);
      const name=row.platform+"/"+row.version;
      assert.ok(out.files?.["playtest/PlaytestLive.java"],name+" emitted no control driver");
      const metadata=JSON.parse(out.files["playtest/live-session.json"]);
      assert.equal(metadata.platform,row.platform,name);
      assert.equal(metadata.version,row.version,name);
      assert.equal(metadata.runtimeVerification,"not_run",name+" generation is not a runtime result");
      assert.equal(metadata.frameObservation.supported,row.localFrame==="source_available",name+" source/frame inventory mismatch");
    }
    const rift=await c.callTool({name:"generate_playtest_driver",arguments:{platform:"rift",version:"1.13",driverMode:"temporary_client_tick_driver",liveSessionId:id}});
    const files=JSON.parse(rift.content[0].text).files;
    assert.ok(files["playtest/PlaytestQaDriver.java"].includes("implements ClientTickable, OverlayRenderer"));
    assert.equal(JSON.parse(files["playtest/live-session.json"]).frameObservation.backend,"legacy-opengl-private-pbo");
    const lite=await c.callTool({name:"generate_playtest_driver",arguments:{platform:"liteloader",version:"1.12.2",driverMode:"temporary_client_tick_driver",liveSessionId:id}});
    const liteFiles=JSON.parse(lite.content[0].text).files;
    assert.match(liteFiles["playtest/LiteModPlaytestLive1122.java"],/FrameBufferListener/);
    assert.doesNotMatch(liteFiles["playtest/LiteModPlaytestLive1122.java"],/PostRenderListener/);
    assert.equal(JSON.parse(liteFiles["playtest/live-session.json"]).runtimeVerification,"not_run");
    assert.deepEqual(JSON.parse(files["playtest/mc-skill-live-owner.json"]),{schema:"mc-skill/rift113-private-world@1",sessionId:id,world:"mc-skill-live-"+id});
    assert.equal(JSON.parse(files["playtest/live-session.json"]).runtimeVerification,"not_run");
    const rift132=await c.callTool({name:"generate_playtest_driver",arguments:{platform:"rift",version:"1.13.2",driverMode:"temporary_client_tick_driver",liveSessionId:id}});
    const rift132Files=JSON.parse(rift132.content[0].text).files;
    assert.deepEqual(JSON.parse(rift132Files["playtest/mc-skill-live-owner.json"]),{schema:"mc-skill/rift1132-private-world@1",sessionId:id,world:"mc-skill-live-"+id});
    assert.match(rift132Files["playtest/PlaytestLive.java"], /!"1\.13\.2"\.equals\(server\.getMinecraftVersion\(\)\)/);
    assert.equal(JSON.parse(rift132Files["playtest/live-session.json"]).runtimeVerification,"not_run");
    const pbo=await c.callTool({name:"generate_playtest_driver",arguments:{platform:"quilt",version:"1.21.4",driverMode:"temporary_client_tick_driver",liveSessionId:id}});
    const pboFiles=JSON.parse(pbo.content[0].text).files;
    assert.equal(JSON.parse(pboFiles["playtest/live-session.json"]).frameObservation.backend,"opengl-private-pbo");
    assert.match(pboFiles["playtest/mixin/PlaytestLiveFrameMixin.java"],/Framebuffer;draw\(II\)V/);
    const earlyNeo=await c.callTool({name:"generate_playtest_driver",arguments:{platform:"neoforge",version:"1.20.4",driverMode:"temporary_client_tick_driver",liveSessionId:id}});
    const nativeFiles=JSON.parse(earlyNeo.content[0].text).files;
    assert.match(nativeFiles["playtest/PlaytestQaDriver.java"],/renderFrame\(TickEvent[.]RenderTickEvent event/);
    assert.equal(nativeFiles["playtest/mixin/PlaytestLiveFrameMixin.java"],undefined);
    assert.equal(JSON.parse(nativeFiles["playtest/live-session.json"]).runtimeVerification,"not_run");
  }finally{await t.close();}
});
test("exact source profiles differ without pretending to frame-test or enabling aliases",()=>{
  const gen=(platform,version)=>cli("--platform="+platform,"--version="+version,"--driverMode=temporary_client_tick_driver","--liveSessionId="+id);
  const newF=gen("fabric","1.21.10");assert.equal(newF.code,0);
  assert.match(newF.data.result.files["playtest/PlaytestLive.java"],/InputUtil[.]isKeyPressed\(window,/);
  const quilt=gen("quilt","1.21.8");assert.equal(quilt.code,0);
  assert.match(quilt.data.result.files["playtest/PlaytestLive.java"],/InputUtil[.]isKeyPressed\(window[.]getHandle\(\),/);
  assert.ok(quilt.data.result.files["playtest/mixin/PlaytestLiveFrameMixin.java"]);
  const control=gen("fabric","1.16.5");assert.equal(control.code,0);
  const legacyPbo=control.data.result.files;
  assert.match(legacyPbo["playtest/mixin/PlaytestLiveFrameMixin.java"],/Framebuffer;draw\(II\)V/);
  assert.equal(JSON.parse(legacyPbo["playtest/PlaytestLive-required-mixins.json"]).compatibilityLevel,"JAVA_8");
  assert.equal(JSON.parse(legacyPbo["playtest/live-session.json"]).ownership.scope,"preview_only");
  assert.match(legacyPbo["playtest/PlaytestLive.java"],/getSavePath\(net\.minecraft\.util\.WorldSavePath\.ROOT\)/);
  assert.match(legacyPbo["playtest/PlaytestLive.java"],/mc-skill\/yarn1165-private-frame-world@1/);
  assert.doesNotMatch(control.data.result.files["playtest/PlaytestLive.java"],/ScreenshotRecorder|SimpleFramebuffer/);
  assert.equal(JSON.parse(control.data.result.files["playtest/live-session.json"]).frameObservation.supported,true);
  const java16=gen("fabric","1.17.1");assert.equal(java16.code,0);
  assert.equal(JSON.parse(java16.data.result.files["playtest/PlaytestLive-required-mixins.json"]).compatibilityLevel,"JAVA_16");
  const rift=gen("rift","1.13");assert.equal(rift.code,0);
  const riftFiles=rift.data.result.files;
  assert.match(riftFiles["playtest/PlaytestQaDriver.java"],/implements ClientTickable, OverlayRenderer/);
  assert.equal(JSON.parse(riftFiles["playtest/riftmod.json"]).listeners.length,1);
  assert.match(riftFiles["playtest/PlaytestLive.java"],/isLocalChannel\(\)/);
  assert.doesNotMatch(riftFiles["playtest/PlaytestLive.java"],/KeyBinding[.](unPressAllKeys|setKeyBindState)|ScreenshotRecorder/);
  const rift132=gen("rift","1.13.2"); assert.equal(rift132.code,0);
  assert.match(rift132.data.result.files["playtest/PlaytestLive.java"], /mc-skill\/rift1132-private-world@1/);
  assert.doesNotMatch(rift132.data.result.files["playtest/PlaytestLive.java"], /mc-skill\/rift113-private-world@1/);
  assert.notEqual(gen("rift","1.13.1").code,0);
  const neo=gen("neoforge","1.21.11");assert.equal(neo.code,0);
  const neoFiles=neo.data.result.files;
  assert.match(neoFiles["playtest/PlaytestQaDriver.java"],/ClientTickEvent[.]Post/);
  assert.match(neoFiles["playtest/PlaytestQaDriver.java"],/RenderFrameEvent[.]Post/);
  assert.ok(neoFiles["playtest/PlaytestLive.java"].includes("getSingleplayerServer().isPublished()"));
  const neoTen=gen("neoforge","1.21.10");assert.equal(neoTen.code,0);
  assert.equal(JSON.parse(neoTen.data.result.files["playtest/live-session.json"]).version,"1.21.10");
  assert.equal(neoTen.data.result.files["playtest/PlaytestLive.java"],neoFiles["playtest/PlaytestLive.java"]);
  assert.doesNotMatch(neoFiles["playtest/PlaytestLive.java"],/MinecraftClient|net[.]fabricmc/);
  assert.equal(neoFiles["playtest/mixin/PlaytestLiveFrameMixin.java"],undefined);
  const forge=gen("forge","1.20.1");assert.equal(forge.code,0);
  const forgeFiles=forge.data.result.files;
  assert.ok(forgeFiles["playtest/PlaytestQaDriver.java"].includes("TickEvent.Phase.END"));
  assert.ok(forgeFiles["playtest/PlaytestLive.java"].includes("class FlatMailbox"));
  assert.doesNotMatch(forgeFiles["playtest/PlaytestLive.java"],/Strictness|TextureTarget|Screenshot[.]takeScreenshot/);
  assert.match(forgeFiles["playtest/PlaytestQaDriver.java"],/TickEvent[.]RenderTickEvent/);
  assert.equal(forgeFiles["playtest/mixin/PlaytestLiveFrameMixin.java"],undefined);
  assert.equal(JSON.parse(forgeFiles["playtest/live-session.json"]).frameObservation.backend,"opengl-private-pbo");
  for(const [version,hook] of [["26.1.2","render(Lnet/minecraft/client/DeltaTracker;Z)V"],["26.2","render(Lnet/minecraft/client/DeltaTracker;Z)V"],["26.3","render()V"]]){
    const f=gen("fabric",version);assert.equal(f.code,0);
    const files=f.data.result.files;
    assert.ok(files["playtest/mixin/PlaytestLiveFrameMixin.java"].includes(hook));
    assert.equal(JSON.parse(files["playtest/PlaytestLive-required-mixins.json"]).compatibilityLevel,"JAVA_25");
    assert.ok(files["playtest/PlaytestQaDriver.java"].includes("ClientTickEvents.END_CLIENT_TICK"));
    if(version==="26.1.2") assert.ok(files["playtest/PlaytestLive.java"].includes("client.getMainRenderTarget()"));
    else {
      assert.ok(files["playtest/PlaytestLive.java"].includes(".gui.overlay()"));
      assert.ok(files["playtest/PlaytestLive.java"].includes("client.gameRenderer.mainRenderTarget()"));
      assert.ok(files["playtest/PlaytestLive.java"].includes("small.getDepthTextureView()"));
    }
    if(version==="26.3"){
      assert.doesNotMatch(files["playtest/PlaytestLive.java"],/GLFW/);
      const n=gen("neoforge",version);assert.equal(n.code,0);
      assert.equal(n.data.result.files["playtest/mixin/PlaytestLiveFrameMixin.java"],undefined);
      assert.equal(n.data.result.files["playtest/PlaytestLive.java"],files["playtest/PlaytestLive.java"]);
    }
  }
  const oldQ=gen("quilt","1.18.2");assert.equal(oldQ.code,0);
  assert.ok(oldQ.data.result.files["playtest/PlaytestQaDriver.java"].includes("ClientModInitializer"));
  assert.ok(oldQ.data.result.files["playtest/PlaytestLive.java"].includes("class FlatMailbox"));
  assert.equal(JSON.parse(oldQ.data.result.files["playtest/live-session.json"]).frameObservation.backend,"opengl-private-pbo");
  assert.equal(JSON.parse(oldQ.data.result.files["playtest/PlaytestLive-required-mixins.json"]).compatibilityLevel,"JAVA_17");
  assert.equal(JSON.parse(oldQ.data.result.files["playtest/live-session.json"]).runtimeVerification,"not_run");
  const oldF=gen("forge","1.12.2");assert.equal(oldF.code,0);
  const oldFiles=oldF.data.result.files;
  assert.ok(oldFiles["playtest/ForgeLiveClient1122.java"].includes("@Mod.EventBusSubscriber"));
  assert.ok(oldFiles["playtest/PlaytestLive.java"].includes("heldView.revoke()"));
  assert.doesNotMatch(oldFiles["playtest/PlaytestLive.java"],/KeyBinding[.](unPressAllKeys|setKeyBindState)/);
  const neo15=gen("neoforge","1.21.5");assert.equal(neo15.code,0);
  const neo15Files=neo15.data.result.files;
  assert.ok(neo15Files["playtest/PlaytestLive.java"].includes("takeScreenshot(small,image"));
  assert.doesNotMatch(neo15Files["playtest/PlaytestLive.java"],/getColorTextureView/);
  const neo261=gen("neoforge","26.1"); assert.equal(neo261.code,0);
  assert.equal(JSON.parse(neo261.data.result.files["playtest/live-session.json"]).version,"26.1");
  assert.equal(JSON.parse(neo261.data.result.files["playtest/live-session.json"]).runtimeVerification,"not_run");
  assert.doesNotMatch(neo261.data.result.files["playtest/PlaytestLive.java"],/warmGpuIfNeeded/);
  for(const [version, network, save] of [["1.5.2","connection.f().getClass()!=ch.class",".L().b("],["1.6.2","connection.g().getClass()!=cm.class",".M().b("]]){
    const legacy=gen("modloader",version);assert.equal(legacy.code,0);
    assert.ok(legacy.data.result.files["playtest/PlaytestLive.java"].includes(network));
    assert.ok(legacy.data.result.files["playtest/PlaytestLive.java"].includes(save));
    assert.equal(JSON.parse(legacy.data.result.files["playtest/live-session.json"]).frameObservation.supported,true);
  }
  for(const [version,proxy] of [["1.2.5","u"],["1.5.2","u"],["1.6.2","p"]]) {
    const out=gen("modloader",version); assert.equal(out.code,0);
    const files=out.data.result.files, suffix=version.replaceAll(".","");
    const helper=files["playtest/GameGlFrameReadback.java"], client=files["playtest/mod_mcskill_live"+suffix+".java"];
    const state=files["playtest/PlaytestLive.java"];
    assert.ok(helper.includes("client."+proxy+".getClass()==EntityRendererProxy.class"));
    assert.match(helper,/GL_READ_FRAMEBUFFER_BINDING\)\s*!=0.+GL_DRAW_FRAMEBUFFER_BINDING\)\s*!=0/);
    assert.match(helper,/GL_READ_BUFFER\)\s*!=GL_BACK/);
    assert.match(helper,/GL_SAMPLES\)\s*!=0/);
    assert.match(helper,/GLContext.getCapabilities\(\).OpenGL32/);
    assert.match(helper,/glClientWaitSync\(slot.fence,0,0L\)/);
    assert.doesNotMatch(helper,/glFinish|glReadPixels[^\n]+ByteBuffer|Display.update|Robot/);
    assert.match(client,/if\(now!=lastTick\).*PlaytestLive.tick/);
    assert.match(client,/ModLoader\.setInGUIHook\(this,true,false\)/);
    // All three adapters inherit the same callbacks: pre-ownership is not revocation.
    assert.match(state,/if\(!sameOwnedWorld\(\)\) return false;[\s\S]*?gameThread=Thread\.currentThread\(\)/);
    assert.match(client,/onTickInGUI[^}]*if\(PlaytestLive\.waitingForOwnedWorld\(\)\) return true;/);
    assert.match(client,/screen==null[^}]+heldView\.gameThread==Thread\.currentThread\(\)[^}]+heldView\.safe\(\)\) return true;/);
    assert.match(client,/onTickInGUI[\s\S]*PlaytestLive.revokeFromRenderer\(mc\)/);
    assert.match(client,/if\(!PlaytestLive\.waitingForOwnedWorld\(\)\) \{ PlaytestLive\.revokeFromRenderer\(mc\); return false; \}/);
    assert.match(state,/static void revokeFromRenderer[\s\S]*markRevoked\(box,engine\)/);
    assert.match(client,/finally \{[\s\S]*PlaytestLive.renderOptInFrame\(mc\)/);
    assert.match(state,/pending.cancelled[\s\S]*withinFrameBudget\(pending\)[\s\S]*mailboxAllows\(mailbox\)/);
    assert.match(state,/!engine.stopped && engine.lastLease>0/);
  }
  const f144=gen("fabric","1.14.4"); assert.equal(f144.code,0);
  const early=f144.data.result.files, mod=JSON.parse(early["playtest/fabric.mod.json"]);
  assert.equal(mod.depends.fabricloader,"=0.10.5+build.213");
  assert.equal(mod.environment,"client");
  assert.deepEqual(mod.mixins,["PlaytestLive-required-mixins.json"]);
  assert.match(early["playtest/PlaytestLive.java"],/getSaveHandler\(\).getWorldDir\(\)/);
  assert.match(early["playtest/GameGlFrameReadback.java"],/GLX.isUsingFBOs\(\)/);
  assert.match(early["playtest/mixin/PlaytestLiveFrameMixin.java"],/Framebuffer;draw\(II\)V/);
  const forge165=gen("forge","1.16.5"); assert.equal(forge165.code,0);
  assert.match(forge165.data.result.files["playtest/PlaytestLive.java"],/server\.getWorldPath\(net\.minecraft\.world\.storage\.FolderName\.ROOT\)/);
  assert.equal(JSON.parse(forge165.data.result.files["playtest/live-session.json"]).frameObservation.supported,true);
  assert.match(forge165.data.result.files["playtest/PlaytestQaDriver.java"],/TickEvent[.]RenderTickEvent/);
  assert.match(forge165.data.result.files["playtest/GameGlFrameReadback.java"],/getColorTextureId\(\)/);
  assert.notEqual(gen("rift","1.13.1").code,0);
});
