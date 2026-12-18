/** Exact NeoForge 21.11.45 Mojmap render/tick adapter, checked against that named ABI. */
export function remapNeoLive12111(yarn: string, revision?: "26.2"|"26.3"): string {
  const names: ReadonlyArray<readonly [string,string]> = [
  [
    "import net.minecraft.client.gl.Framebuffer;",
    "import com.mojang.blaze3d.pipeline.RenderTarget;"
  ],
  [
    "import net.minecraft.client.gl.SimpleFramebuffer;",
    "import com.mojang.blaze3d.pipeline.TextureTarget;"
  ],
  [
    "import net.minecraft.client.option.KeyBinding;",
    "import net.minecraft.client.KeyMapping;"
  ],
  [
    "import net.minecraft.client.util.InputUtil;",
    "import com.mojang.blaze3d.platform.InputConstants;\nimport org.lwjgl.glfw.GLFW;"
  ],
  [
    "MinecraftClient",
    "Minecraft"
  ],
  [
    "client.runDirectory",
    "client.gameDirectory"
  ],
  [
    ".isInSingleplayer()",
    ".hasSingleplayerServer()"
  ],
  [
    ".getServer()",
    ".getSingleplayerServer()"
  ],
  [
    ".isRemote()",
    ".isPublished()"
  ],
  [
    ".getFramebuffer()",
    ".getMainRenderTarget()"
  ],
  [
    ".textureWidth",
    ".width"
  ],
  [
    ".textureHeight",
    ".height"
  ],
  [
    ".getColorAttachmentView()",
    ".getColorTextureView()"
  ],
  [
    ".getColorAttachment()",
    ".getColorTexture()"
  ],
  [
    "Framebuffer source",
    "RenderTarget source"
  ],
  [
    "new SimpleFramebuffer(",
    "new TextureTarget("
  ],
  [
    "small.delete()",
    "small.destroyBuffers()"
  ],
  [
    "source.drawBlit(",
    "source.blitAndBlendToTexture("
  ],
  [
    "net.minecraft.client.util.ScreenshotRecorder",
    "net.minecraft.client.Screenshot"
  ],
  [
    "net.minecraft.client.texture.NativeImage",
    "com.mojang.blaze3d.platform.NativeImage"
  ],
  [
    "client.isOnThread()",
    "client.isSameThread()"
  ],
  [
    "image.getColorArgb(",
    "image.getPixel("
  ],
  [
    "KeyBinding",
    "KeyMapping"
  ],
  [
    "client.world",
    "client.level"
  ],
  [
    "client.currentScreen",
    "client.screen"
  ],
  [
    "client.isWindowFocused()",
    "client.isWindowActive()"
  ],
  [
    "window.getHandle()",
    "window.handle()"
  ],
  [
    "InputUtil.isKeyPressed(window,InputUtil.GLFW_KEY_ESCAPE)",
    "InputConstants.isKeyDown(window,GLFW.GLFW_KEY_ESCAPE)"
  ],
  [
    "client.player.getYaw()",
    "client.player.getYRot()"
  ],
  [
    "client.options.forwardKey",
    "client.options.keyUp"
  ],
  [
    "client.options.backKey",
    "client.options.keyDown"
  ],
  [
    "client.options.leftKey",
    "client.options.keyLeft"
  ],
  [
    "client.options.rightKey",
    "client.options.keyRight"
  ],
  [
    "next.isPressed()",
    "next.isDown()"
  ],
  [
    "owned.setPressed(",
    "owned.setDown("
  ]
];
  let result=yarn;
  for (const [from,to] of names) {
    if (!result.includes(from)) throw new Error("Mojmap 1.21.11 source seam changed: "+from);
    result=result.replaceAll(from,to);
  }
  if (revision) {
    const modern: ReadonlyArray<readonly [string,string]> = [
      ["client.getMainRenderTarget()","client.gameRenderer.mainRenderTarget()"],
      ["client.screen","client.gui.screen()"],
      [".getOverlay()",".gui.overlay()"],
      ["width,height,false);","width,height,"+(revision==="26.2" ? "false,source.getColorTexture().getFormat()" : "source.getColorTexture().getFormat(),null")+");"],
      ["clearColorTexture(small.getColorTexture(),0xff000000)","clearColorTexture(small.getColorTexture(),new org.joml.Vector4f(0,0,0,1))"],
      ["source.blitAndBlendToTexture(small.getColorTextureView())","source.blitAndBlendToTexture(small.getColorTextureView(),small.getDepthTextureView())"],
    ];
    for (const [from,to] of modern) {
      if (!result.includes(from)) throw new Error("Mojmap "+revision+" renderer source seam changed: "+from);
      result=result.replaceAll(from,to);
    }
    // Use vanilla's input facade. RenderPearl removed the Window parameter and the LWJGL GLFW compile dependency.
    result=result.replace("import org.lwjgl.glfw.GLFW;\n","").replace(
      "InputConstants.isKeyDown(window,GLFW.GLFW_KEY_ESCAPE)",
      revision==="26.2" ? "InputConstants.isKeyDown(window,InputConstants.KEY_ESCAPE)" : "InputConstants.isKeyDown(InputConstants.KEY_ESCAPE)",
    );
  }
  return result;
}

export function renderNeoLiveEntry12111(packageName: string, sessionId: string, frame=true, endPhase=false): string {
  const tick = endPhase ? "TickEvent.ClientTickEvent" : "ClientTickEvent.Post";
  const renderKind=endPhase ? "TickEvent.RenderTickEvent" : "RenderFrameEvent.Post";
  return `package ${packageName};

import net.minecraft.client.Minecraft;
import net.neoforged.neoforge.${endPhase?"event.TickEvent":"client.event.ClientTickEvent"};
${frame&&!endPhase?"import net.neoforged.neoforge.client.event.RenderFrameEvent;\n":""}import net.neoforged.neoforge.common.NeoForge;

public final class PlaytestQaDriver {
  private static final String SESSION = ${JSON.stringify(sessionId)};
  private static final String ROUND = java.util.UUID.randomUUID().toString();
  private static boolean registered;
  private PlaytestQaDriver() {}
  /** Call from the dedicated dev mod's CLIENT-only entrypoint. No registration in a normal mod/server. */
  public static void register() {
    if (registered || !SESSION.equals(System.getenv("MC_SKILL_PLAYTEST_LIVE_SESSION"))) return;
    NeoForge.EVENT_BUS.addListener(PlaytestQaDriver::clientTick);
    ${frame?"NeoForge.EVENT_BUS.addListener(PlaytestQaDriver::renderFrame);":""}
    registered=true;
  }
  private static void clientTick(${tick} event) {
    ${endPhase?"if (event.phase != TickEvent.Phase.END) return;":""}
    try { PlaytestLive.tick(Minecraft.getInstance(),SESSION,ROUND); }
    catch (RuntimeException stopped) { PlaytestLive.stop(); }
  }
  ${frame?`private static void renderFrame(${renderKind} event) {
    ${endPhase?"if (event.phase != TickEvent.Phase.END) return;":""}
    try { PlaytestLive.renderOptInFrame(Minecraft.getInstance()); }
    catch (RuntimeException stopped) { PlaytestLive.stop(); }
  }`:""}
}
`;
}

/** Older Forge dispatches Phase.END; Forge 49.2.0 uses the explicit Post subclass. */
export function renderForgeLiveEntry1201(packageName: string, sessionId: string, post=false, frame=false): string {
  const kind=post ? "TickEvent.ClientTickEvent.Post" : "TickEvent.ClientTickEvent";
  const renderKind=post ? "TickEvent.RenderTickEvent.Post" : "TickEvent.RenderTickEvent";
  return `package ${packageName};

import net.minecraft.client.Minecraft;
import net.minecraftforge.event.TickEvent;
import net.minecraftforge.common.MinecraftForge;

public final class PlaytestQaDriver {
  private static final String SESSION = ${JSON.stringify(sessionId)};
  private static final String ROUND = java.util.UUID.randomUUID().toString();
  private static boolean registered;
  private PlaytestQaDriver() {}
  /** Call from the dedicated dev mod's CLIENT-only entrypoint. Never register on a server. */
  public static void register() {
    if (registered || !SESSION.equals(System.getenv("MC_SKILL_PLAYTEST_LIVE_SESSION"))) return;
    MinecraftForge.EVENT_BUS.addListener(PlaytestQaDriver::clientTick);
    ${frame?"MinecraftForge.EVENT_BUS.addListener(PlaytestQaDriver::renderFrame);":""}
    registered=true;
  }
  private static void clientTick(${kind} event) {
    ${post ? "" : "if (event.phase != TickEvent.Phase.END) return;"}
    try { PlaytestLive.tick(Minecraft.getInstance(),SESSION,ROUND); }
    catch (RuntimeException stopped) { PlaytestLive.stop(); }
  }
  ${frame?`private static void renderFrame(${renderKind} event) {
    ${post?"":"if (event.phase != TickEvent.Phase.END) return;"}
    try { PlaytestLive.renderOptInFrame(Minecraft.getInstance()); }
    catch (RuntimeException stopped) { PlaytestLive.stop(); }
  }`:""}
}
`;
}

/** Fabric API's native end-tick callback, also provided through Quilt's Fabric compatibility. */
export function renderFabricCompatibleLiveEntry(packageName: string, sessionId: string): string {
  return `package ${packageName};

import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;

public final class PlaytestQaDriver implements ClientModInitializer {
  private static final String SESSION = ${JSON.stringify(sessionId)};
  private static final String ROUND = java.util.UUID.randomUUID().toString();
  private static boolean registered;
  @Override public void onInitializeClient() {
    if (registered || !SESSION.equals(System.getenv("MC_SKILL_PLAYTEST_LIVE_SESSION"))) return;
    ClientTickEvents.END_CLIENT_TICK.register(client -> {
      try { PlaytestLive.tick(client,SESSION,ROUND); }
      catch (RuntimeException stopped) { PlaytestLive.stop(); }
    });
    registered=true;
  }
}
`;
}

/** Injection is the exact private/public renderFrame callsite; 26.3 changed GameRenderer's signature. */
export function renderFabricLiveFrameMixin26(packageName: string, revision?: "26.2"|"26.3"): string {
  const descriptor=revision==="26.3" ? "()V" : "(Lnet/minecraft/client/DeltaTracker;Z)V";
  return `package ${packageName}.mixin;

import net.minecraft.client.Minecraft;
import ${packageName}.PlaytestLive;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(Minecraft.class)
public abstract class PlaytestLiveFrameMixin {
  @Inject(method="renderFrame(Z)V", at=@At(value="INVOKE",
      target="Lnet/minecraft/client/renderer/GameRenderer;render${descriptor}",
      shift=At.Shift.AFTER), require=1)
  private void mcSkillCaptureFrame(boolean tick, CallbackInfo ci) {
    PlaytestLive.renderOptInFrame((Minecraft)(Object)this);
  }
}
`;
}
