package com.bandd.playtest.fabric144;

import com.bandd.playtest.core.CommandResult;
import com.bandd.playtest.core.GameBridge;
import com.bandd.playtest.core.GuiResult;
import com.bandd.playtest.core.Json;
import com.bandd.playtest.core.MiningTracker;
import net.minecraft.client.MinecraftClient;
import net.minecraft.client.network.ClientPlayerEntity;
import net.minecraft.client.options.KeyBinding;
import net.minecraft.client.util.ScreenshotUtils;
import net.minecraft.world.GameMode;
import net.minecraft.world.level.LevelGeneratorType;
import net.minecraft.world.level.LevelInfo;

import net.minecraft.client.gui.screen.ConnectScreen;
import net.minecraft.client.gui.screen.DownloadingTerrainScreen;
import net.minecraft.client.gui.screen.LevelLoadingScreen;
import net.minecraft.server.integrated.IntegratedServer;
import java.io.File;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * fabric 1.14.4 适配层。
 *
 * **名字来源 = 本机 javap 实测**（不是记忆，也不是从邻档推）：逐条读数与类路径见
 * artifacts/fabric-1.14.4-build-record.md 的「适配层差异清单」。要点：
 *   - MinecraftClient: getInstance / player / world / currentScreen / options / runDirectory /
 *     getFramebuffer / getNetworkHandler
 *   - GameOptions: keyForward / keyBack / keyLeft / keyRight ... （包 net.minecraft.client.options）
 *   - KeyBinding: isPressed() ；**无** setPressed(boolean)，用静态 setKeyPressed(KeyCode,boolean)
 *   - 玩家读数: x / y / z 公开字段、onGround 公开字段、getName().getString()、getHealth()
 *   - 截图: ScreenshotUtils.method_1659(...)
 *   - openWorld = MinecraftClient.startIntegratedServer(String, String, LevelInfo)（三参；LevelInfo(long,GameMode,boolean,boolean,LevelGeneratorType)）
 *   - chatCommand = ClientPlayerEntity.sendChatMessage(String)（**前导 / 区分命令**；本档无 sendChatCommand）
 *
 * 这一层是「薄」的：只有它知道 net.minecraft.* 的名字；core 一个 MC 类型都不碰。
 */
public final class FabricAdapter implements GameBridge {

    private static final List<String> KEYS = Arrays.asList(
            "forward", "back", "left", "right", "jump", "sneak", "sprint", "attack", "use", "inventory");

    @Override
    public String platform() { return "fabric"; }

    @Override
    public String mcVersion() { return "1.14.4"; }

    @Override
    public boolean ready() {
        MinecraftClient c = MinecraftClient.getInstance();
        return c != null && c.player != null && c.world != null;
    }

    /**
     * 本机客户端当前阶段。语义逐字照抄 neoforge-1.20.1 参考档 clientPhase()，只换映射名。
     * 名字出处（javap -p -cp <本档 yarn 映射件>）：MinecraftClient.world / currentScreen 字段、
     * isIntegratedServerRunning()、getServer()；javap -c isIntegratedServerRunning() =
     * integratedServerRunning && server != null（≡ 参考档 hasSingleplayerServer()）。
     */
    @Override
    public String clientPhase() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null) return null;
        if (c.world != null) {
            return c.isIntegratedServerRunning() ? "singleplayer" : "multiplayer";
        }
        if (c.currentScreen instanceof ConnectScreen
                || c.currentScreen instanceof DownloadingTerrainScreen
                || c.currentScreen instanceof LevelLoadingScreen) {
            return "connecting";
        }
        return "menu";
    }

    /**
     * 本机集成服务器当前实际监听端口。语义逐字照抄 neoforge-1.20.1 参考档 lanPort()，只换映射名。
     * 名字出处（javap -c net.minecraft.server.integrated.IntegratedServer）：
     * isRemote() = lanPort > -1（≡ 参考档 isPublished()）；getServerPort() = lanPort（≡ 参考档 getPort()）。
     */
    @Override
    public int lanPort() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || !c.isIntegratedServerRunning()) return 0;
        IntegratedServer server = c.getServer();
        if (server == null || !server.isRemote()) return 0;
        int p = server.getServerPort();
        return p > 0 ? p : 0;
    }

    @Override
    public void tick() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (this.mining == null || c == null || c.world == null || c.interactionManager == null) {
            this.mining = null;
            this.miningTracker.clear();
            return;
        }
        boolean air;
        try {
            air = c.world.getBlockState(this.mining).isAir();
        } catch (Throwable t) {
            air = false;
        }
        String stop = this.miningTracker.beginTick(air, nowMs());
        if (stop != null) {
            this.mining = null;
            return;
        }
        // 1.14.4 Yarn 中 updateBlockBreakingProgress 为 method_2902（javap 实测）
        boolean cont = c.interactionManager.method_2902(this.mining, this.miningDir);
        this.miningTracker.noteContinueReturned(cont);
    }

    @Override
    public Map<String, Object> mineStatus() {
        return this.miningTracker.status();
    }

    /** 挖矿目标（跨 tick 持续破坏用）+ T20 进度跟踪器。 */
    private final MiningTracker miningTracker = new MiningTracker();
    private net.minecraft.util.math.BlockPos mining = null;
    private net.minecraft.util.math.Direction miningDir = null;
    private final net.minecraft.util.math.BlockPos.Mutable probePos = new net.minecraft.util.math.BlockPos.Mutable();

    private static long nowMs() { return System.currentTimeMillis(); }

    /** 关掉当前界面：T41 容器界面走 ClientPlayerEntity#closeScreen（清空光标栈+closeContainer+openScreen(null)）。 */
    @Override
    public boolean closeScreen() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null) return false;
        boolean hasContainer = c.player != null
                && (c.player.container != c.player.playerContainer
                        || c.currentScreen instanceof net.minecraft.client.gui.screen.ingame.ContainerScreen<?>);
        if (hasContainer) {
            c.player.closeScreen();
            return true;
        }
        if (c.currentScreen == null) return true;
        c.openScreen(null);
        return true;
    }

    private static net.minecraft.util.hit.BlockHitResult pickLookingAt(MinecraftClient c) {
        net.minecraft.util.math.Vec3d eye = c.player.getCameraPosVec(1.0F);
        double reach = c.player.isCreative() ? 5.0D : 4.5D;
        net.minecraft.util.math.Vec3d end = eye.add(c.player.getRotationVec(1.0F).multiply(reach));
        net.minecraft.util.hit.BlockHitResult bhr = c.world.rayTrace(new net.minecraft.world.RayTraceContext(
                eye, end, net.minecraft.world.RayTraceContext.ShapeType.OUTLINE,
                net.minecraft.world.RayTraceContext.FluidHandling.NONE, c.player));
        if (bhr != null && bhr.getType() == net.minecraft.util.hit.HitResult.Type.BLOCK) return bhr;
        if (c.crosshairTarget instanceof net.minecraft.util.hit.BlockHitResult) {
            net.minecraft.util.hit.BlockHitResult hb = (net.minecraft.util.hit.BlockHitResult) c.crosshairTarget;
            if (hb.getType() == net.minecraft.util.hit.HitResult.Type.BLOCK) return hb;
        }
        return null;
    }

    @Override
    public String mineLookingAt() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null || c.world == null || c.interactionManager == null) return null;
        net.minecraft.util.hit.BlockHitResult bhr = pickLookingAt(c);
        if (bhr == null) return null;
        net.minecraft.util.math.BlockPos pos = bhr.getBlockPos();
        if (c.world.getBlockState(pos).isAir()) return null;
        if (!pos.equals(this.mining)) {
            this.miningDir = bhr.getSide();
            boolean started = c.interactionManager.attackBlock(pos, this.miningDir);
            if (!started) {
                this.mining = null;
                this.miningTracker.clear();
                return null;
            }
            this.mining = pos;
            String blockId = null;
            try {
                blockId = net.minecraft.util.registry.Registry.BLOCK.getId(c.world.getBlockState(pos).getBlock()).toString();
            } catch (Throwable ignored) {
                blockId = null;
            }
            this.miningTracker.aim(pos.getX(), pos.getY(), pos.getZ(), blockId, nowMs());
        }
        return pos.getX() + "," + pos.getY() + "," + pos.getZ();
    }

    @Override
    public List<String> supportedKeys() { return KEYS; }

    /** 逻辑键 → 本档 GameOptions 字段（javap 实测名）。 */
    private static KeyBinding kb(String key) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null) return null;
        switch (key) {
            case "forward": return c.options.keyForward;
            case "back": return c.options.keyBack;
            case "left": return c.options.keyLeft;
            case "right": return c.options.keyRight;
            case "jump": return c.options.keyJump;
            case "sneak": return c.options.keySneak;
            case "sprint": return c.options.keySprint;
            case "attack": return c.options.keyAttack;
            case "use": return c.options.keyUse;
            case "inventory": return c.options.keyInventory;
            default: return null;
        }
    }

    @Override
    public boolean isPressed(String key) {
        KeyBinding k = kb(key);
        return k != null && k.isPressed();
    }

    @Override
    public void setPressed(String key, boolean down) {
        KeyBinding k = kb(key);
        if (k == null) return;
        // 1.14.4: KeyBinding 无 setPressed(boolean)（javap 实测）⇒ 静态 setKeyPressed(KeyCode, boolean)
        // ⚠ fix 2（点击补发）在本档做不了：1.14.4 的 Yarn 里 KeyBinding **没有** onKeyPressed(InputUtil.Key)，
        //   也没有「取绑定键」的公开 getter（javap 实测本档映射件：只有 getDefaultKeyCode()/isPressed()/setKeyPressed(...)）。
        //   保持可编译：只做 setKeyPressed，点击类动作（挖矿/放置/开背包）本档**不保证**触发。
        KeyBinding.setKeyPressed(k.getDefaultKeyCode(), down);
        if (!down) syncWalkHeldReleased(key);
    }

    @Override
    public String playerStateJson() {
        MinecraftClient c = MinecraftClient.getInstance();
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        if (c == null || c.player == null) {
            m.put("present", Boolean.FALSE);
            return Json.of(m);
        }
        ClientPlayerEntity p = c.player;
        m.put("present", Boolean.TRUE);
        m.put("name", p.getName().getString());
        m.put("x", p.x);
        m.put("y", p.y);
        m.put("z", p.z);
        m.put("health", p.getHealth());
        m.put("onGround", p.onGround);
        m.put("yaw", p.yaw);
        m.put("pitch", p.pitch);
        m.put("dimension", null /* 1.14.4: World 无 getRegistryKey()（javap 实测），维度 id 本档不提供 */);
        m.put("screen", screenName());
        return Json.of(m);
    }

    @Override
    public String screenName() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.currentScreen == null) return null;
        return c.currentScreen.getClass().getSimpleName();
    }

    /**
     * 截图。**诚实边界**：本档接口是异步落盘且不返回路径 ⇒ 返回**截图目录**，
     * 精确文件名请取该目录里最新的 .png（不假装知道文件名）。
     */
    @Override
    public String screenshotPath() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null) return null;
        try {
            ScreenshotUtils.method_1659(c.runDirectory, c.window.getFramebufferWidth(), c.window.getFramebufferHeight(), c.getFramebuffer(), t -> { });
        } catch (Throwable t) {
            return null;
        }
        File dir = new File(c.runDirectory, "screenshots");
        return dir.getAbsolutePath();
    }

    /** openWorld = MinecraftClient.startIntegratedServer(String, String, LevelInfo)（三参；LevelInfo(long,GameMode,boolean,boolean,LevelGeneratorType)） */
    @Override
    public void openWorld(String worldName) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null) return;
        c.startIntegratedServer(worldName, worldName, new LevelInfo(0L, GameMode.CREATIVE, false, false, LevelGeneratorType.DEFAULT));
    }

    // ================= 化身（第二个角色）=================
    // 本档**无载体**，一律 fail-closed（返回 null/false），**不假装成功**：
    //   - 1.21.11 参考档用的载体是 mannequin（玩家形状、无连接玩家的化身），它是 **1.21.9+** 才有的实体；
    //   - ≤1.20.4 没有等价实体，本仓也**未取证**任何可替代的名字（不猜）；
    //   - 另一条路（真第二客户端 + 关集成服认证）要客户端连接 API，本档同样未取证。
    // ⇒ 桥面/driver 面（HTTP 协议 + 玩家级按键/截图/进世界/命令）本档**完整**，只有「第二角色」这一块缺席。
    @Override public String spawnBot(String name, double distance) { return null; }
    @Override public void moveBotTo(double x, double y, double z) { }
    @Override public void tickBot() { }
    @Override public String giveBot(String item, int count) { return null; }
    /** 本机玩家转视角。出处：本档映射层 + javac 编译验证（编译过 = 名字在该档真存在）。 */
    @Override public boolean look(double yaw, double pitch) {
        net.minecraft.client.MinecraftClient c = net.minecraft.client.MinecraftClient.getInstance();
        if (c == null || c.player == null) return false;
        c.player.yaw = (float) yaw;
        c.player.pitch = (float) pitch;
        return true;
    }

    @Override public boolean lookBot(double yaw, double pitch) { return false; }
    @Override public String breakBotBlock(double x, double y, double z) { return null; }
    @Override public String placeBotBlock(double x, double y, double z) { return null; }
    @Override public boolean setServerAuth(boolean online) { return false; }
    @Override public void joinServer(String address) { }
    @Override public void despawnBot() { }
    @Override public String openBotInventory() { return null; }

    // 收聊天要 fabric-api 的 ClientReceiveMessageEvents：
    //   - ≤1.18.2：该模块（fabric-message-api-v1）在本仓这几档钉的 Fabric API 依赖表里**不存在**
    //     （最早带它的是 0.87.2+1.19.4）⇒ 留着就是编译不过；
    //   - 1.19.4+：模块在，但本档**未取证**其类名/字段名 ⇒ 本轮不猜，先如实返回空表。
    @Override
    public List<String> drainChat() { return new ArrayList<String>(); }

    /** chatCommand = ClientPlayerEntity.sendChatMessage(String)（**前导 / 区分命令**；本档无 sendChatCommand） */
    @Override
    public void chatCommand(String command) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null) return;
        c.player.sendChatMessage(command.startsWith("/") ? command : "/" + command);
    }

    // ================= ① 窗口聚焦 + 游戏目录 + 诚实命令回执 =================

    @Override
    public Boolean windowFocused() {
        MinecraftClient c = MinecraftClient.getInstance();
        return c == null ? null : Boolean.valueOf(c.isWindowFocused());
    }

    @Override
    public String gameDirectory() {
        MinecraftClient c = MinecraftClient.getInstance();
        return c == null ? null : c.runDirectory.getAbsolutePath();
    }

    @Override
    public CommandResult runCommand(String command) {
        MinecraftClient c = MinecraftClient.getInstance();
        String cmd = command.startsWith("/") ? command.substring(1) : command;
        if (c == null || c.getNetworkHandler() == null) {
            chatCommand(command);
            return new CommandResult(false, null, "客户端未连接：无命令派发器，无法给出解析回执", null);
        }
        net.minecraft.client.network.ClientPlayNetworkHandler nh = c.getNetworkHandler();
        com.mojang.brigadier.CommandDispatcher<net.minecraft.server.command.CommandSource> d = nh.getCommandDispatcher();
        com.mojang.brigadier.ParseResults<net.minecraft.server.command.CommandSource> pr = d.parse(cmd, nh.getCommandSource());
        if (!parsedOk(pr)) return new CommandResult(false, null, firstError(pr), cursorOf(pr));

        net.minecraft.server.MinecraftServer server = c.getServer();
        if (server != null) {
            net.minecraft.server.command.ServerCommandSource src = commandSource(server);
            com.mojang.brigadier.CommandDispatcher<net.minecraft.server.command.ServerCommandSource> sd =
                    server.getCommandManager().getDispatcher();
            com.mojang.brigadier.ParseResults<net.minecraft.server.command.ServerCommandSource> spr = sd.parse(cmd, src);
            if (!parsedOk(spr)) return new CommandResult(false, null, firstError(spr), cursorOf(spr));
            try {
                int r = sd.execute(spr);
                return new CommandResult(true, String.valueOf(r), null, null);
            } catch (Throwable t) {
                return new CommandResult(true, null, msgOf(t), cursorOf(t));
            }
        }
        try { d.execute(pr); } catch (Throwable ignored) { }
        if (c.player != null) c.player.sendChatMessage("/" + cmd);
        return new CommandResult(true, null, null, null);
    }

    private static net.minecraft.server.command.ServerCommandSource commandSource(net.minecraft.server.MinecraftServer server) {
        for (net.minecraft.server.network.ServerPlayerEntity p : server.getPlayerManager().getPlayerList()) {
            return p.getCommandSource();
        }
        return server.getCommandSource();
    }

    private static boolean parsedOk(com.mojang.brigadier.ParseResults<?> pr) {
        return pr != null
                && pr.getExceptions().isEmpty()
                && pr.getReader().getRemaining().isEmpty()
                && pr.getContext().getCommand() != null;
    }

    private static String firstError(com.mojang.brigadier.ParseResults<?> pr) {
        if (pr == null) return "无解析结果";
        if (!pr.getExceptions().isEmpty()) {
            return String.valueOf(pr.getExceptions().values().iterator().next().getMessage());
        }
        if (!pr.getReader().getRemaining().isEmpty()) {
            return "命令未解析完：剩余 \"" + pr.getReader().getRemaining() + "\"";
        }
        if (pr.getContext().getCommand() == null) return "没有匹配到可执行命令";
        return null;
    }

    private static Integer cursorOf(com.mojang.brigadier.ParseResults<?> pr) {
        if (pr == null) return null;
        if (!pr.getExceptions().isEmpty()) {
            return Integer.valueOf(pr.getExceptions().values().iterator().next().getCursor());
        }
        if (!pr.getReader().getRemaining().isEmpty()) return Integer.valueOf(pr.getReader().getCursor());
        return null;
    }

    private static Integer cursorOf(Throwable t) {
        if (t instanceof com.mojang.brigadier.exceptions.CommandSyntaxException) {
            return Integer.valueOf(((com.mojang.brigadier.exceptions.CommandSyntaxException) t).getCursor());
        }
        return null;
    }

    private static String msgOf(Throwable t) {
        String m = t.getMessage();
        return m == null ? t.getClass().getSimpleName() : m;
    }

    // ================= ② 控件树可读（widgetsJson）=================

    private static List<net.minecraft.client.gui.widget.AbstractButtonWidget> widgetElements(Object screen) {
        List<net.minecraft.client.gui.widget.AbstractButtonWidget> out = new ArrayList<net.minecraft.client.gui.widget.AbstractButtonWidget>();
        java.util.Set<Object> seen = java.util.Collections.newSetFromMap(new java.util.IdentityHashMap<Object, Boolean>());
        collectWidgets(screen, out, seen);
        return out;
    }

    private static void collectWidgets(Object el, List<net.minecraft.client.gui.widget.AbstractButtonWidget> out, java.util.Set<Object> seen) {
        if (el == null || !seen.add(el)) return;
        if (el instanceof net.minecraft.client.gui.widget.AbstractButtonWidget) {
            out.add((net.minecraft.client.gui.widget.AbstractButtonWidget) el);
        }
        if (el instanceof net.minecraft.client.gui.ParentElement) {
            net.minecraft.client.gui.ParentElement pe = (net.minecraft.client.gui.ParentElement) el;
            for (net.minecraft.client.gui.Element ch : pe.children()) collectWidgets(ch, out, seen);
        }
    }

    private static Integer probeWidgetHeight(net.minecraft.client.gui.widget.AbstractButtonWidget w) {
        // 1.14.4 AbstractButtonWidget.height 是 protected 且无 getHeight()（javap 实测）；
        // active && visible 时通过 isMouseOver(w.x + 0.5, w.y + dy) 无反射探出精确像素高度；不可点时返回 null。
        if (!w.visible || !w.active || w.getWidth() <= 0) return null;
        int h = 0;
        while (h < 256 && w.isMouseOver(w.x + 0.5, w.y + h)) {
            h++;
        }
        return h > 0 ? Integer.valueOf(h) : null;
    }

    @Override
    public String widgetsJson() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.currentScreen == null) return "[]";
        List<Object> out = new ArrayList<Object>();
        for (net.minecraft.client.gui.widget.AbstractButtonWidget w : widgetElements(c.currentScreen)) {
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            m.put("type", w.getClass().getSimpleName());
            m.put("x", w.x);
            m.put("y", w.y);
            m.put("width", w.getWidth());
            m.put("height", probeWidgetHeight(w));
            m.put("text", w.getMessage());
            m.put("active", w.active);
            m.put("visible", w.visible);
            m.put("focused", w.isFocused());
            out.add(m);
        }
        return Json.of(out);
    }

    // ================= ③ 世界状态图 / 环境 / 实体扫描 =================

    @Override public boolean stateMapCapable() { return true; }

    @Override
    public String blockAt(int x, int y, int z) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.world == null) return null;
        if (net.minecraft.world.World.isHeightInvalid(y)) return null;
        if (!c.world.isChunkLoaded(x >> 4, z >> 4)) return null;
        net.minecraft.block.BlockState st = c.world.getBlockState(probePos.set(x, y, z));
        return net.minecraft.util.registry.Registry.BLOCK.getId(st.getBlock()).toString();
    }

    @Override
    public int topSolidY(int x, int z) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.world == null) return Integer.MIN_VALUE;
        if (!c.world.isChunkLoaded(x >> 4, z >> 4)) return Integer.MIN_VALUE;
        return c.world.getTop(net.minecraft.world.Heightmap.Type.WORLD_SURFACE, x, z) - 1;
    }

    @Override
    public String worldEnvJson() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.world == null) return null;
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        long day = c.world.getTimeOfDay();
        m.put("dayTime", day);
        m.put("timeOfDay", ((day % 24000L) + 24000L) % 24000L);
        m.put("raining", c.world.isRaining());
        m.put("thundering", c.world.isThundering());
        return Json.of(m);
    }

    @Override public boolean entityScanCapable() { return true; }

    @Override
    public String nearbyEntitiesJson(double radius) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null || c.world == null) return null;
        double r2 = radius * radius;
        ClientPlayerEntity p = c.player;
        List<Object> out = new ArrayList<Object>();
        for (net.minecraft.entity.Entity e : c.world.getEntities()) {
            if (e == p) continue;
            double dx = e.x - p.x;
            double dy = e.y - p.y;
            double dz = e.z - p.z;
            if (dx * dx + dy * dy + dz * dz > r2) continue;
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            m.put("type", net.minecraft.util.registry.Registry.ENTITY_TYPE.getId(e.getType()).toString());
            m.put("cls", e.getClass().getSimpleName());
            m.put("x", e.x);
            m.put("y", e.y);
            m.put("z", e.z);
            out.add(m);
        }
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("count", out.size());
        m.put("entities", out);
        return Json.of(m);
    }

    // ================= ④ 读背包 =================

    @Override public boolean inventoryCapable() { return true; }

    @Override
    public String inventoryJson() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null) return null;
        net.minecraft.entity.player.PlayerInventory inv = c.player.inventory;
        if (inv == null) return null;
        int size = inv.getInvSize();
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("size", size);
        List<Object> slots = new ArrayList<Object>();
        for (int i = 0; i < size; i++) {
            net.minecraft.item.ItemStack s = inv.getInvStack(i);
            if (s == null || s.isEmpty()) continue;
            slots.add(stackJson(i, s));
        }
        m.put("slots", slots);
        int sel = inv.selectedSlot;
        m.put("selectedSlot", sel);
        net.minecraft.item.ItemStack main = inv.getMainHandStack();
        m.put("mainHand", (main == null || main.isEmpty()) ? null : stackJson(sel, main));
        List<Object> hotbar = new ArrayList<Object>();
        for (int i = 0; i < 9 && i < size; i++) {
            net.minecraft.item.ItemStack s = inv.getInvStack(i);
            hotbar.add((s == null || s.isEmpty()) ? emptyStackJson(i) : stackJson(i, s));
        }
        m.put("hotbar", hotbar);
        m.put("idKind", "registryName");
        return Json.of(m);
    }

    private static Map<String, Object> stackJson(int slot, net.minecraft.item.ItemStack s) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("slot", slot);
        m.put("empty", Boolean.FALSE);
        m.put("itemId", net.minecraft.util.registry.Registry.ITEM.getId(s.getItem()).toString());
        m.put("idKind", "registryName");
        m.put("count", s.getCount());
        return m;
    }

    private static Map<String, Object> emptyStackJson(int slot) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("slot", slot);
        m.put("empty", Boolean.TRUE);
        return m;
    }

    // ================= ⑤ 容器槽位 + 点屏 + 交互 + 放置 =================

    @Override public boolean guiActionCapable() { return true; }

    private static String posStr(net.minecraft.util.math.BlockPos p) {
        return p.getX() + ", " + p.getY() + ", " + p.getZ();
    }

    private static String menuTypeOf(net.minecraft.container.Container sh) {
        try {
            net.minecraft.container.ContainerType<?> t = sh.getType();
            return t == null ? null : net.minecraft.util.registry.Registry.CONTAINER.getId(t).toString();
        } catch (Throwable t) {
            return null;
        }
    }

    private static net.minecraft.container.Container openMenu(MinecraftClient c) {
        if (c == null || c.player == null || c.currentScreen == null) return null;
        if (!(c.currentScreen instanceof net.minecraft.client.gui.screen.ingame.ContainerScreen<?>)) return null;
        return ((net.minecraft.client.gui.screen.ingame.ContainerScreen<?>) c.currentScreen).getContainer();
    }

    @Override
    public String slotsJson() {
        MinecraftClient c = MinecraftClient.getInstance();
        net.minecraft.container.Container sh = openMenu(c);
        if (sh == null) return null;
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("screen", c.currentScreen.getClass().getSimpleName());
        m.put("menuType", menuTypeOf(sh));
        m.put("containerId", sh.syncId);
        List<Object> slots = new ArrayList<Object>();
        for (int i = 0; i < sh.slots.size(); i++) {
            net.minecraft.container.Slot s = sh.slots.get(i);
            Map<String, Object> e = new LinkedHashMap<String, Object>();
            e.put("index", i);
            e.put("x", s.xPosition);
            e.put("y", s.yPosition);
            net.minecraft.item.ItemStack st = s.getStack();
            if (st == null || st.isEmpty()) {
                e.put("empty", Boolean.TRUE);
            } else {
                e.put("empty", Boolean.FALSE);
                e.put("itemId", net.minecraft.util.registry.Registry.ITEM.getId(st.getItem()).toString());
                e.put("count", st.getCount());
            }
            slots.add(e);
        }
        m.put("slots", slots);
        return Json.of(m);
    }

    @Override
    public GuiResult clickSlot(int slot, int button, boolean shift) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null || c.interactionManager == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家 / interactionManager 不可用");
        }
        net.minecraft.container.Container sh = openMenu(c);
        if (sh == null) {
            return GuiResult.fail(GuiResult.NO_SCREEN_OPEN,
                    "当前没有打开的容器界面（screen=" + screenName() + "）⇒ 没有槽位可点");
        }
        if (slot < 0 || slot >= sh.slots.size()) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE,
                    "slot=" + slot + " 越界（本档 slotCount=" + sh.slots.size() + "）");
        }
        net.minecraft.container.SlotActionType type = shift
                ? net.minecraft.container.SlotActionType.QUICK_MOVE
                : net.minecraft.container.SlotActionType.PICKUP;
        try {
            c.interactionManager.method_2906(sh.syncId, slot, button, type, c.player);
        } catch (Throwable t) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE, "method_2906 (clickSlot) 抛异常：" + t);
        }
        Map<String, Object> d = new LinkedHashMap<String, Object>();
        d.put("containerId", sh.syncId);
        d.put("slotCount", sh.slots.size());
        d.put("screen", c.currentScreen.getClass().getSimpleName());
        d.put("menuType", menuTypeOf(sh));
        return GuiResult.ok(d);
    }

    @Override
    public GuiResult clickWidget(int index) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.currentScreen == null) {
            return GuiResult.fail(GuiResult.NO_SCREEN_OPEN, "当前没有打开任何界面 ⇒ 没有控件可点");
        }
        List<net.minecraft.client.gui.widget.AbstractButtonWidget> els = widgetElements(c.currentScreen);
        if (index < 0 || index >= els.size()) {
            return GuiResult.fail(GuiResult.WIDGET_OUT_OF_RANGE,
                    "index=" + index + " 越界（当前界面控件数=" + els.size() + "）");
        }
        net.minecraft.client.gui.widget.AbstractButtonWidget w = els.get(index);
        Integer probedH = probeWidgetHeight(w);
        Map<String, Object> d = new LinkedHashMap<String, Object>();
        d.put("type", w.getClass().getSimpleName());
        d.put("text", w.getMessage());
        d.put("x", Integer.valueOf(w.x));
        d.put("y", Integer.valueOf(w.y));
        d.put("width", Integer.valueOf(w.getWidth()));
        d.put("height", probedH);
        if (!w.visible || !w.active || probedH == null) {
            return GuiResult.fail(GuiResult.WIDGET_NOT_CLICKABLE,
                    "该控件不可点（visible=" + w.visible + " active=" + w.active + "）："
                            + w.getMessage(), d);
        }
        double cx = w.x + w.getWidth() / 2.0;
        double cy = w.y + probedH.intValue() / 2.0;
        d.put("centerX", Double.valueOf(cx));
        d.put("centerY", Double.valueOf(cy));
        d.put("clickPath", "Screen.mouseClicked(cx, cy, 0)");
        boolean accepted;
        try {
            accepted = c.currentScreen.mouseClicked(cx, cy, 0);
        } catch (Throwable t) {
            return GuiResult.fail(GuiResult.WIDGET_CLICK_REJECTED, "界面的鼠标入口抛异常：" + t, d);
        }
        d.put("accepted", Boolean.valueOf(accepted));
        if (!accepted) {
            return GuiResult.fail(GuiResult.WIDGET_CLICK_REJECTED,
                    "点击发出去了但控件没收（mouseClicked 回 false）—— 如实报失败，不当成功", d);
        }
        return GuiResult.ok(d);
    }

    private static void aimAt(MinecraftClient c, double tx, double ty, double tz) {
        double dx = tx - c.player.x;
        double dy = ty - (c.player.y + c.player.getStandingEyeHeight());
        double dz = tz - c.player.z;
        double horiz = Math.sqrt(dx * dx + dz * dz);
        c.player.yaw = (float) Math.toDegrees(Math.atan2(-dx, dz));
        c.player.pitch = (float) -Math.toDegrees(Math.atan2(dy, horiz));
    }

    private static double reachOf(MinecraftClient c) {
        return c.player.isCreative() ? 5.0D : 4.5D;
    }

    private static String round2(double v) {
        return String.valueOf(Math.round(v * 100.0) / 100.0);
    }

    @Override
    public GuiResult useOn(double x, double y, double z) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null || c.world == null || c.interactionManager == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家/世界（或 interactionManager 不可用）");
        }
        net.minecraft.util.math.BlockPos pos = new net.minecraft.util.math.BlockPos(
                (int) Math.floor(x), (int) Math.floor(y), (int) Math.floor(z));
        if (!c.world.isChunkLoaded(pos.getX() >> 4, pos.getZ() >> 4)) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "目标区块未加载：" + posStr(pos) + " ⇒ 不假装点到了");
        }
        net.minecraft.util.math.Vec3d eye = c.player.getCameraPosVec(1.0F);
        net.minecraft.util.math.Vec3d center = new net.minecraft.util.math.Vec3d(
                pos.getX() + 0.5, pos.getY() + 0.5, pos.getZ() + 0.5);
        double dist = eye.distanceTo(center);
        double reach = reachOf(c);
        if (dist > reach + 0.5D) {
            return GuiResult.fail(GuiResult.TARGET_TOO_FAR,
                    "够不着：" + posStr(pos) + " 距眼睛 " + round2(dist) + " > 触及 " + reach);
        }
        double ox = eye.x - center.x, oy = eye.y - center.y, oz = eye.z - center.z;
        double ax = Math.abs(ox), ay = Math.abs(oy), az = Math.abs(oz);
        net.minecraft.util.math.Direction side;
        double hx = center.x, hy = center.y, hz = center.z;
        if (ax >= ay && ax >= az) {
            side = ox >= 0 ? net.minecraft.util.math.Direction.EAST : net.minecraft.util.math.Direction.WEST;
            hx += ox >= 0 ? 0.5D : -0.5D;
        } else if (ay >= az) {
            side = oy >= 0 ? net.minecraft.util.math.Direction.UP : net.minecraft.util.math.Direction.DOWN;
            hy += oy >= 0 ? 0.5D : -0.5D;
        } else {
            side = oz >= 0 ? net.minecraft.util.math.Direction.SOUTH : net.minecraft.util.math.Direction.NORTH;
            hz += oz >= 0 ? 0.5D : -0.5D;
        }
        aimAt(c, center.x, center.y, center.z);
        net.minecraft.util.hit.BlockHitResult bhr = new net.minecraft.util.hit.BlockHitResult(
                new net.minecraft.util.math.Vec3d(hx, hy, hz), side, pos, false);
        net.minecraft.util.ActionResult res;
        try {
            res = c.interactionManager.interactBlock(c.player, c.world, net.minecraft.util.Hand.MAIN_HAND, bhr);
        } catch (Throwable t) {
            return GuiResult.fail(GuiResult.USE_FAILED, "交互通路抛异常：" + t);
        }
        Map<String, Object> d = new LinkedHashMap<String, Object>();
        d.put("target", posStr(pos));
        d.put("side", side.name());
        d.put("distance", Double.valueOf(Math.round(dist * 100.0) / 100.0));
        d.put("hit", round2(hx) + "," + round2(hy) + "," + round2(hz));
        d.put("result", String.valueOf(res));
        d.put("screen", screenName());
        if (res != net.minecraft.util.ActionResult.SUCCESS) {
            return GuiResult.fail(GuiResult.USE_FAILED,
                    "游戏没受理这次右键（ActionResult != SUCCESS）：" + posStr(pos), d);
        }
        return GuiResult.ok(d);
    }

    @Override
    public GuiResult placeBlock(double x, double y, double z) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null || c.world == null || c.interactionManager == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家/世界（或 interactionManager 不可用）");
        }
        net.minecraft.item.ItemStack held = c.player.getMainHandStack();
        if (held == null || held.isEmpty()) {
            return GuiResult.fail(GuiResult.NO_ITEM_IN_HAND,
                    "主手上没有东西 ⇒ 放不了方块（先把方块选到快捷栏主手）");
        }
        net.minecraft.util.math.BlockPos target = new net.minecraft.util.math.BlockPos(
                (int) Math.floor(x), (int) Math.floor(y), (int) Math.floor(z));
        if (!c.world.isChunkLoaded(target.getX() >> 4, target.getZ() >> 4)) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "目标区块未加载：" + posStr(target));
        }
        net.minecraft.block.BlockState cur = c.world.getBlockState(target);
        if (!cur.getMaterial().isReplaceable()) {
            return GuiResult.fail(GuiResult.TARGET_NOT_PLACEABLE,
                    "目标位置已被不可替换的方块占住（"
                            + net.minecraft.util.registry.Registry.BLOCK.getId(cur.getBlock())
                            + "）：" + posStr(target));
        }
        net.minecraft.util.math.Direction side = null;
        net.minecraft.util.math.BlockPos support = null;
        for (net.minecraft.util.math.Direction dir : net.minecraft.util.math.Direction.values()) {
            net.minecraft.util.math.BlockPos nb = target.offset(dir);
            if (nb.equals(target)) continue;
            if (!c.world.isChunkLoaded(nb.getX() >> 4, nb.getZ() >> 4)) continue;
            if (c.world.getBlockState(nb).getMaterial().isReplaceable()) continue;
            support = nb;
            side = dir.getOpposite();
            break;
        }
        if (support == null || side == null) {
            return GuiResult.fail(GuiResult.TARGET_NOT_PLACEABLE,
                    "目标格六个邻面都没有可依托的支撑方块 ⇒ 悬空放不了（先给个支撑面）");
        }
        double hx = (support.getX() + target.getX() + 1) / 2.0;
        double hy = (support.getY() + target.getY() + 1) / 2.0;
        double hz = (support.getZ() + target.getZ() + 1) / 2.0;
        double dx = hx - c.player.x, dy = hy - (c.player.y + c.player.getStandingEyeHeight()), dz = hz - c.player.z;
        double dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        double reach = reachOf(c);
        if (dist > reach + 0.5D) {
            return GuiResult.fail(GuiResult.TARGET_TOO_FAR,
                    "够不着：" + posStr(target) + " 距眼睛 " + round2(dist) + " > 触及 " + reach);
        }
        aimAt(c, hx, hy, hz);
        net.minecraft.util.hit.BlockHitResult bhr = new net.minecraft.util.hit.BlockHitResult(
                new net.minecraft.util.math.Vec3d(hx, hy, hz), side, support, false);
        net.minecraft.util.ActionResult res;
        try {
            res = c.interactionManager.interactBlock(c.player, c.world, net.minecraft.util.Hand.MAIN_HAND, bhr);
        } catch (Throwable t) {
            return GuiResult.fail(GuiResult.PLACE_FAILED, "放置通路抛异常：" + t);
        }
        Map<String, Object> d = new LinkedHashMap<String, Object>();
        d.put("support", posStr(support));
        d.put("side", side.name());
        d.put("held", net.minecraft.util.registry.Registry.ITEM.getId(held.getItem()).toString());
        d.put("heldCount", Integer.valueOf(held.getCount()));
        d.put("distance", Double.valueOf(Math.round(dist * 100.0) / 100.0));
        d.put("result", String.valueOf(res));
        if (res != net.minecraft.util.ActionResult.SUCCESS) {
            return GuiResult.fail(GuiResult.PLACE_FAILED,
                    "放置没被游戏受理（ActionResult != SUCCESS）：" + posStr(target), d);
        }
        d.put("placed", posStr(target));
        return GuiResult.ok(d);
    }

    // ================= ⑥ selectSlot / setSelectedSlotSynced / walk / dropItem / playerMetaJson =================

    @Override
    public GuiResult selectSlot(int slot) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家 ⇒ 切不了选中槽");
        }
        net.minecraft.entity.player.PlayerInventory inv = c.player.inventory;
        if (inv == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有物品栏 ⇒ 切不了选中槽");
        }
        if (slot < 0 || slot > 8) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE, "slot=" + slot + " 越界（快捷栏 0..8）");
        }
        int prev = inv.selectedSlot;
        inv.selectedSlot = slot;
        int now = inv.selectedSlot;
        net.minecraft.item.ItemStack main = inv.getMainHandStack();
        Map<String, Object> d = new LinkedHashMap<String, Object>();
        d.put("previousSlot", Integer.valueOf(prev));
        d.put("selectedSlot", Integer.valueOf(now));
        d.put("mainHand", (main == null || main.isEmpty()) ? null : stackJson(now, main));
        d.put("previousChanged", Boolean.valueOf(prev != now));
        d.put("note", "走本档 PlayerInventory.selectedSlot 公开字段；selectedSlot 是切换后**复读**的值");
        return GuiResult.ok(d);
    }

    @Override public boolean slotSyncCapable() { return true; }

    @Override
    public GuiResult setSelectedSlotSynced(int slot) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家 ⇒ 切不了选中槽");
        }
        net.minecraft.entity.player.PlayerInventory inv = c.player.inventory;
        if (inv == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有物品栏 ⇒ 切不了选中槽");
        }
        if (slot < 0 || slot > 8) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE, "slot=" + slot + " 越界（快捷栏 0..8）");
        }
        int prev = inv.selectedSlot;
        inv.selectedSlot = slot;
        int now = inv.selectedSlot;
        net.minecraft.item.ItemStack main = inv.getMainHandStack();
        Map<String, Object> d = new LinkedHashMap<String, Object>();
        d.put("previousSlot", Integer.valueOf(prev));
        d.put("selectedSlot", Integer.valueOf(now));
        d.put("mainHand", (main == null || main.isEmpty()) ? null : stackJson(now, main));
        d.put("previousChanged", Boolean.valueOf(prev != now));
        d.put("syncRoute", "UpdateSelectedSlotC2SPacket -> ClientPlayNetworkHandler.sendPacket(Packet)");
        d.put("syncRouteNote", "改 PlayerInventory.selectedSlot 并强制发一次 UpdateSelectedSlotC2SPacket");
        net.minecraft.client.network.ClientPlayNetworkHandler nh = c.getNetworkHandler();
        if (nh == null) {
            d.put("packetSent", Boolean.FALSE);
            d.put("packetClass", null);
            d.put("packetSendError", "c.getNetworkHandler() == null");
            return GuiResult.ok(d);
        }
        try {
            nh.sendPacket(new net.minecraft.network.packet.c2s.play.UpdateSelectedSlotC2SPacket(now));
            d.put("packetSent", Boolean.TRUE);
            d.put("packetClass", "UpdateSelectedSlotC2SPacket");
            d.put("packetSlot", Integer.valueOf(now));
        } catch (Throwable t) {
            d.put("packetSent", Boolean.FALSE);
            d.put("packetClass", "UpdateSelectedSlotC2SPacket");
            d.put("packetSendError", String.valueOf(t));
        }
        return GuiResult.ok(d);
    }

    private static final String[] WALK_KEYS = { "forward", "back", "left", "right", "jump" };
    private final boolean[] walkHeld = new boolean[5];

    private void syncWalkHeldReleased(String key) {
        for (int i = 0; i < WALK_KEYS.length; i++) {
            if (WALK_KEYS[i].equals(key)) {
                walkHeld[i] = false;
                return;
            }
        }
    }

    @Override public boolean walkCapable() { return true; }

    @Override
    public boolean walkDrive(float forward, float strafe, boolean jump, float yaw) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null || c.options == null) return false;
        if (c.currentScreen != null) return false;
        boolean[] want = {
            forward > 0.05f,
            forward < -0.05f,
            strafe > 0.05f,
            strafe < -0.05f,
            jump
        };
        KeyBinding[] keys = {
            c.options.keyForward,
            c.options.keyBack,
            c.options.keyLeft,
            c.options.keyRight,
            c.options.keyJump
        };
        for (int i = 0; i < keys.length; i++) {
            if (keys[i] == null) continue;
            if (want[i]) {
                KeyBinding.setKeyPressed(keys[i].getDefaultKeyCode(), true);
                walkHeld[i] = true;
            } else if (walkHeld[i]) {
                KeyBinding.setKeyPressed(keys[i].getDefaultKeyCode(), false);
                walkHeld[i] = false;
            }
        }
        if (!Float.isNaN(yaw)) {
            c.player.yaw = yaw;
        }
        return true;
    }

    @Override
    public void walkStop() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.options == null) {
            Arrays.fill(walkHeld, false);
            return;
        }
        KeyBinding[] keys = {
            c.options.keyForward,
            c.options.keyBack,
            c.options.keyLeft,
            c.options.keyRight,
            c.options.keyJump
        };
        for (int i = 0; i < keys.length; i++) {
            if (walkHeld[i] && keys[i] != null) {
                KeyBinding.setKeyPressed(keys[i].getDefaultKeyCode(), false);
            }
            walkHeld[i] = false;
        }
    }

    @Override
    public Boolean playerOnGround() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null) return null;
        return Boolean.valueOf(c.player.onGround);
    }

    private static int findMenuSlotForInvSlot(net.minecraft.container.Container sh,
                                              net.minecraft.entity.player.PlayerInventory inv,
                                              int slot) {
        // 1.14.4 Yarn 的 Slot 只有 public int id（slots 下标），无 invSlot getter（javap 实证）⇒
        // 先用非空栈对象引用精准匹配，空格子则按 PlayerContainer(41) / 通用容器(36) 的原版顺序映射。
        net.minecraft.item.ItemStack targetStack = inv.getInvStack(slot);
        if (targetStack != null && !targetStack.isEmpty()) {
            for (int i = 0; i < sh.slots.size(); i++) {
                net.minecraft.container.Slot s = sh.slots.get(i);
                if (s.inventory == inv && s.getStack() == targetStack) {
                    return i;
                }
            }
        }
        List<Integer> invMenuIndices = new ArrayList<Integer>();
        for (int i = 0; i < sh.slots.size(); i++) {
            if (sh.slots.get(i).inventory == inv) {
                invMenuIndices.add(Integer.valueOf(i));
            }
        }
        int n = invMenuIndices.size();
        if (n == 41) {
            for (int k = 0; k < 4; k++) {
                if (39 - k == slot) return invMenuIndices.get(k).intValue();
            }
            if (slot >= 9 && slot <= 35) return invMenuIndices.get(4 + (slot - 9)).intValue();
            if (slot >= 0 && slot <= 8) return invMenuIndices.get(31 + slot).intValue();
            if (slot == 40) return invMenuIndices.get(40).intValue();
        } else if (n == 36) {
            if (slot >= 9 && slot <= 35) return invMenuIndices.get(slot - 9).intValue();
            if (slot >= 0 && slot <= 8) return invMenuIndices.get(27 + slot).intValue();
        }
        return -1;
    }

    @Override
    public GuiResult dropItem(int slot, int count, boolean all) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null || c.interactionManager == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家 / interactionManager 不可用");
        }
        net.minecraft.entity.player.PlayerInventory inv = c.player.inventory;
        if (inv == null) return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有物品栏");
        int size = inv.getInvSize();
        if (slot < 0) slot = inv.selectedSlot;
        if (slot < 0 || slot >= size) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE,
                    "slot=" + slot + " 越界（本档物品栏 size=" + size + "）");
        }
        net.minecraft.container.Container sh = c.player.container;
        if (sh == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有可用的物品栏菜单（player.container=null）");
        }
        int menuSlot = findMenuSlotForInvSlot(sh, inv, slot);
        if (menuSlot < 0) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE,
                    "slot=" + slot + " 在**当前菜单**里找不到对应的格子");
        }
        net.minecraft.item.ItemStack before = sh.slots.get(menuSlot).getStack();
        Map<String, Object> d = new LinkedHashMap<String, Object>();
        d.put("slot", Integer.valueOf(slot));
        d.put("menuSlot", Integer.valueOf(menuSlot));
        d.put("containerId", Integer.valueOf(sh.syncId));
        d.put("menuSource", "player.container");
        if (before == null || before.isEmpty()) {
            d.put("count", Integer.valueOf(0));
            d.put("empty", Boolean.TRUE);
            d.put("remaining", Integer.valueOf(0));
            d.put("id", null);
            d.put("droppedId", null);
            d.put("note", "该格**本来就是空的** ⇒ 没丢任何东西（empty=true / count=0，不是错误）");
            return GuiResult.ok(d);
        }
        String droppedId = net.minecraft.util.registry.Registry.ITEM.getId(before.getItem()).toString();
        int beforeCount = before.getCount();
        int want = (all || count < 0) ? beforeCount : Math.min(count, beforeCount);
        boolean whole = want >= beforeCount;
        int button = whole ? 1 : 0;
        try {
            if (whole) {
                c.interactionManager.method_2906(sh.syncId, menuSlot, button,
                        net.minecraft.container.SlotActionType.THROW, c.player);
            } else {
                for (int k = 0; k < want; k++) {
                    c.interactionManager.method_2906(sh.syncId, menuSlot, 0,
                            net.minecraft.container.SlotActionType.THROW, c.player);
                }
            }
        } catch (Throwable t) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE, "THROW 点击抛异常：" + t);
        }
        net.minecraft.item.ItemStack after = sh.slots.get(menuSlot).getStack();
        int afterCount = (after == null || after.isEmpty()) ? 0 : after.getCount();
        boolean empty = after == null || after.isEmpty();
        int delta = beforeCount - afterCount;
        d.put("before", Integer.valueOf(beforeCount));
        d.put("after", Integer.valueOf(afterCount));
        d.put("dropped", Integer.valueOf(delta));
        d.put("count", Integer.valueOf(want));
        d.put("empty", Boolean.valueOf(empty));
        d.put("remaining", Integer.valueOf(afterCount));
        d.put("id", empty ? null : net.minecraft.util.registry.Registry.ITEM.getId(after.getItem()).toString());
        d.put("droppedId", droppedId);
        d.put("idKind", "registryName");
        d.put("button", Integer.valueOf(button));
        d.put("note", whole
                ? "THROW button=1（原版丢整叠）"
                : (want == 1 ? "THROW button=0（原版丢一个）"
                        : "THROW button=0 连点 " + want + " 次（原版只有丢一个/整叠两档）"));
        if (want > 0 && delta <= 0) {
            return GuiResult.fail(GuiResult.DROP_ITEM_NOT_APPLIED,
                    "这一击**没落地**：请求丢 " + want + " 个，但点击后该格仍是 " + beforeCount
                            + " 个（一个都没少）。诊断：slot=" + slot + " menuSlot=" + menuSlot
                            + " containerId=" + sh.syncId + " menuSource=player.container before="
                            + beforeCount + " after=" + afterCount, d);
        }
        if (want > 0 && delta < want) {
            d.put("count", Integer.valueOf(delta));
            d.put("requestedCount", Integer.valueOf(want));
            d.put("partial", Boolean.TRUE);
            d.put("note", "**部分落地**：请求丢 " + want + " 个，实际只少了 " + delta + " 个。");
        }
        return GuiResult.ok(d);
    }

    @Override
    public String playerMetaJson() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null) return null;
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        String gm = null;
        if (c.interactionManager != null && c.interactionManager.getCurrentGameMode() != null) {
            gm = c.interactionManager.getCurrentGameMode().getName();
        }
        m.put("gameMode", gm);
        m.put("flying", Boolean.valueOf(c.player.abilities.flying));
        m.put("canFly", Boolean.valueOf(c.player.abilities.allowFlying));
        Boolean cheats = null;
        if (c.isIntegratedServerRunning()) {
            net.minecraft.server.MinecraftServer s = c.getServer();
            if (s != null && s.getPlayerManager() != null) {
                cheats = Boolean.valueOf(s.getPlayerManager().areCheatsAllowed());
            }
        }
        m.put("cheats", cheats);
        m.put("note", "gameMode 取自 ClientPlayerInteractionManager#getCurrentGameMode().getName()；"
                + "flying/canFly 取自 PlayerAbilities.flying/allowFlying（1.14.4 为 player.abilities 公开字段）；"
                + "cheats = 集成服务器 PlayerManager#areCheatsAllowed（1.14.4 无 SaveProperties）");
        return Json.of(m);
    }
}
