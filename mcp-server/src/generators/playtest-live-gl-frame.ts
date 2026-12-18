export function renderGlFrameReadback(packageName: string, mojmap=false): string {
  const java=String.raw`package ${packageName};

import com.mojang.blaze3d.platform.GlStateManager;
import com.mojang.blaze3d.systems.RenderSystem;
import java.awt.image.BufferedImage;
import java.awt.image.DataBufferInt;
import java.nio.ByteBuffer;
import net.minecraft.client.MinecraftClient;
import net.minecraft.client.gl.Framebuffer;
import org.lwjgl.opengl.GL;
import org.lwjgl.glfw.GLFW;
import static org.lwjgl.opengl.GL11.*;
import static org.lwjgl.opengl.GL12.*;
import static org.lwjgl.opengl.GL15.*;
import static org.lwjgl.opengl.GL21.*;
import static org.lwjgl.opengl.GL30.*;
import static org.lwjgl.opengl.GL32.*;

/**
 * Exact enabled pre-renderer-rewrite Java Minecraft GL readback. Invoke ONLY on the game's render thread.
 * Caller owns opt-in, round identity, scope checks, time budget and worker encoding.
 * This provider never reads a desktop or a full-size pixel buffer and does not wait for a fence.
 */
public final class GameGlFrameReadback {
  private GameGlFrameReadback() {}
  // One operation per game GL context at a time. Game render thread owns these fields.
  private static Slot active;
  public static final class Slot {
    private final int width, height, bytes;
    private int fbo, tex, pack;
    private final long context;
    private long fence;
    private boolean revoked;
    private Slot(int width,int height,long context) { this.width=width; this.height=height; this.bytes=width*height*4; this.context=context; }
    /** Only on the render thread. A null poll result is pending only while this is true. */
    public boolean pending() { requireRenderThread(); return active==this && !revoked; }
  }

  private static void requireRenderThread() {
    if (!RenderSystem.isOnRenderThread()) throw new IllegalStateException("render thread required");
  }

  public static boolean available(MinecraftClient client) {
    requireRenderThread();
    long context=GLFW.glfwGetCurrentContext();
    return context!=0 && client!=null && client.world!=null && client.player!=null &&
        client.currentScreen==null && client.isWindowFocused() && client.getWindow()!=null &&
        context==client.getWindow().getHandle() && GL.getCapabilities().OpenGL32;
  }

  public static void reclaimRevoked() {
    requireRenderThread();
    if(active!=null && active.revoked && active.context==GLFW.glfwGetCurrentContext()) cancel(active);
  }

  public static Slot tryStart(MinecraftClient client,int width,int height) {
    requireRenderThread();
    reclaimRevoked();
    if(active!=null || !validSize(width,height) || !available(client)) return null;
    long context=GLFW.glfwGetCurrentContext();
    Framebuffer source=client.getFramebuffer();
    if(source==null || source.fbo<=0 || source.viewportWidth<width || source.viewportHeight<height ||
       source.viewportWidth>source.textureWidth || source.viewportHeight>source.textureHeight) return null;
    Slot slot=new Slot(width,height,context);
    // No viewport or active texture-unit change anywhere below. Restore that unit's 2D binding.
    int prevRead=glGetInteger(GL_READ_FRAMEBUFFER_BINDING), prevDraw=glGetInteger(GL_DRAW_FRAMEBUFFER_BINDING);
    int prevTexture=glGetInteger(GL_TEXTURE_BINDING_2D);
    int prevUnpack=glGetInteger(GL_PIXEL_UNPACK_BUFFER_BINDING);
    PackState prevPack=new PackState();
    boolean scissor=glIsEnabled(GL_SCISSOR_TEST);
    boolean committed=false;
    try {
      slot.tex=GlStateManager._genTexture();
      slot.fbo=glGenFramebuffers();
      slot.pack=glGenBuffers();
      if(slot.tex==0 || slot.fbo==0 || slot.pack==0) return null;
      GlStateManager._bindTexture(slot.tex);
      // A null upload pointer must not be interpreted as a bound game's unpack-buffer offset.
      glBindBuffer(GL_PIXEL_UNPACK_BUFFER,0);
      glTexImage2D(GL_TEXTURE_2D,0,GL_RGBA8,width,height,0,GL_RGBA,GL_UNSIGNED_BYTE,0L);
      glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MIN_FILTER,GL_NEAREST);
      glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MAG_FILTER,GL_NEAREST);
      GlStateManager._glBindFramebuffer(GL_DRAW_FRAMEBUFFER,slot.fbo);
      GlStateManager._glFramebufferTexture2D(GL_DRAW_FRAMEBUFFER,GL_COLOR_ATTACHMENT0,GL_TEXTURE_2D,slot.tex,0);
      glDrawBuffer(GL_COLOR_ATTACHMENT0); // private FBO property only
      if(glCheckFramebufferStatus(GL_DRAW_FRAMEBUFFER)!=GL_FRAMEBUFFER_COMPLETE)return null;
      GlStateManager._glBindFramebuffer(GL_READ_FRAMEBUFFER,source.fbo);
      // Do not change any of the game's per-FBO read buffer state.
      if(glCheckFramebufferStatus(GL_READ_FRAMEBUFFER)!=GL_FRAMEBUFFER_COMPLETE ||
         glGetInteger(GL_READ_BUFFER)!=GL_COLOR_ATTACHMENT0 ||
         glGetFramebufferAttachmentParameteri(GL_READ_FRAMEBUFFER,GL_COLOR_ATTACHMENT0,GL_FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE)!=GL_TEXTURE ||
         glGetFramebufferAttachmentParameteri(GL_READ_FRAMEBUFFER,GL_COLOR_ATTACHMENT0,GL_FRAMEBUFFER_ATTACHMENT_OBJECT_NAME)!=source.getColorAttachment() ||
         glGetFramebufferAttachmentParameteri(GL_READ_FRAMEBUFFER,GL_COLOR_ATTACHMENT0,GL_FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE)!=GL_UNSIGNED_NORMALIZED ||
         glGetFramebufferAttachmentParameteri(GL_READ_FRAMEBUFFER,GL_COLOR_ATTACHMENT0,GL_FRAMEBUFFER_ATTACHMENT_COLOR_ENCODING)!=GL_LINEAR)return null;
      if(scissor)GlStateManager._disableScissorTest();
      GlStateManager._glBlitFrameBuffer(0,0,source.viewportWidth,source.viewportHeight,
        0,0,width,height,GL_COLOR_BUFFER_BIT,GL_LINEAR);
      GlStateManager._glBindFramebuffer(GL_READ_FRAMEBUFFER,slot.fbo);
      glReadBuffer(GL_COLOR_ATTACHMENT0); // private FBO property only
      glBindBuffer(GL_PIXEL_PACK_BUFFER,slot.pack);
      glBufferData(GL_PIXEL_PACK_BUFFER,slot.bytes,GL_STREAM_READ);
      if(glGetBufferParameteri(GL_PIXEL_PACK_BUFFER,GL_BUFFER_SIZE)!=slot.bytes)return null;
      PackState.tightlyPacked();
      glReadPixels(0,0,width,height,GL_RGBA,GL_UNSIGNED_BYTE,0L);
      slot.fence=glFenceSync(GL_SYNC_GPU_COMMANDS_COMPLETE,0);
      if(slot.fence==0)return null;
      committed=true;
      active=slot;
      return slot;
    } finally {
      // Later old-renderer versions cache separate READ / DRAW bindings. Restore through the wrappers.
      try {
        GlStateManager._glBindFramebuffer(GL_READ_FRAMEBUFFER,prevRead);
        GlStateManager._glBindFramebuffer(GL_DRAW_FRAMEBUFFER,prevDraw);
        if(scissor)GlStateManager._enableScissorTest();
        prevPack.restore();
        glBindBuffer(GL_PIXEL_UNPACK_BUFFER,prevUnpack);
        GlStateManager._bindTexture(prevTexture);
      } finally {
        if(!committed)destroy(slot);
      }
    }
  }

  /** Returns null when pending or rejected; use Slot.pending() to distinguish. */
  public static BufferedImage poll(Slot slot) {
    requireRenderThread();
    if(slot==null || active!=slot)return null;
    if(slot.revoked || GLFW.glfwGetCurrentContext()!=slot.context){cancel(slot);return null;}
    int status=glClientWaitSync(slot.fence,0,0L); // even on a slow GPU, never wait here
    if(status==GL_TIMEOUT_EXPIRED)return null;
    if(status!=GL_ALREADY_SIGNALED && status!=GL_CONDITION_SATISFIED){cancel(slot);return null;}
    int previous=glGetInteger(GL_PIXEL_PACK_BUFFER_BINDING);
    try {
      glBindBuffer(GL_PIXEL_PACK_BUFFER,slot.pack);
      ByteBuffer mapped=glMapBufferRange(GL_PIXEL_PACK_BUFFER,0L,slot.bytes,GL_MAP_READ_BIT);
      if(mapped==null)return null;
      BufferedImage result;
      boolean valid;
      try { result=rgbaToImage(mapped,slot.width,slot.height); }
      finally { valid=glUnmapBuffer(GL_PIXEL_PACK_BUFFER); }
      return valid ? result : null;
    } finally {
      glBindBuffer(GL_PIXEL_PACK_BUFFER,previous);
      cancel(slot);
    }
  }

  public static void cancel(Slot slot) {
    requireRenderThread();
    if(slot==null || active!=slot)return;
    slot.revoked=true;
    // Never use or delete a different context's numeric GL resource IDs.
    // A lost context leaves one revoked slot; only original-context reentry can reclaim it.
    if(GLFW.glfwGetCurrentContext()!=slot.context)return;
    active=null;
    destroy(slot);
  }

  private static void destroy(Slot slot) {
    if(slot.fence!=0)glDeleteSync(slot.fence);
    if(slot.pack!=0)glDeleteBuffers(slot.pack);
    if(slot.fbo!=0)GlStateManager._glDeleteFramebuffers(slot.fbo);
    if(slot.tex!=0)GlStateManager._deleteTexture(slot.tex);
  }

  private static boolean validSize(int width,int height) {return width>0 && width<=512 && height>0 && height<=384;}
  /** Read OpenGL's bottom-to-top RGBA memory; copy to Java-owned top-to-bottom RGB. */
  static BufferedImage rgbaToImage(ByteBuffer bytes,int width,int height) {
    if(bytes==null || !validSize(width,height) || bytes.remaining()!=width*height*4)
      throw new IllegalArgumentException("unexpected readback size");
    BufferedImage result=new BufferedImage(width,height,BufferedImage.TYPE_INT_RGB);
    int[] pixels=((DataBufferInt)result.getRaster().getDataBuffer()).getData();
    int from=bytes.position(), stride=width*4;
    for(int y=0;y<height;y++) {
      int src=from+(height-1-y)*stride;
      for(int x=0;x<width;x++,src+=4)
        pixels[y*width+x]=(Byte.toUnsignedInt(bytes.get(src))<<16)
          |(Byte.toUnsignedInt(bytes.get(src+1))<<8)|Byte.toUnsignedInt(bytes.get(src+2));
    }
    return result;
  }

  private record PackState(int buffer,int alignment,int rowLength,int skipRows,int skipPixels) {
    PackState(){this(glGetInteger(GL_PIXEL_PACK_BUFFER_BINDING),glGetInteger(GL_PACK_ALIGNMENT),
      glGetInteger(GL_PACK_ROW_LENGTH),glGetInteger(GL_PACK_SKIP_ROWS),glGetInteger(GL_PACK_SKIP_PIXELS));}
    static void tightlyPacked(){
      glPixelStorei(GL_PACK_ALIGNMENT,1);glPixelStorei(GL_PACK_ROW_LENGTH,0);
      glPixelStorei(GL_PACK_SKIP_ROWS,0);glPixelStorei(GL_PACK_SKIP_PIXELS,0);
    }
    void restore(){
      glPixelStorei(GL_PACK_ALIGNMENT,alignment);glPixelStorei(GL_PACK_ROW_LENGTH,rowLength);
      glPixelStorei(GL_PACK_SKIP_ROWS,skipRows);glPixelStorei(GL_PACK_SKIP_PIXELS,skipPixels);
      glBindBuffer(GL_PIXEL_PACK_BUFFER,buffer);
    }
  }
}

`;
  return mojmap ? java
    .replaceAll("net.minecraft.client.MinecraftClient","net.minecraft.client.Minecraft")
    .replaceAll("net.minecraft.client.gl.Framebuffer","com.mojang.blaze3d.pipeline.RenderTarget")
    .replaceAll("MinecraftClient","Minecraft").replace("Framebuffer source=","RenderTarget source=")
    .replaceAll("client.world","client.level").replaceAll("client.currentScreen","client.screen")
    .replaceAll("client.isWindowFocused()","client.isWindowActive()")
    .replaceAll("client.getWindow().getHandle()","client.getWindow().getWindow()")
    .replaceAll("client.getFramebuffer()","client.getMainRenderTarget()")
    .replaceAll("source.fbo","source.frameBufferId")
    .replaceAll("source.viewportWidth","source.viewWidth").replaceAll("source.viewportHeight","source.viewHeight")
    .replaceAll("source.textureWidth","source.width").replaceAll("source.textureHeight","source.height")
    .replaceAll("source.getColorAttachment()","source.getColorTextureId()")
    : java;
}

/** Exact typed capture pipeline; the pixels always come from the selected game framebuffer. */
export function useGlFrameReadback(source: string, mojmap=false): string {
  const client=mojmap?"Minecraft":"MinecraftClient";
  const begin=source.indexOf("    static void render("+client+" client) {");
  const end=source.indexOf("    static void warmEncoder() {",begin);
  if(begin<0 || end<=begin) throw new Error("Missing exact Yarn GL frame seam");
  const before=source.slice(0,begin).replace("import net.minecraft.client.gl.SimpleFramebuffer;\n","")
    .replace("import com.mojang.blaze3d.systems.RenderSystem;\n","")
    .replace("import com.mojang.blaze3d.pipeline.TextureTarget;\n","");
  const callback=source.slice(end);
  const lane=String.raw`    static GameGlFrameReadback.Slot pbo;
    static void releaseReadback() {
      var slot=pbo;
      if (slot==null) return;
      pbo=null;
      try { GameGlFrameReadback.cancel(slot); }
      finally { if (job!=null) job.done=true; } // This slot has not handed off to the encoder.
    }
    static void render(MinecraftClient client) {
      if (!OPTED || mailbox==null) return;
      Job unsubmitted=null;
      try {
        GameGlFrameReadback.reclaimRevoked();
        seenRender=GameGlFrameReadback.available(client);
        long now=System.currentTimeMillis();
        if (!ready() || heldView.client!=client) { invalidate(); releaseReadback(); return; }
        if (publishedAt>0 && (!fresh(now,publishedAt)||!fresh(now,publishedRequestedAt))) clearPublished();
        if (pbo!=null) {
          // Scope and TTL must still be valid before polling or copying any bounded game pixels.
          Job pending=job;
          if (pending==null || pending.cancelled || !engine.matches(pending.session,pending.round)
              || !withinFrameBudget(pending) || !mailboxAllows(mailbox)) {
            invalidate();releaseReadback();return;
          }
          var pixels=GameGlFrameReadback.poll(pbo);
          if (pixels==null) {
            if (!pbo.pending()) { invalidate();releaseReadback(); }
            return;
          }
          pbo=null; unsubmitted=pending;
          if (!ready() || !withinFrameBudget(pending) || !mailboxAllows(mailbox)) {
            pending.cancelled=true;pending.done=true;return;
          }
          int width=pixels.getWidth(),height=pixels.getHeight();
          if (width<=0 || width>512 || height<=0 || height>384 ||
              !(pixels.getRaster().getDataBuffer() instanceof java.awt.image.DataBufferInt buffer)) {
            pending.cancelled=true;pending.done=true;return;
          }
          int[] copy=buffer.getData();
          if (copy.length!=width*height) {pending.cancelled=true;pending.done=true;return;}
          trace(pending,"pbo_readback_copied");
          ENCODER.execute(() -> encode(pending,copy,width,height)); // worker never sees any GL resource.
          return;
        }
        drainFinished();
        if (job!=null) return;
        long mono=System.nanoTime();
        if (lastRequest!=0 && mono-lastRequest<CADENCE) return;
        if (!Files.exists(mailbox.resolve("frame-request.json"),NOFOLLOW_LINKS)) return;
        if (!mailboxAllows(mailbox)) { invalidate(); return; }
        Request request=claimFrame(mailbox,System::currentTimeMillis);
        if (request==null) return;
        var framebuffer=client.getFramebuffer();
        if (framebuffer==null || framebuffer.viewportWidth<=0 || framebuffer.viewportHeight<=0
            || (long)framebuffer.viewportWidth*framebuffer.viewportHeight>4_194_304L) return;
        double scale=Math.min(1.0,Math.min(512.0/framebuffer.viewportWidth,384.0/framebuffer.viewportHeight));
        int width=Math.max(1,(int)Math.floor(framebuffer.viewportWidth*scale));
        int height=Math.max(1,(int)Math.floor(framebuffer.viewportHeight*scale));
        long started=System.currentTimeMillis();
        if (!fresh(started,request.requestedAt)) return;
        var pending=new Job(request,engine,started,mailbox,frameSeq+1);
        var next=GameGlFrameReadback.tryStart(client,width,height);
        if (next==null) {trace(pending,"pbo_gpu_rejected");return;}
        pbo=next; job=pending;
        lastRequest=System.nanoTime(); // only an actual GPU slot consumes cadence.
        trace(pending,"pbo_gpu_queued");
      } catch (IOException | RuntimeException | LinkageError failed) {
        invalidate();
        if (unsubmitted!=null) unsubmitted.done=true;
        try { releaseReadback(); }
        catch (RuntimeException | LinkageError cleanupFailed) { trace("pbo_cleanup_failed"); }
        seenRender=false;
        trace("pbo_error_"+failed.getClass().getSimpleName());
      }
    }
`;
  const captured=mojmap?lane.replaceAll("MinecraftClient","Minecraft")
    .replaceAll("client.getFramebuffer()","client.getMainRenderTarget()")
    .replaceAll("framebuffer.viewportWidth","framebuffer.viewWidth").replaceAll("framebuffer.viewportHeight","framebuffer.viewHeight"):lane;
  const glue=before+captured+callback;
  // Even after stop, the renderer may run once more to release its private resource; ready() is still false.
  if(!glue.includes("renderOptInFrame("+client+" client) { FrameLane.render(client); }")) throw new Error("Missing exact stopped-render seam");
  return glue;
}
