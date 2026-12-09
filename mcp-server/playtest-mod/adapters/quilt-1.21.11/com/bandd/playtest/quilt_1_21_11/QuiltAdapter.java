package com.bandd.playtest.quilt_1_21_11;

import com.bandd.playtest.core.CommandResult;
import com.bandd.playtest.core.GameBridge;
import com.bandd.playtest.core.GuiResult;
import com.bandd.playtest.core.Json;
import com.bandd.playtest.core.MiningTracker;
import net.minecraft.client.MinecraftClient;
import net.minecraft.client.gui.screen.multiplayer.ConnectScreen;
import net.minecraft.client.gui.screen.world.LevelLoadingScreen;
import net.minecraft.client.network.ClientPlayerEntity;
import net.minecraft.client.option.KeyBinding;
import net.minecraft.client.util.ScreenshotRecorder;
import net.minecraft.server.integrated.IntegratedServer;
import net.minecraft.util.math.BlockPos;
import net.minecraft.util.math.Direction;
import net.minecraft.util.math.Vec3d;

import java.io.File;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * quilt 1.21.11 适配层（quilt-loom + Yarn + Fabric API；无 Cloth Config，设置界面保持默认 false/null）。
 *
 * <p>全部 MC API 经本机 {@code javap -p/-c} 在 minecraft-merged-1.21.11-net.fabricmc.yarn.1_21_11.1.21.11+build.6-v2.jar 逐一核对，
 * 严禁反射、严禁跨版本猜测签名。
 */
public final class QuiltAdapter implements GameBridge {

    private static final String PLATFORM = "quilt";
    private static final String MC_VERSION = "1.21.11";

    private static final List<String> KEYS = Arrays.asList(
            "forward", "back", "left", "right", "jump", "sneak", "sprint", "attack", "use", "inventory");

    private static MinecraftClient CLIENT;
    public static void setClient(MinecraftClient c) { CLIENT = c; }
    private static MinecraftClient mc() { return CLIENT != null ? CLIENT : MinecraftClient.getInstance(); }

    @Override public String platform() { return PLATFORM; }
    @Override public String mcVersion() { return MC_VERSION; }

    @Override
    public boolean ready() {
        MinecraftClient c = mc();
        return c != null && c.player != null && c.world != null;
    }

    @Override
    public String clientPhase() {
        MinecraftClient c = mc();
        if (c == null) return null;
        if (c.world != null) {
            return c.isIntegratedServerRunning() ? "singleplayer" : "multiplayer";
        }
        if (c.currentScreen instanceof ConnectScreen
                || c.currentScreen instanceof LevelLoadingScreen) {
            return "connecting";
        }
        return "menu";
    }

    @Override
    public int lanPort() {
        MinecraftClient c = mc();
        if (c == null || !c.isIntegratedServerRunning()) return 0;
        IntegratedServer server = c.getServer();
        if (server == null || !server.isRemote()) return 0;
        int p = server.getServerPort();
        return p > 0 ? p : 0;
    }

    // ================= 挖矿会话（[T20-①] MiningTracker）=================
    private final MiningTracker miningTracker = new MiningTracker();
    private BlockPos miningPos;
    private Direction miningSide = Direction.UP;

    private static long nowMs() { return System.currentTimeMillis(); }

    /**
     * 每客户端 tick 推进破坏进度。
     * [T20-①] 绝不看 updateBlockBreakingProgress 返回值清空目标；唯一完成判据 = 目标格变空气。
     */
    @Override
    public void tick() {
        MinecraftClient c = mc();
        if (c == null || c.player == null || c.world == null || c.interactionManager == null) {
            miningPos = null;
            miningTracker.clear();
            return;
        }
        if (miningPos == null || !miningTracker.hasTarget()) return;
        boolean air;
        try {
            air = c.world.getBlockState(miningPos).isAir();
        } catch (Throwable t) {
            air = false;
        }
        String stop = miningTracker.beginTick(air, nowMs());
        if (stop != null) {
            miningPos = null;
            return;
        }
        boolean cont = c.interactionManager.updateBlockBreakingProgress(miningPos, miningSide);
        miningTracker.noteContinueReturned(cont);
    }

    @Override
    public Map<String, Object> mineStatus() {
        return miningTracker.status();
    }

    @Override
    public String mineLookingAt() {
        MinecraftClient c = mc();
        if (c == null || c.player == null || c.world == null || c.interactionManager == null) return null;
        Vec3d eye = c.player.getEyePos();
        double reach = c.player.isCreative() ? 5.0D : 4.5D;
        Vec3d end = eye.add(c.player.getRotationVec(1.0F).multiply(reach));
        net.minecraft.util.hit.BlockHitResult bhr = c.world.raycast(new net.minecraft.world.RaycastContext(
                eye, end, net.minecraft.world.RaycastContext.ShapeType.OUTLINE,
                net.minecraft.world.RaycastContext.FluidHandling.NONE, c.player));
        if (bhr == null || bhr.getType() != net.minecraft.util.hit.HitResult.Type.BLOCK) {
            if (c.crosshairTarget instanceof net.minecraft.util.hit.BlockHitResult hb
                    && hb.getType() == net.minecraft.util.hit.HitResult.Type.BLOCK) {
                bhr = hb;
            } else {
                return null;
            }
        }
        BlockPos pos = bhr.getBlockPos();
        if (c.world.getBlockState(pos).isAir()) return null;
        Direction side = bhr.getSide();
        if (!pos.equals(miningPos)) {
            if (!c.interactionManager.attackBlock(pos, side)) {
                miningPos = null;
                miningTracker.clear();
                return null;
            }
            miningPos = pos;
            miningSide = side;
            String blockId = null;
            try {
                blockId = blockIdOf(c.world.getBlockState(pos).getBlock());
            } catch (Throwable t) {
                blockId = null;
            }
            miningTracker.aim(pos.getX(), pos.getY(), pos.getZ(), blockId, nowMs());
        }
        return pos.getX() + "," + pos.getY() + "," + pos.getZ();
    }

    @Override
    public Boolean windowFocused() {
        MinecraftClient c = mc();
        if (c == null) return null;
        return Boolean.valueOf(c.isWindowFocused());
    }

    // ================= 按键与输入 =================
    @Override public List<String> supportedKeys() { return KEYS; }

    private static KeyBinding kb(String key) {
        MinecraftClient c = mc();
        if (c == null || c.options == null) return null;
        switch (key) {
            case "forward":   return c.options.forwardKey;
            case "back":      return c.options.backKey;
            case "left":      return c.options.leftKey;
            case "right":     return c.options.rightKey;
            case "jump":      return c.options.jumpKey;
            case "sneak":     return c.options.sneakKey;
            case "sprint":    return c.options.sprintKey;
            case "attack":    return c.options.attackKey;
            case "use":       return c.options.useKey;
            case "inventory": return c.options.inventoryKey;
            default:          return null;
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
        if (down) KeyBinding.onKeyPressed(
                net.minecraft.client.util.InputUtil.fromTranslationKey(k.getBoundKeyTranslationKey()));
        k.setPressed(down);
        if (!down) syncWalkHeldReleased(key);
    }

    // ================= 玩家状态 / 屏幕 / 截图 / 世界 =================
    @Override
    public String playerStateJson() {
        MinecraftClient c = mc();
        Map<String, Object> m = new LinkedHashMap<>();
        if (c == null || c.player == null) {
            m.put("present", Boolean.FALSE);
            return Json.of(m);
        }
        ClientPlayerEntity p = c.player;
        m.put("present", Boolean.TRUE);
        m.put("name", p.getName().getString());
        m.put("x", p.getX());
        m.put("y", p.getY());
        m.put("z", p.getZ());
        m.put("health", p.getHealth());
        m.put("onGround", p.isOnGround());
        m.put("yaw", p.getYaw());
        m.put("pitch", p.getPitch());
        m.put("dimension", c.world == null ? null : c.world.getRegistryKey().getValue().toString());
        m.put("screen", screenName());
        return Json.of(m);
    }

    @Override
    public String screenName() {
        MinecraftClient c = mc();
        if (c == null || c.currentScreen == null) return null;
        return c.currentScreen.getClass().getSimpleName();
    }

    @Override
    public String screenshotPath() {
        MinecraftClient c = mc();
        if (c == null) return null;
        try {
            ScreenshotRecorder.saveScreenshot(c.runDirectory, c.getFramebuffer(), t -> { });
        } catch (Throwable t) {
            return null;
        }
        return new File(c.runDirectory, "screenshots").getAbsolutePath();
    }

    @Override
    public void openWorld(String worldName) {
        MinecraftClient c = mc();
        if (c == null) return;
        c.createIntegratedServerLoader().start(worldName, () -> { });
    }

    @Override
    public boolean look(double yaw, double pitch) {
        MinecraftClient c = mc();
        if (c == null || c.player == null) return false;
        c.player.setYaw((float) yaw);
        c.player.setPitch((float) pitch);
        return true;
    }

    /** [T41] 容器界面或 currentScreenHandler != playerScreenHandler 时走 closeHandledScreen 发包重置服务端菜单。 */
    @Override
    public boolean closeScreen() {
        MinecraftClient c = mc();
        if (c == null) return false;
        boolean hasContainer = c.player != null
                && (c.player.currentScreenHandler != c.player.playerScreenHandler
                        || c.currentScreen instanceof net.minecraft.client.gui.screen.ingame.HandledScreen);
        if (hasContainer) {
            c.player.closeHandledScreen();
            return true;
        }
        if (c.currentScreen == null) return true;
        c.setScreen(null);
        return true;
    }

    // ================= 化身面（本档未接载体，如实 fail-closed）=================
    @Override public String spawnBot(String name, double distance) { return null; }
    @Override public void moveBotTo(double x, double y, double z) { }
    @Override public void tickBot() { }
    @Override public String giveBot(String item, int count) { return null; }
    @Override public boolean lookBot(double yaw, double pitch) { return false; }
    @Override public String breakBotBlock(double x, double y, double z) { return null; }
    @Override public String placeBotBlock(double x, double y, double z) { return null; }
    @Override public boolean setServerAuth(boolean online) { return false; }
    @Override public void joinServer(String address) { }
    @Override public void despawnBot() { }
    @Override public String openBotInventory() { return null; }

    /** 聊天缓冲：供后续按需挂接 ClientReceiveMessageEvents（当前保持既有队列接口）。 */
    private final java.util.Deque<String> CHAT = new java.util.concurrent.ConcurrentLinkedDeque<>();
    public void pushChat(String line) { CHAT.addLast(line); while (CHAT.size() > 200) CHAT.pollFirst(); }

    @Override
    public List<String> drainChat() {
        List<String> out = new ArrayList<>();
        String s;
        while ((s = CHAT.pollFirst()) != null) out.add(s);
        return out;
    }

    @Override
    public void chatCommand(String command) {
        MinecraftClient c = mc();
        if (c == null || c.getNetworkHandler() == null) return;
        c.getNetworkHandler().sendChatCommand(command.startsWith("/") ? command.substring(1) : command);
    }

    // ================= ① 诚实命令回执（runCommand）=================
    /** 1.21.11 ClientPlayNetworkHandler.getCommandDispatcher() 返回 CommandDispatcher<ClientCommandSource>；本实现走 sd.execute(spr) */
    @Override
    public CommandResult runCommand(String command) {
        MinecraftClient c = mc();
        String cmd = command.startsWith("/") ? command.substring(1) : command;
        if (c == null || c.getNetworkHandler() == null) {
            chatCommand(command);
            return new CommandResult(false, null, "客户端未连接：无命令派发器，无法给出解析回执", null);
        }
        net.minecraft.client.network.ClientPlayNetworkHandler h = c.getNetworkHandler();
        com.mojang.brigadier.CommandDispatcher<net.minecraft.client.network.ClientCommandSource> d =
                h.getCommandDispatcher();
        if (d == null || h.getCommandSource() == null) {
            chatCommand(command);
            return new CommandResult(false, null, "客户端命令派发器不可用（尚未收到命令树）", null);
        }
        com.mojang.brigadier.ParseResults<net.minecraft.client.network.ClientCommandSource> pr =
                d.parse(cmd, h.getCommandSource());
        if (!parsedOk(pr)) return new CommandResult(false, null, firstError(pr), cursorOf(pr));

        IntegratedServer server = c.getServer();
        if (server != null) {
            net.minecraft.server.command.ServerCommandSource src = commandSource(server);
            com.mojang.brigadier.CommandDispatcher<net.minecraft.server.command.ServerCommandSource> sd =
                    server.getCommandManager().getDispatcher();
            com.mojang.brigadier.ParseResults<net.minecraft.server.command.ServerCommandSource> spr =
                    sd.parse(cmd, src);
            if (!parsedOk(spr)) return new CommandResult(false, null, firstError(spr), cursorOf(spr));
            try {
                int r = sd.execute(spr);
                return new CommandResult(true, String.valueOf(r), null, null);
            } catch (Throwable t) {
                return new CommandResult(true, null, msgOf(t), cursorOf(t));
            }
        }
        try { d.execute(pr); } catch (Throwable ignored) { }
        h.sendChatCommand(cmd);
        return new CommandResult(true, null, null, null);
    }

    private static net.minecraft.server.command.ServerCommandSource commandSource(IntegratedServer server) {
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
        if (t instanceof com.mojang.brigadier.exceptions.CommandSyntaxException cse) {
            return Integer.valueOf(cse.getCursor());
        }
        return null;
    }

    private static String msgOf(Throwable t) {
        String m = t.getMessage();
        return m == null ? t.getClass().getSimpleName() : m;
    }

    // ================= ② 控件树与游戏目录（widgetsJson / gameDirectory）=================
    private static int widgetX(net.minecraft.client.gui.widget.ClickableWidget w) { return w.getX(); }
    private static int widgetY(net.minecraft.client.gui.widget.ClickableWidget w) { return w.getY(); }

    private static List<Object> widgetElements(Object screen) {
        List<Object> out = new ArrayList<>();
        java.util.Set<Object> seen = java.util.Collections.newSetFromMap(new java.util.IdentityHashMap<Object, Boolean>());
        collectWidgets(screen, out, seen);
        return out;
    }

    private static void collectWidgets(Object el, List<Object> out, java.util.Set<Object> seen) {
        if (el == null || !seen.add(el)) return;
        if (el instanceof net.minecraft.client.gui.widget.ClickableWidget) {
            out.add(el);
        }
        if (el instanceof net.minecraft.client.gui.ParentElement pe) {
            for (net.minecraft.client.gui.Element ch : pe.children()) collectWidgets(ch, out, seen);
        }
    }

    @Override
    public String widgetsJson() {
        MinecraftClient c = mc();
        if (c == null || c.currentScreen == null) return "[]";
        List<Object> out = new ArrayList<>();
        for (Object el : widgetElements(c.currentScreen)) {
            if (el instanceof net.minecraft.client.gui.widget.ClickableWidget w) {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("type", w.getClass().getSimpleName());
                m.put("x", widgetX(w));
                m.put("y", widgetY(w));
                m.put("width", w.getWidth());
                m.put("height", w.getHeight());
                m.put("text", w.getMessage().getString());
                m.put("active", w.active);
                m.put("visible", w.visible);
                m.put("focused", w.isFocused());
                out.add(m);
            }
        }
        return Json.of(out);
    }

    @Override
    public String gameDirectory() {
        MinecraftClient c = mc();
        return c == null ? null : c.runDirectory.getAbsolutePath();
    }

    // ================= ④ 状态器取值面（blockAt / topSolidY / worldEnvJson）=================
    @Override public boolean stateMapCapable() { return true; }

    private final BlockPos.Mutable probePos = new BlockPos.Mutable();

    private static String blockIdOf(net.minecraft.block.Block b) {
        return net.minecraft.registry.Registries.BLOCK.getId(b).toString();
    }

    private static String itemIdOf(net.minecraft.item.Item it) {
        return net.minecraft.registry.Registries.ITEM.getId(it).toString();
    }

    private static String entityIdOf(net.minecraft.entity.EntityType<?> t) {
        return net.minecraft.registry.Registries.ENTITY_TYPE.getId(t).toString();
    }

    @Override
    public String blockAt(int x, int y, int z) {
        MinecraftClient c = mc();
        if (c == null || c.world == null) return null;
        if (c.world.isOutOfHeightLimit(y)) return null;
        if (!c.world.isChunkLoaded(x >> 4, z >> 4)) return null;
        net.minecraft.block.BlockState st = c.world.getBlockState(probePos.set(x, y, z));
        return blockIdOf(st.getBlock());
    }

    @Override
    public int topSolidY(int x, int z) {
        MinecraftClient c = mc();
        if (c == null || c.world == null) return Integer.MIN_VALUE;
        if (!c.world.isChunkLoaded(x >> 4, z >> 4)) return Integer.MIN_VALUE;
        return c.world.getTopY(net.minecraft.world.Heightmap.Type.WORLD_SURFACE, x, z) - 1;
    }

    @Override
    public String worldEnvJson() {
        MinecraftClient c = mc();
        if (c == null || c.world == null) return null;
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("timeOfDay", c.world.getTimeOfDay());
        m.put("dayTime", null);
        m.put("raining", c.world.isRaining());
        m.put("thundering", c.world.isThundering());
        return Json.of(m);
    }

    // ================= ⑤ 实体扫描面（nearbyEntitiesJson）=================
    @Override public boolean entityScanCapable() { return true; }

    @Override
    public String nearbyEntitiesJson(double radius) {
        MinecraftClient c = mc();
        if (c == null || c.player == null || c.world == null) return null;
        double r2 = radius * radius;
        ClientPlayerEntity p = c.player;
        List<Object> out = new ArrayList<>();
        for (net.minecraft.entity.Entity e : c.world.getEntities()) {
            if (e == p) continue;
            double dx = e.getX() - p.getX();
            double dy = e.getY() - p.getY();
            double dz = e.getZ() - p.getZ();
            if (dx * dx + dy * dy + dz * dz > r2) continue;
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("type", entityIdOf(e.getType()));
            m.put("cls", e.getClass().getSimpleName());
            m.put("x", e.getX());
            m.put("y", e.getY());
            m.put("z", e.getZ());
            out.add(m);
        }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("count", out.size());
        m.put("entities", out);
        return Json.of(m);
    }

    // ================= ⑥ 读背包面（inventoryJson）=================
    @Override public boolean inventoryCapable() { return true; }

    @Override
    public String inventoryJson() {
        MinecraftClient c = mc();
        if (c == null || c.player == null) return null;
        net.minecraft.entity.player.PlayerInventory inv = c.player.getInventory();
        if (inv == null) return null;
        int size = inv.size();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("size", size);
        List<Object> slots = new ArrayList<>();
        for (int i = 0; i < size; i++) {
            net.minecraft.item.ItemStack s = inv.getStack(i);
            if (s == null || s.isEmpty()) continue;
            slots.add(stackJson(i, s));
        }
        m.put("slots", slots);
        int sel = inv.getSelectedSlot();
        m.put("selectedSlot", sel);
        net.minecraft.item.ItemStack main = inv.getSelectedStack();
        m.put("mainHand", (main == null || main.isEmpty()) ? null : stackJson(sel, main));
        List<Object> hotbar = new ArrayList<>();
        for (int i = 0; i < 9 && i < size; i++) {
            net.minecraft.item.ItemStack s = inv.getStack(i);
            hotbar.add((s == null || s.isEmpty()) ? emptyStackJson(i) : stackJson(i, s));
        }
        m.put("hotbar", hotbar);
        m.put("idKind", "registryName");
        return Json.of(m);
    }

    private static Map<String, Object> stackJson(int slot, net.minecraft.item.ItemStack s) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("slot", slot);
        m.put("empty", Boolean.FALSE);
        m.put("itemId", itemIdOf(s.getItem()));
        m.put("idKind", "registryName");
        m.put("count", s.getCount());
        return m;
    }

    private static Map<String, Object> emptyStackJson(int slot) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("slot", slot);
        m.put("empty", Boolean.TRUE);
        return m;
    }

    // ================= ⑦ [T19] 点屏幕 / 操作容器 =================
    @Override public boolean guiActionCapable() { return true; }

    private static String menuTypeOf(net.minecraft.screen.ScreenHandler sh) {
        try {
            net.minecraft.util.Identifier id = net.minecraft.registry.Registries.SCREEN_HANDLER.getId(sh.getType());
            return id == null ? null : id.toString();
        } catch (Throwable t) {
            return null;
        }
    }

    private static net.minecraft.screen.ScreenHandler openHandler(MinecraftClient c) {
        if (c == null || c.player == null || c.currentScreen == null) return null;
        if (!(c.currentScreen instanceof net.minecraft.client.gui.screen.ingame.HandledScreen<?> hs)) return null;
        return hs.getScreenHandler();
    }

    @Override
    public String slotsJson() {
        MinecraftClient c = mc();
        net.minecraft.screen.ScreenHandler sh = openHandler(c);
        if (sh == null) return null;
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("screen", c.currentScreen.getClass().getSimpleName());
        m.put("menuType", menuTypeOf(sh));
        m.put("containerId", sh.syncId);
        List<Object> slots = new ArrayList<>();
        for (int i = 0; i < sh.slots.size(); i++) {
            net.minecraft.screen.slot.Slot s = sh.slots.get(i);
            Map<String, Object> e = new LinkedHashMap<>();
            e.put("index", i);
            e.put("x", s.x);
            e.put("y", s.y);
            net.minecraft.item.ItemStack st = s.getStack();
            if (st == null || st.isEmpty()) {
                e.put("empty", Boolean.TRUE);
            } else {
                e.put("empty", Boolean.FALSE);
                e.put("itemId", itemIdOf(st.getItem()));
                e.put("count", st.getCount());
            }
            slots.add(e);
        }
        m.put("slots", slots);
        return Json.of(m);
    }

    @Override
    public GuiResult clickSlot(int slot, int button, boolean shift) {
        MinecraftClient c = mc();
        if (c == null || c.player == null || c.interactionManager == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家 / 交互管理器不可用");
        }
        net.minecraft.screen.ScreenHandler sh = openHandler(c);
        if (sh == null) {
            return GuiResult.fail(GuiResult.NO_SCREEN_OPEN,
                    "当前没有打开的容器界面（screen=" + screenName() + "）⇒ 没有槽位可点");
        }
        if (slot < 0 || slot >= sh.slots.size()) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE,
                    "slot=" + slot + " 越界（本档 slotCount=" + sh.slots.size() + "）");
        }
        net.minecraft.screen.slot.SlotActionType type = shift
                ? net.minecraft.screen.slot.SlotActionType.QUICK_MOVE
                : net.minecraft.screen.slot.SlotActionType.PICKUP;
        try {
            c.interactionManager.clickSlot(sh.syncId, slot, button, type, c.player);
        } catch (Throwable t) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE, "clickSlot 抛异常：" + t);
        }
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("containerId", sh.syncId);
        d.put("slotCount", sh.slots.size());
        d.put("screen", c.currentScreen.getClass().getSimpleName());
        d.put("menuType", menuTypeOf(sh));
        return GuiResult.ok(d);
    }

    @Override
    public GuiResult clickWidget(int index) {
        MinecraftClient c = mc();
        if (c == null || c.currentScreen == null) {
            return GuiResult.fail(GuiResult.NO_SCREEN_OPEN, "当前没有打开任何界面 ⇒ 没有控件可点");
        }
        List<Object> els = widgetElements(c.currentScreen);
        if (index < 0 || index >= els.size()) {
            return GuiResult.fail(GuiResult.WIDGET_OUT_OF_RANGE,
                    "index=" + index + " 越界（当前界面控件数=" + els.size() + "）");
        }
        Object el = els.get(index);
        if (!(el instanceof net.minecraft.client.gui.widget.ClickableWidget w)) {
            return GuiResult.fail(GuiResult.WIDGET_NOT_CLICKABLE,
                    "这一项不是可点控件：" + (el == null ? "null" : el.getClass().getSimpleName()));
        }
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("type", w.getClass().getSimpleName());
        d.put("text", w.getMessage().getString());
        d.put("x", Integer.valueOf(widgetX(w)));
        d.put("y", Integer.valueOf(widgetY(w)));
        d.put("width", Integer.valueOf(w.getWidth()));
        d.put("height", Integer.valueOf(w.getHeight()));
        if (!w.visible || !w.active) {
            return GuiResult.fail(GuiResult.WIDGET_NOT_CLICKABLE,
                    "该控件不可点（visible=" + w.visible + " active=" + w.active + "）：" + w.getMessage().getString(), d);
        }
        double cx = widgetX(w) + w.getWidth() / 2.0;
        double cy = widgetY(w) + w.getHeight() / 2.0;
        d.put("centerX", Double.valueOf(cx));
        d.put("centerY", Double.valueOf(cy));
        d.put("clickPath", "Screen.mouseClicked(new Click(cx,cy,MouseInput(0,0)), false)");
        boolean accepted;
        try {
            accepted = c.currentScreen.mouseClicked(
                    new net.minecraft.client.gui.Click(cx, cy, new net.minecraft.client.input.MouseInput(0, 0)),
                    false);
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
        double dx = tx - c.player.getX();
        double dy = ty - c.player.getEyeY();
        double dz = tz - c.player.getZ();
        double horiz = Math.sqrt(dx * dx + dz * dz);
        c.player.setYaw((float) Math.toDegrees(Math.atan2(-dx, dz)));
        c.player.setPitch((float) -Math.toDegrees(Math.atan2(dy, horiz)));
    }

    private static double reachOf(MinecraftClient c) {
        return c.player.isCreative() ? 5.0D : 4.5D;
    }

    private static net.minecraft.util.ActionResult interactMainHand(MinecraftClient c,
                                                                      net.minecraft.util.hit.BlockHitResult bhr) {
        return c.interactionManager.interactBlock(c.player, net.minecraft.util.Hand.MAIN_HAND, bhr);
    }

    @Override
    public GuiResult useOn(double x, double y, double z) {
        MinecraftClient c = mc();
        if (c == null || c.player == null || c.world == null || c.interactionManager == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家/世界（或交互管理器不可用）");
        }
        BlockPos pos = new BlockPos((int) Math.floor(x), (int) Math.floor(y), (int) Math.floor(z));
        if (!c.world.isChunkLoaded(pos.getX() >> 4, pos.getZ() >> 4)) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "目标区块未加载：" + pos.toShortString() + " ⇒ 不假装点到了");
        }
        Vec3d eye = c.player.getEyePos();
        Vec3d center = new Vec3d(pos.getX() + 0.5, pos.getY() + 0.5, pos.getZ() + 0.5);
        double dist = eye.distanceTo(center);
        double reach = reachOf(c);
        if (dist > reach + 0.5D) {
            return GuiResult.fail(GuiResult.TARGET_TOO_FAR,
                    "够不着：" + pos.toShortString() + " 距眼睛 " + round2(dist) + " > 触及 " + reach);
        }
        double ox = eye.x - center.x, oy = eye.y - center.y, oz = eye.z - center.z;
        double ax = Math.abs(ox), ay = Math.abs(oy), az = Math.abs(oz);
        Direction side;
        double hx = center.x, hy = center.y, hz = center.z;
        if (ax >= ay && ax >= az) {
            side = ox >= 0 ? Direction.EAST : Direction.WEST;
            hx += ox >= 0 ? 0.5D : -0.5D;
        } else if (ay >= az) {
            side = oy >= 0 ? Direction.UP : Direction.DOWN;
            hy += oy >= 0 ? 0.5D : -0.5D;
        } else {
            side = oz >= 0 ? Direction.SOUTH : Direction.NORTH;
            hz += oz >= 0 ? 0.5D : -0.5D;
        }
        aimAt(c, center.x, center.y, center.z);
        net.minecraft.util.hit.BlockHitResult bhr = new net.minecraft.util.hit.BlockHitResult(
                new Vec3d(hx, hy, hz), side, pos, false);
        net.minecraft.util.ActionResult res;
        try {
            res = interactMainHand(c, bhr);
        } catch (Throwable t) {
            return GuiResult.fail(GuiResult.USE_FAILED, "交互通路抛异常：" + t);
        }
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("target", pos.toShortString());
        d.put("side", side.name());
        d.put("distance", Double.valueOf(round2(dist)));
        d.put("hit", round2(hx) + "," + round2(hy) + "," + round2(hz));
        d.put("result", String.valueOf(res));
        d.put("screen", screenName());
        if (res == null || !res.isAccepted()) {
            return GuiResult.fail(GuiResult.USE_FAILED,
                    "游戏没受理这次右键（ActionResult 不是 accepted）：" + pos.toShortString(), d);
        }
        return GuiResult.ok(d);
    }

    @Override
    public GuiResult placeBlock(double x, double y, double z) {
        MinecraftClient c = mc();
        if (c == null || c.player == null || c.world == null || c.interactionManager == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家/世界（或交互管理器不可用）");
        }
        net.minecraft.item.ItemStack held = c.player.getMainHandStack();
        if (held == null || held.isEmpty()) {
            return GuiResult.fail(GuiResult.NO_ITEM_IN_HAND,
                    "主手上没有东西 ⇒ 放不了方块（先把方块选到快捷栏主手）");
        }
        BlockPos target = new BlockPos((int) Math.floor(x), (int) Math.floor(y), (int) Math.floor(z));
        if (!c.world.isChunkLoaded(target.getX() >> 4, target.getZ() >> 4)) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "目标区块未加载：" + target.toShortString());
        }
        net.minecraft.block.BlockState cur = c.world.getBlockState(target);
        if (!cur.isReplaceable()) {
            return GuiResult.fail(GuiResult.TARGET_NOT_PLACEABLE,
                    "目标位置已被不可替换的方块占住（"
                            + blockIdOf(cur.getBlock()) + "）：" + target.toShortString());
        }
        Direction side = null;
        BlockPos support = null;
        for (Direction d : Direction.values()) {
            BlockPos nb = target.offset(d);
            if (nb.equals(target)) continue;
            if (!c.world.isChunkLoaded(nb.getX() >> 4, nb.getZ() >> 4)) continue;
            if (c.world.getBlockState(nb).isReplaceable()) continue;
            support = nb;
            side = d.getOpposite();
            break;
        }
        if (support == null || side == null) {
            return GuiResult.fail(GuiResult.TARGET_NOT_PLACEABLE,
                    "目标格六个邻面都没有可依托的支撑方块 ⇒ 悬空放不了（先给个支撑面）");
        }
        double hx = (support.getX() + target.getX() + 1) / 2.0;
        double hy = (support.getY() + target.getY() + 1) / 2.0;
        double hz = (support.getZ() + target.getZ() + 1) / 2.0;
        double dx = hx - c.player.getX(), dy = hy - c.player.getEyeY(), dz = hz - c.player.getZ();
        double dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        double reach = reachOf(c);
        if (dist > reach + 0.5D) {
            return GuiResult.fail(GuiResult.TARGET_TOO_FAR,
                    "够不着：" + target.toShortString() + " 距眼睛 " + round2(dist) + " > 触及 " + reach);
        }
        aimAt(c, hx, hy, hz);
        net.minecraft.util.hit.BlockHitResult bhr = new net.minecraft.util.hit.BlockHitResult(
                new Vec3d(hx, hy, hz), side, support, false);
        net.minecraft.util.ActionResult res;
        try {
            res = interactMainHand(c, bhr);
        } catch (Throwable t) {
            return GuiResult.fail(GuiResult.PLACE_FAILED, "放置通路抛异常：" + t);
        }
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("support", support.toShortString());
        d.put("side", side.name());
        d.put("held", itemIdOf(held.getItem()));
        d.put("heldCount", Integer.valueOf(held.getCount()));
        d.put("distance", Double.valueOf(round2(dist)));
        d.put("result", String.valueOf(res));
        if (res == null || !res.isAccepted()) {
            return GuiResult.fail(GuiResult.PLACE_FAILED,
                    "放置没被游戏受理（ActionResult 不是 accepted）：" + target.toShortString(), d);
        }
        d.put("placed", target.toShortString());
        return GuiResult.ok(d);
    }

    // ================= ⑧ [T22 / T39-①] select_slot / slotSync =================
    private Map<String, Object> applySlotSelection(net.minecraft.entity.player.PlayerInventory inv, int slot) {
        int prev = inv.getSelectedSlot();
        inv.setSelectedSlot(slot);
        int now = inv.getSelectedSlot();
        net.minecraft.item.ItemStack main = inv.getSelectedStack();
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("previousSlot", Integer.valueOf(prev));
        d.put("selectedSlot", Integer.valueOf(now));
        d.put("mainHand", (main == null || main.isEmpty()) ? null : stackJson(now, main));
        d.put("previousChanged", Boolean.valueOf(prev != now));
        return d;
    }

    @Override
    public GuiResult selectSlot(int slot) {
        MinecraftClient c = mc();
        if (c == null || c.player == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家 ⇒ 切不了选中槽");
        }
        net.minecraft.entity.player.PlayerInventory inv = c.player.getInventory();
        if (inv == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有物品栏 ⇒ 切不了选中槽");
        }
        if (slot < 0 || slot > 8) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE, "slot=" + slot + " 越界（快捷栏 0..8）");
        }
        Map<String, Object> d = applySlotSelection(inv, slot);
        d.put("note", "走本档 PlayerInventory#setSelectedSlot；selectedSlot 是切换后**复读**的值");
        return GuiResult.ok(d);
    }

    @Override public boolean slotSyncCapable() { return true; }

    @Override
    public GuiResult setSelectedSlotSynced(int slot) {
        MinecraftClient c = mc();
        if (c == null || c.player == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家 ⇒ 切不了选中槽");
        }
        net.minecraft.entity.player.PlayerInventory inv = c.player.getInventory();
        if (inv == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有物品栏 ⇒ 切不了选中槽");
        }
        if (slot < 0 || slot > 8) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE, "slot=" + slot + " 越界（快捷栏 0..8）");
        }
        Map<String, Object> d = applySlotSelection(inv, slot);
        int now = ((Number) d.get("selectedSlot")).intValue();
        d.put("syncRoute", "UpdateSelectedSlotC2SPacket -> ClientPlayNetworkHandler.sendPacket(Packet)");
        d.put("syncRouteNote", "与原版 ClientPlayerInteractionManager#syncSelectedSlot 同源同路（强制发一次）");
        net.minecraft.client.network.ClientPlayNetworkHandler nh = c.getNetworkHandler();
        if (nh == null) {
            d.put("packetSent", Boolean.FALSE);
            d.put("packetClass", null);
            d.put("packetSendError", "mc.getNetworkHandler() == null（还没进世界 / 单人菜单）");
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

    // ================= ⑩ [T39-②③ / T41] walk_to 移动面 =================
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
        MinecraftClient c = mc();
        if (c == null || c.player == null || c.options == null) return false;
        if (c.currentScreen != null) return false;
        ClientPlayerEntity p = c.player;
        boolean[] want = {
            forward > 0.05f,
            forward < -0.05f,
            strafe > 0.05f,
            strafe < -0.05f,
            jump
        };
        KeyBinding[] keys = {
            c.options.forwardKey,
            c.options.backKey,
            c.options.leftKey,
            c.options.rightKey,
            c.options.jumpKey
        };
        for (int i = 0; i < keys.length; i++) {
            if (keys[i] == null) continue;
            if (want[i]) {
                keys[i].setPressed(true);
                walkHeld[i] = true;
            } else if (walkHeld[i]) {
                keys[i].setPressed(false);
                walkHeld[i] = false;
            }
        }
        if (!Float.isNaN(yaw)) {
            p.setYaw(yaw);
        }
        return true;
    }

    @Override
    public void walkStop() {
        MinecraftClient c = mc();
        if (c == null || c.options == null) {
            Arrays.fill(walkHeld, false);
            return;
        }
        KeyBinding[] keys = {
            c.options.forwardKey,
            c.options.backKey,
            c.options.leftKey,
            c.options.rightKey,
            c.options.jumpKey
        };
        for (int i = 0; i < keys.length; i++) {
            if (walkHeld[i] && keys[i] != null) {
                keys[i].setPressed(false);
            }
            walkHeld[i] = false;
        }
    }

    @Override
    public Boolean playerOnGround() {
        MinecraftClient c = mc();
        if (c == null || c.player == null) return null;
        return Boolean.valueOf(c.player.isOnGround());
    }

    // ================= ⑪ [T22 / T35 / T36] drop_item & playerMetaJson =================
    @Override
    public GuiResult dropItem(int slot, int count, boolean all) {
        MinecraftClient c = mc();
        if (c == null || c.player == null || c.interactionManager == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家 / 交互管理器不可用");
        }
        net.minecraft.entity.player.PlayerInventory inv = c.player.getInventory();
        if (inv == null) return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有物品栏");
        int size = inv.size();
        if (slot < 0) slot = inv.getSelectedSlot();
        if (slot < 0 || slot >= size) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE,
                    "slot=" + slot + " 越界（本档物品栏 size=" + size + "）");
        }
        net.minecraft.screen.ScreenHandler sh = c.player.currentScreenHandler;
        if (sh == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD,
                    "没有可用的物品栏菜单（player.currentScreenHandler=null）");
        }
        int menuSlot = -1;
        for (int i = 0; i < sh.slots.size(); i++) {
            net.minecraft.screen.slot.Slot s = sh.slots.get(i);
            if (s.inventory == inv && s.getIndex() == slot) { menuSlot = i; break; }
        }
        if (menuSlot < 0) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE,
                    "slot=" + slot + " 在**当前菜单**里找不到对应的格子（开着容器时 armour/offhand 不在该菜单）"
                            + " ⇒ 先 press inventory / use_on 打开含该格的菜单，或换菜单里确实有的下标");
        }
        net.minecraft.item.ItemStack before = sh.slots.get(menuSlot).getStack();
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("slot", Integer.valueOf(slot));
        d.put("menuSlot", Integer.valueOf(menuSlot));
        d.put("containerId", Integer.valueOf(sh.syncId));
        d.put("menuSource", "player.currentScreenHandler");
        if (before == null || before.isEmpty()) {
            d.put("count", Integer.valueOf(0));
            d.put("empty", Boolean.TRUE);
            d.put("remaining", Integer.valueOf(0));
            d.put("id", null);
            d.put("droppedId", null);
            d.put("note", "该格**本来就是空的** ⇒ 没丢任何东西（empty=true / count=0，不是错误）");
            return GuiResult.ok(d);
        }
        String droppedId = itemIdOf(before.getItem());
        int stackCount = before.getCount();
        int beforeCount = stackCount;
        int want = (all || count < 0) ? stackCount : Math.min(count, stackCount);
        boolean whole = want >= stackCount;
        int button = whole ? 1 : 0;
        try {
            if (whole) {
                c.interactionManager.clickSlot(sh.syncId, menuSlot, button,
                        net.minecraft.screen.slot.SlotActionType.THROW, c.player);
            } else {
                for (int k = 0; k < want; k++) {
                    c.interactionManager.clickSlot(sh.syncId, menuSlot, 0,
                            net.minecraft.screen.slot.SlotActionType.THROW, c.player);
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
        d.put("remaining", Integer.valueOf(empty ? 0 : after.getCount()));
        d.put("id", empty ? null : itemIdOf(after.getItem()));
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
                            + " 个（一个都没少）。"
                            + "诊断：slot=" + slot + " menuSlot=" + menuSlot + " containerId=" + sh.syncId
                            + " menuSource=player.currentScreenHandler before=" + beforeCount
                            + " after=" + afterCount, d);
        }
        if (want > 0 && delta < want) {
            d.put("count", Integer.valueOf(delta));
            d.put("requestedCount", Integer.valueOf(want));
            d.put("partial", Boolean.TRUE);
            d.put("note", "**部分落地**：请求丢 " + want + " 个，实际只少了 " + delta + " 个");
        }
        return GuiResult.ok(d);
    }

    @Override
    public String playerMetaJson() {
        MinecraftClient c = mc();
        if (c == null || c.player == null) return null;
        Map<String, Object> m = new LinkedHashMap<>();
        String gm = null;
        if (c.interactionManager != null) {
            net.minecraft.world.GameMode g = c.interactionManager.getCurrentGameMode();
            if (g != null) gm = g.getId();
        }
        m.put("gameMode", gm);
        m.put("flying", Boolean.valueOf(c.player.getAbilities().flying));
        m.put("canFly", Boolean.valueOf(c.player.getAbilities().allowFlying));
        Boolean cheats = null;
        if (c.isIntegratedServerRunning()) {
            IntegratedServer s = c.getServer();
            if (s != null && s.getPlayerManager() != null) {
                cheats = Boolean.valueOf(s.getPlayerManager().areCheatsAllowed());
            }
        }
        m.put("cheats", cheats);
        m.put("note", "gameMode 取自 ClientPlayerInteractionManager#getCurrentGameMode + GameMode#getId；"
                + "flying/canFly 取自 PlayerAbilities.flying/allowFlying；"
                + "cheats = 本机集成服务器 PlayerManager#areCheatsAllowed（多人服拿不到 ⇒ null）");
        return Json.of(m);
    }

    private static String round2(double v) {
        return String.valueOf(Math.round(v * 100.0) / 100.0);
    }
}
