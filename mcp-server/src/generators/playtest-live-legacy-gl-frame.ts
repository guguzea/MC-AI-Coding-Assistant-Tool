import { renderGlFrameReadback, useGlFrameReadback } from "./playtest-live-gl-frame.js";

export type LegacyGlTarget = "rift113" | "lwjgl1122" | "forge1144" | "forge1152" | "forge1165" | "yarn1165";

export function earlyForgeGlTarget(version: "1.13.2"|"1.14.4"|"1.15.2"|"1.16.5"): LegacyGlTarget {
  return version==="1.13.2"?"rift113":version==="1.14.4"?"forge1144":version==="1.15.2"?"forge1152":"forge1165";
}

export function legacyFrameWorld1122(sessionId: string) {
  return {schema:"mc-skill/lwjgl2-private-frame-world@1",sessionId,world:"mc-skill-live-"+sessionId};
}

function exact(source: string, from: string, to: string): string {
  const at=source.indexOf(from);
  if(at<0 || source.indexOf(from,at+1)>=0) throw new Error("Missing exact legacy GL anchor: "+from);
  return source.slice(0,at)+to+source.slice(at+from.length);
}

/** GL32 is probed in the already current dedicated Minecraft window. Older contexts are control-only. */
export function renderLegacyGlReadback(packageName: string, target: LegacyGlTarget): string {
  if(target==="yarn1165") {
    const named=renderGlFrameReadback(packageName)
      .replaceAll("GlStateManager._genTexture()","GlStateManager.genTextures()")
      .replaceAll("GlStateManager._bindTexture(","GlStateManager.bindTexture(")
      .replaceAll("GlStateManager._deleteTexture(","GlStateManager.deleteTexture(")
      .replaceAll("GlStateManager._glBindFramebuffer(","GlStateManager.bindFramebuffer(")
      .replaceAll("GlStateManager._glDeleteFramebuffers(","GlStateManager.deleteFramebuffers(")
      .replaceAll("GlStateManager._glFramebufferTexture2D(","GlStateManager.framebufferTexture2D(")
      .replaceAll("GlStateManager._glBlitFrameBuffer(","GlStateManager.blitFramebuffer(")
      .replaceAll("GlStateManager._disableScissorTest()","glDisable(GL_SCISSOR_TEST)")
      .replaceAll("GlStateManager._enableScissorTest()","glEnable(GL_SCISSOR_TEST)");
    return exact(named,"  private record PackState(int buffer,int alignment,int rowLength,int skipRows,int skipPixels) {",
      "  private static final class PackState {\n    final int buffer,alignment,rowLength,skipRows,skipPixels;\n"+
      "    PackState(int b,int a,int r,int y,int x){buffer=b;alignment=a;rowLength=r;skipRows=y;skipPixels=x;}");
  }
  const mojmap=target==="forge1152"||target==="forge1165";
  const threadCheck=target==="forge1144"?"isOnExecutionThread":mojmap?"isSameThread":"isCallingFromMinecraftThread";
  let code=renderGlFrameReadback(packageName)
    .replaceAll("com.mojang.blaze3d.platform.GlStateManager","net.minecraft.client.renderer.GlStateManager")
    .replaceAll("net.minecraft.client.gl.Framebuffer","net.minecraft.client.shader.Framebuffer")
    .replaceAll("MinecraftClient","Minecraft")
    .replace("import com.mojang.blaze3d.systems.RenderSystem;","import net.minecraft.client.renderer.OpenGlHelper;")
    .replaceAll("GlStateManager._genTexture()","GlStateManager.generateTexture()")
    .replaceAll("GlStateManager._bindTexture(","GlStateManager.bindTexture(")
    .replaceAll("GlStateManager._deleteTexture(","GlStateManager.deleteTexture(")
    .replaceAll("GlStateManager._glBindFramebuffer(","OpenGlHelper.glBindFramebuffer(")
    .replaceAll("GlStateManager._glDeleteFramebuffers(","OpenGlHelper.glDeleteFramebuffers(")
    .replaceAll("GlStateManager._glFramebufferTexture2D(","OpenGlHelper.glFramebufferTexture2D(")
    .replaceAll("GlStateManager._glBlitFrameBuffer(","glBlitFramebuffer(")
    .replaceAll("GlStateManager._disableScissorTest()","glDisable(GL_SCISSOR_TEST)")
    .replaceAll("GlStateManager._enableScissorTest()","glEnable(GL_SCISSOR_TEST)")
    .replaceAll("source.fbo","source.framebufferObject")
    .replaceAll("source.viewportWidth","source.framebufferWidth").replaceAll("source.viewportHeight","source.framebufferHeight")
    .replaceAll("source.textureWidth","source.framebufferTextureWidth").replaceAll("source.textureHeight","source.framebufferTextureHeight")
    .replaceAll("source.getColorAttachment()","source.framebufferTexture");
  code=exact(code,
    '    if (!RenderSystem.isOnRenderThread()) throw new IllegalStateException("render thread required");',
    '    Minecraft client=Minecraft.'+(target==="lwjgl1122"?'getMinecraft':'getInstance')+'();\n'+
    '    if (client==null || !client.'+threadCheck+'()) throw new IllegalStateException("render thread required");');
  code=exact(code,"  private record PackState(int buffer,int alignment,int rowLength,int skipRows,int skipPixels) {",
    "  private static final class PackState {\n    final int buffer,alignment,rowLength,skipRows,skipPixels;\n"+
    "    PackState(int b,int a,int r,int y,int x){buffer=b;alignment=a;rowLength=r;skipRows=y;skipPixels=x;}");
  code=exact(code,"    Framebuffer source=client.getFramebuffer();",
    "    if(!OpenGlHelper.isFramebufferEnabled())return null;\n    Framebuffer source=client.getFramebuffer();");
  if(target!=="lwjgl1122") {
    if(target==="forge1144") {
      code=code.replace("net.minecraft.client.renderer.GlStateManager","com.mojang.blaze3d.platform.GlStateManager")
        .replace("net.minecraft.client.renderer.OpenGlHelper","com.mojang.blaze3d.platform.GLX")
        .replaceAll("OpenGlHelper.","GLX.").replaceAll("GLX.isFramebufferEnabled()","GLX.isUsingFBOs()")
        .replace("GlStateManager.generateTexture()","GlStateManager.genTexture()")
        .replace("slot.fbo=glGenFramebuffers();","slot.fbo=GLX.glGenFramebuffers();");
    }
    if(mojmap) {
      code=code.replace("net.minecraft.client.renderer.GlStateManager","com.mojang.blaze3d.platform.GlStateManager")
        .replace("import net.minecraft.client.renderer.OpenGlHelper;\n","")
        .replace("    if(!OpenGlHelper.isFramebufferEnabled())return null;\n","")
        .replaceAll("OpenGlHelper.glBindFramebuffer(","GlStateManager._glBindFramebuffer(")
        .replaceAll("OpenGlHelper.glFramebufferTexture2D(","GlStateManager._glFramebufferTexture2D(")
        .replaceAll("OpenGlHelper.glDeleteFramebuffers(","GlStateManager._glDeleteFramebuffers(")
        .replaceAll("GlStateManager.generateTexture()","GlStateManager._genTexture()")
        .replaceAll("GlStateManager.bindTexture(","GlStateManager._bindTexture(")
        .replaceAll("GlStateManager.deleteTexture(","GlStateManager._deleteTexture(")
        .replace("client.getFramebuffer()","client.getMainRenderTarget()")
        .replaceAll("source.framebufferObject","source.frameBufferId")
        .replaceAll("source.framebufferTextureWidth","source.width")
        .replaceAll("source.framebufferTextureHeight","source.height")
        .replaceAll("source.framebufferWidth","source.viewWidth")
        .replaceAll("source.framebufferHeight","source.viewHeight")
        .replaceAll("source.framebufferTexture",target==="forge1165"?"source.getColorTextureId()":"source.colorTextureId");
    }
    const scope=mojmap
      ? "    return context!=0 && client!=null && client.level!=null && client.player!=null &&\n"+
        "        client.screen==null && client.isWindowActive() && !client.noRender && client.getWindow()!=null &&\n"+
        "        context==client.getWindow().getWindow()"
      : "    return context!=0 && client!=null && client.world!=null && client.player!=null &&\n"+
        "        client.currentScreen==null && client.isGameFocused() && !client.skipRenderWorld && client.mainWindow!=null &&\n"+
        "        context==client.mainWindow.getHandle()";
    const fbo=mojmap?"":target==="forge1144"?" && GLX.isUsingFBOs()":" && OpenGlHelper.isFramebufferEnabled()";
    return exact(code,
      "    return context!=0 && client!=null && client.world!=null && client.player!=null &&\n        client.currentScreen==null && client.isWindowFocused() && client.getWindow()!=null &&\n        context==client.getWindow().getHandle() && GL.getCapabilities().OpenGL32;",
      scope+" && (active==null || !active.revoked || active.context==context) &&\n        GL.getCapabilities().OpenGL32"+fbo+";");
  }
  code=code.replace("import org.lwjgl.opengl.GL;\nimport org.lwjgl.glfw.GLFW;",
    "import org.lwjgl.LWJGLException;\nimport org.lwjgl.opengl.Display;\nimport org.lwjgl.opengl.Drawable;\nimport org.lwjgl.opengl.ContextCapabilities;\nimport org.lwjgl.opengl.GLContext;\nimport org.lwjgl.opengl.GLSync;")
    .replaceAll("GLFW.glfwGetCurrentContext()","currentDrawable()")
    .replaceAll("long context","Drawable context")
    .replaceAll("long fence","GLSync fence")
    .replaceAll("slot.fence==0","slot.fence==null")
    .replaceAll("slot.fence!=0","slot.fence!=null")
    .replaceAll("slot.fence=0","slot.fence=null");
  code=exact(code,
    "    return context!=0 && client!=null && client.world!=null && client.player!=null &&\n        client.currentScreen==null && client.isWindowFocused() && client.getWindow()!=null &&\n        context==client.getWindow().getHandle() && GL.getCapabilities().OpenGL32;",
    "    return context!=null && client!=null && client.world!=null && client.player!=null &&\n        client.currentScreen==null && client.inGameHasFocus && Display.isActive() && !client.skipRenderWorld &&\n        (active==null || !active.revoked || current(active)) &&\n        GLContext.getCapabilities().OpenGL32 && OpenGlHelper.isFramebufferEnabled();");
  code=exact(code,"  public static boolean available(Minecraft client) {",
    "  static Drawable currentDrawable() {\n"+
    "    if(!Display.isCreated())return null;\n"+
    "    Drawable drawable=Display.getDrawable();\n"+
    "    try { return drawable!=null && Display.isCurrent() && drawable.isCurrent() ? drawable : null; }\n"+
    "    catch(LWJGLException unavailable){return null;}\n"+
    "  }\n\n  public static boolean available(Minecraft client) {");
  code=exact(code,"    private final Drawable context;\n    private GLSync fence;",
    "    private final Drawable context;\n    private final ContextCapabilities capabilities;\n    private GLSync fence;");
  code=exact(code,"this.context=context; }","this.context=context; this.capabilities=GLContext.getCapabilities(); }");
  code=exact(code,"active.context==currentDrawable()) cancel(active);",
    "active.context==currentDrawable() && active.capabilities==GLContext.getCapabilities()) cancel(active);");
  code=exact(code,"if(slot.revoked || currentDrawable()!=slot.context)","if(slot.revoked || !current(slot))");
  code=exact(code,"if(currentDrawable()!=slot.context)","if(!current(slot))");
  code=exact(code,"  /** Returns null when pending or rejected; use Slot.pending() to distinguish. */",
    "  private static boolean current(Slot slot) {\n"+
    "    return currentDrawable()==slot.context && slot.capabilities==GLContext.getCapabilities();\n"+
    "  }\n\n  /** Returns null when pending or rejected; use Slot.pending() to distinguish. */");
  code=exact(code,"width,height,0,GL_RGBA,GL_UNSIGNED_BYTE,0L);","width,height,0,GL_RGBA,GL_UNSIGNED_BYTE,(ByteBuffer)null);");
  code=exact(code,"0L,slot.bytes,GL_MAP_READ_BIT);","0L,slot.bytes,GL_MAP_READ_BIT,null);");
  return code;
}

const OLD_RECORDS=String.raw`    static final class Request {
      final String id;
      final long requestedAt;
      Request(String i,long t){id=i;requestedAt=t;}
      long requestedAt(){return requestedAt;}
    }
    static final class Frame {
      final String schema,sessionId,roundId,requestId,mimeType,dataBase64;
      final long frameSeq,tick,observedSeq,capturedAt;
      final int width,height;
      Frame(String schema,String sessionId,String roundId,String requestId,long frameSeq,long tick,long observedSeq,
            long capturedAt,int width,int height,String mimeType,String dataBase64) {
        this.schema=schema;this.sessionId=sessionId;this.roundId=roundId;this.requestId=requestId;
        this.frameSeq=frameSeq;this.tick=tick;this.observedSeq=observedSeq;this.capturedAt=capturedAt;
        this.width=width;this.height=height;this.mimeType=mimeType;this.dataBase64=dataBase64;
      }
    }
`;

const OLD_SCOPE=String.raw`    static boolean previewWorldChecked, previewWorldAllowed;
    static boolean previewWorld() {
      if(previewWorldChecked)return previewWorldAllowed;
      if(engine==null || heldView==null)return false;
      previewWorldChecked=true;
      try {
        Minecraft c=heldView.client;
        net.minecraft.server.integrated.IntegratedServer local=c.getIntegratedServer();
        if(local==null || local.getPublic() || c.getCurrentServerData()!=null)return false;
        String name="mc-skill-live-"+engine.sessionId;
        if(!name.equals(local.getFolderName()))return false;
        Path root=java.nio.file.Paths.get(System.getenv("MC_SKILL_PLAYTEST_LIVE_SANDBOX"));
        if(!root.isAbsolute() || !root.equals(root.toRealPath()) ||
            !root.equals(c.gameDir.toPath().toRealPath()) || !root.equals(local.getDataDirectory().toPath().toRealPath())) return false;
        return previewWorldAllowed=ownsPreviewPath(root,name,engine.sessionId);
      } catch(IOException | RuntimeException unverified) { return false; }
    }
    static boolean ownsPreviewPath(Path root,String name,String session) {
      if(session==null || !session.matches("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")
          || !("mc-skill-live-"+session).equals(name) || !root.isAbsolute())return false;
      try {
        if(!root.equals(root.toRealPath()))return false;
        Path saves=root.resolve("saves"), world=saves.resolve(name);
        if(!Files.isDirectory(saves,NOFOLLOW_LINKS) || !saves.equals(saves.toRealPath()) ||
            !Files.isDirectory(world,NOFOLLOW_LINKS) || !world.equals(world.toRealPath()))return false;
        Map<String,String> marker=read(world.resolve("mc-skill-live-owner.json"));
        return marker!=null && required(marker,"schema","sessionId","world") &&
          "mc-skill/lwjgl2-private-frame-world@1".equals(marker.get("schema")) &&
          session.equals(marker.get("sessionId")) && name.equals(marker.get("world"));
      } catch(IOException | RuntimeException unverified) { return false; }
    }
`;

/** Keep request, TTL, mailbox, JPEG queue and scope publication shared with the modern PBO lane. */
export function installLegacyGlLane(control: string, modern: string, target: LegacyGlTarget): string {
  const yarn=target==="yarn1165";
  const common=useGlFrameReadback(modern);
  const begin=common.indexOf("  private static final class FrameLane {");
  const end=common.indexOf("  static final class GameView implements View {",begin);
  if(begin<0 || end<=begin)throw new Error("Missing modern frame policy");
  let lane=common.slice(begin,end);
  const start=lane.indexOf("    record Request("), job=lane.indexOf("    static final class Job",start);
  if(start<0 || job<=start)throw new Error("Missing frame data envelope types");
  lane=lane.slice(0,start)+OLD_RECORDS+lane.slice(job);
  lane=exact(lane,
    "          && heldView.client.getOverlay()==null && heldView.client.isInSingleplayer() && heldView.client.getServer()!=null\n          && !heldView.client.getServer().isRemote();",
    "          && previewWorld();");
  lane=exact(lane,
    "          && heldView.client.isInSingleplayer() && heldView.client.getOverlay()==null\n          && heldView.client.getServer()!=null && !heldView.client.getServer().isRemote()) {",
    "          && previewWorld()) {");
  lane=exact(lane,"    static boolean freshEngine() {",
    (yarn?"    static boolean previewWorld() { return heldView!=null && heldView.ownedPreviewWorld(); }\n":target!=="lwjgl1122"?"    static boolean previewWorld() { return true; /* This adapter’s GameView.safe verifies its exact marker. */ }\n":OLD_SCOPE)+"    static boolean freshEngine() {");
  lane=exact(lane,
    "              !(pixels.getRaster().getDataBuffer() instanceof java.awt.image.DataBufferInt buffer)) {",
    "              !(pixels.getRaster().getDataBuffer() instanceof java.awt.image.DataBufferInt)) {");
  lane=exact(lane,"          int[] copy=buffer.getData();",
    "          int[] copy=((java.awt.image.DataBufferInt)pixels.getRaster().getDataBuffer()).getData();");
  for(const [s,t] of [
    ["var slot=pbo","GameGlFrameReadback.Slot slot=pbo"],
    ["var pixels=GameGlFrameReadback.poll(pbo)","java.awt.image.BufferedImage pixels=GameGlFrameReadback.poll(pbo)"],
    ["var framebuffer=client.getFramebuffer()",(yarn?"net.minecraft.client.gl.Framebuffer":"net.minecraft.client.shader.Framebuffer")+" framebuffer=client.getFramebuffer()"],
    ["var pending=new Job","Job pending=new Job"],
    ["var next=GameGlFrameReadback.tryStart","GameGlFrameReadback.Slot next=GameGlFrameReadback.tryStart"],
    ["var dummy=new java.awt.image.BufferedImage","java.awt.image.BufferedImage dummy=new java.awt.image.BufferedImage"],
    ["var writers=javax.imageio.ImageIO","Iterator<javax.imageio.ImageWriter> writers=javax.imageio.ImageIO"],
    ["var writer=writers.next()","javax.imageio.ImageWriter writer=writers.next()"],
    ["var out=new ByteArrayOutputStream","ByteArrayOutputStream out=new ByteArrayOutputStream"],
    ["var params=writer.getDefaultWriteParam()","javax.imageio.ImageWriteParam params=writer.getDefaultWriteParam()"],
    ["var memory=new javax.imageio.stream.MemoryCacheImageOutputStream","javax.imageio.stream.MemoryCacheImageOutputStream memory=new javax.imageio.stream.MemoryCacheImageOutputStream"],
    ["var rgb=new java.awt.image.BufferedImage","java.awt.image.BufferedImage rgb=new java.awt.image.BufferedImage"],
    ["var envelope=new Frame","Frame envelope=new Frame"],
    ["MinecraftClient",yarn?"MinecraftClient":"Minecraft"],
    ["framebuffer.viewportWidth",yarn?"framebuffer.viewportWidth":"framebuffer.framebufferWidth"],
    ["framebuffer.viewportHeight",yarn?"framebuffer.viewportHeight":"framebuffer.framebufferHeight"],
  ] as const) {
    if(!lane.includes(s))throw new Error("Missing legacy frame Java type: "+s);
    lane=lane.replaceAll(s,t);
  }
  if(target==="forge1152"||target==="forge1165") lane=lane.replaceAll("client.getFramebuffer()","client.getMainRenderTarget()")
    .replaceAll("framebuffer.framebufferWidth","framebuffer.viewWidth").replaceAll("framebuffer.framebufferHeight","framebuffer.viewHeight");
  if(/\bvar\s+\w+\s*=|\brecord\s+\w+\(|Files\.writeString\(/.test(lane))
    throw new Error("Wrong legacy frame dialect");
  const low=control.indexOf("  private static final class FrameLane {");
  const high=control.indexOf("  static final class GameView implements View {",low);
  if(low<0 || high<=low || !control.slice(low,high).includes("OPTED=false"))
    throw new Error("Expected the non-rendering legacy control stub");
  return control.slice(0,low)+lane+control.slice(high);
}
