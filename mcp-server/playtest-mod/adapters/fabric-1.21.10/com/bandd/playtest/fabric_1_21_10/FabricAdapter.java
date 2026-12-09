package com.bandd.playtest.fabric_1_21_10;

import com.bandd.playtest.core.CommandResult;
import com.bandd.playtest.core.GameBridge;
import com.bandd.playtest.core.GuiResult;
import com.bandd.playtest.core.Json;
import com.bandd.playtest.core.MiningTracker;
import net.minecraft.block.BlockState;
import net.minecraft.client.MinecraftClient;
import net.minecraft.client.gui.Click;
import net.minecraft.client.gui.Element;
import net.minecraft.client.gui.ParentElement;
import net.minecraft.client.gui.screen.multiplayer.ConnectScreen;
import net.minecraft.client.gui.screen.ingame.HandledScreen;
import net.minecraft.client.gui.screen.world.LevelLoadingScreen;
import net.minecraft.client.gui.widget.ClickableWidget;
import net.minecraft.client.input.MouseInput;
import net.minecraft.client.network.ClientCommandSource;
import net.minecraft.client.network.ClientPlayNetworkHandler;
import net.minecraft.client.network.ClientPlayerEntity;
import net.minecraft.client.option.KeyBinding;
import net.minecraft.client.util.InputUtil;
import net.minecraft.client.util.ScreenshotRecorder;
import net.minecraft.entity.Entity;
import net.minecraft.entity.player.PlayerInventory;
import net.minecraft.item.ItemStack;
import net.minecraft.network.packet.c2s.play.UpdateSelectedSlotC2SPacket;
import net.minecraft.registry.Registries;
import net.minecraft.screen.ScreenHandler;
import net.minecraft.screen.slot.Slot;
import net.minecraft.screen.slot.SlotActionType;
import net.minecraft.server.command.ServerCommandSource;
import net.minecraft.server.integrated.IntegratedServer;
import net.minecraft.server.network.ServerPlayerEntity;
import net.minecraft.util.ActionResult;
import net.minecraft.util.Hand;
import net.minecraft.util.hit.BlockHitResult;
import net.minecraft.util.hit.HitResult;
import net.minecraft.util.math.BlockPos;
import net.minecraft.util.math.Direction;
import net.minecraft.util.math.Vec3d;
import net.minecraft.world.GameMode;
import net.minecraft.world.Heightmap;
import net.minecraft.world.RaycastContext;

import java.io.File;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * fabric 1.21.10 适配层（Yarn 1.21.10+build.3；无 Cloth Config 依赖）。
 * 这一层是"薄"的：只有它知道 net.minecraft.* 的名字；core 一个 MC 类型都不碰。
 */
public final class FabricAdapter implements GameBridge {

    private static final List<String> KEYS = Arrays.asList(
            "forward", "back", "left", "right", "jump", "sneak", "sprint", "attack", "use", "inventory");

    private static final String[] WALK_KEYS = { "forward", "back", "left", "right", "jump" };
    private final boolean[] walkHeld = new boolean[5];

    private final MiningTracker miningTracker = new MiningTracker();
    private BlockPos miningPos = null;
    private Direction miningSide = Direction.UP;

    private final BlockPos.Mutable probePos = new BlockPos.Mutable();
    private boolean botIsMannequin;

    private static long nowMs() { return System.currentTimeMillis(); }

    private void syncWalkHeldReleased(String key) {
        for (int i = 0; i < WALK_KEYS.length; i++) {
            if (WALK_KEYS[i].equals(key)) {
                walkHeld[i] = false;
                return;
            }
        }
    }

    @Override
    public String platform() { return "fabric"; }

    @Override
    public String mcVersion() { return "1.21.10"; }

    @Override
    public boolean ready() {
        MinecraftClient c = MinecraftClient.getInstance();
        return c != null && c.player != null && c.world != null;
    }

    @Override
    public String clientPhase() {
        MinecraftClient c = MinecraftClient.getInstance();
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
        if (this.miningPos == null || c == null || c.world == null || c.interactionManager == null) return;
        boolean air;
        try {
            air = c.world.getBlockState(this.miningPos).isAir();
        } catch (Throwable t) {
            air = false;
        }
        String stop = this.miningTracker.beginTick(air, nowMs());
        if (stop != null) {
            this.miningPos = null;
            return;
        }
        boolean cont = c.interactionManager.updateBlockBreakingProgress(this.miningPos, this.miningSide);
        this.miningTracker.noteContinueReturned(cont);
    }

    @Override
    public Map<String, Object> mineStatus() {
        return this.miningTracker.status();
    }

    @Override
    public Boolean windowFocused() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null) return null;
        return Boolean.valueOf(c.isWindowFocused());
    }

    @Override
    public boolean closeScreen() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null) return false;
        boolean hasContainer = c.player != null
                && (c.player.currentScreenHandler != c.player.playerScreenHandler
                        || c.currentScreen instanceof HandledScreen);
        if (hasContainer) {
            c.player.closeHandledScreen();
            return true;
        }
        if (c.currentScreen == null) return true;
        c.setScreen(null);
        return true;
    }

    @Override
    public String mineLookingAt() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null || c.world == null || c.interactionManager == null) return null;
        Vec3d eye = c.player.getEyePos();
        double reach = c.player.isCreative() ? 5.0D : 4.5D;
        Vec3d end = eye.add(c.player.getRotationVec(1.0F).multiply(reach));
        BlockHitResult bhr = c.world.raycast(new RaycastContext(
                eye, end, RaycastContext.ShapeType.OUTLINE,
                RaycastContext.FluidHandling.NONE, c.player));
        if (bhr == null || bhr.getType() != HitResult.Type.BLOCK) {
            if (c.crosshairTarget instanceof BlockHitResult hb && hb.getType() == HitResult.Type.BLOCK) {
                bhr = hb;
            } else {
                return null;
            }
        }
        BlockPos pos = bhr.getBlockPos();
        Direction side = bhr.getSide();
        if (!pos.equals(this.miningPos)) {
            if (!c.interactionManager.attackBlock(pos, side)) {
                this.miningPos = null;
                this.miningTracker.clear();
                return null;
            }
            this.miningPos = pos;
            this.miningSide = side;
            String blockId = null;
            try {
                blockId = Registries.BLOCK.getId(c.world.getBlockState(pos).getBlock()).toString();
            } catch (Throwable ignored) {
                blockId = null;
            }
            this.miningTracker.aim(pos.getX(), pos.getY(), pos.getZ(), blockId, nowMs());
        }
        return pos.getX() + "," + pos.getY() + "," + pos.getZ();
    }

    @Override
    public List<String> supportedKeys() { return KEYS; }

    private static KeyBinding kb(String key) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null) return null;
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
        if (down) KeyBinding.onKeyPressed(InputUtil.fromTranslationKey(k.getBoundKeyTranslationKey()));
        k.setPressed(down);
        if (!down) syncWalkHeldReleased(key);
    }

    @Override
    public String playerStateJson() {
        MinecraftClient c = MinecraftClient.getInstance();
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
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.currentScreen == null) return null;
        return c.currentScreen.getClass().getSimpleName();
    }

    @Override
    public String screenshotPath() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null) return null;
        try {
            ScreenshotRecorder.saveScreenshot(c.runDirectory, c.getFramebuffer(), t -> { });
        } catch (Throwable t) {
            return null;
        }
        File dir = new File(c.runDirectory, "screenshots");
        return dir.getAbsolutePath();
    }

    @Override
    public void openWorld(String worldName) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null) return;
        c.createIntegratedServerLoader().start(worldName, () -> { });
    }

    @Override public String giveBot(String item, int count) { return null; }
    @Override public void joinServer(String address) { }
    @Override public boolean setServerAuth(boolean online) { return false; }

    @Override
    public boolean look(double yaw, double pitch) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null) return false;
        c.player.setYaw((float) yaw);
        c.player.setPitch((float) pitch);
        return true;
    }

    @Override public boolean lookBot(double yaw, double pitch) { return false; }
    @Override public String breakBotBlock(double x, double y, double z) { return null; }
    @Override public String placeBotBlock(double x, double y, double z) { return null; }
    @Override public void tickBot() { }
    @Override public String openBotInventory() { return null; }
    @Override public List<String> drainChat() { return new ArrayList<>(); }

    @Override
    public String spawnBot(String name, double distance) {
        if (MinecraftClient.getInstance() == null) return null;
        chatCommand("summon minecraft:mannequin ^ ^ ^" + distance
                + " {Tags:[\"bandd_bot\"],CustomName:'\"" + name + "\"',CustomNameVisible:1b}");
        botIsMannequin = true;
        return "mannequin";
    }

    @Override
    public void moveBotTo(double x, double y, double z) {
        if (botIsMannequin) chatCommand("tp @e[tag=bandd_bot,limit=1] " + x + " " + y + " " + z);
    }

    @Override
    public void despawnBot() {
        if (botIsMannequin) chatCommand("kill @e[tag=bandd_bot,limit=1]");
        botIsMannequin = false;
    }

    @Override
    public void chatCommand(String command) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.getNetworkHandler() == null) return;
        String cmd = command.startsWith("/") ? command.substring(1) : command;
        c.getNetworkHandler().sendChatCommand(cmd);
    }

    // ================= ① 命令真回执（chat_command）=================

    @Override
    public CommandResult runCommand(String command) {
        MinecraftClient c = MinecraftClient.getInstance();
        String cmd = command.startsWith("/") ? command.substring(1) : command;
        if (c == null || c.getNetworkHandler() == null) {
            chatCommand(command);
            return new CommandResult(false, null, "客户端未连接：无命令派发器，无法给出解析回执", null);
        }
        ClientPlayNetworkHandler h = c.getNetworkHandler();
        com.mojang.brigadier.CommandDispatcher<ClientCommandSource> d = h.getCommandDispatcher();
        com.mojang.brigadier.ParseResults<ClientCommandSource> pr = d.parse(cmd, h.getCommandSource());
        if (!parsedOk(pr)) return new CommandResult(false, null, firstError(pr), cursorOf(pr));

        IntegratedServer server = c.getServer();
        if (server != null) {
            ServerCommandSource src = commandSource(server);
            com.mojang.brigadier.CommandDispatcher<ServerCommandSource> sd =
                    server.getCommandManager().getDispatcher();
            com.mojang.brigadier.ParseResults<ServerCommandSource> spr = sd.parse(cmd, src);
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

    private static ServerCommandSource commandSource(IntegratedServer server) {
        for (ServerPlayerEntity p : server.getPlayerManager().getPlayerList()) {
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

    // ================= ② 控件树可读（query_widgets）=================

    private static List<Object> widgetElements(Object screen) {
        List<Object> out = new ArrayList<>();
        Set<Object> seen = Collections.newSetFromMap(new IdentityHashMap<Object, Boolean>());
        collectWidgets(screen, out, seen);
        return out;
    }

    private static void collectWidgets(Object el, List<Object> out, Set<Object> seen) {
        if (el == null || !seen.add(el)) return;
        if (el instanceof ClickableWidget) {
            out.add(el);
        }
        if (el instanceof ParentElement pe) {
            for (Element ch : pe.children()) collectWidgets(ch, out, seen);
        }
    }

    @Override
    public String widgetsJson() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.currentScreen == null) return "[]";
        List<Object> out = new ArrayList<>();
        for (Object el : widgetElements(c.currentScreen)) {
            if (el instanceof ClickableWidget w) {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("type", w.getClass().getSimpleName());
                m.put("x", w.getX());
                m.put("y", w.getY());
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

    // ================= ③ 日志游标增量读（query_log）=================

    @Override
    public String gameDirectory() {
        MinecraftClient c = MinecraftClient.getInstance();
        return c == null ? null : c.runDirectory.getAbsolutePath();
    }

    // ================= ④ 状态器取值面（query_state / query_map）=================

    @Override
    public boolean stateMapCapable() { return true; }

    @Override
    public String blockAt(int x, int y, int z) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.world == null) return null;
        if (c.world.isOutOfHeightLimit(y)) return null;
        if (!c.world.isChunkLoaded(x >> 4, z >> 4)) return null;
        BlockState st = c.world.getBlockState(probePos.set(x, y, z));
        return Registries.BLOCK.getId(st.getBlock()).toString();
    }

    @Override
    public int topSolidY(int x, int z) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.world == null) return Integer.MIN_VALUE;
        if (!c.world.isChunkLoaded(x >> 4, z >> 4)) return Integer.MIN_VALUE;
        return c.world.getTopY(Heightmap.Type.WORLD_SURFACE, x, z) - 1;
    }

    @Override
    public String worldEnvJson() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.world == null) return null;
        long dayTime = c.world.getTimeOfDay();
        long timeOfDay = ((dayTime % 24000L) + 24000L) % 24000L;
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("timeOfDay", timeOfDay);
        m.put("dayTime", dayTime);
        m.put("raining", c.world.isRaining());
        m.put("thundering", c.world.isThundering());
        return Json.of(m);
    }

    // ================= ⑤ 实体扫描面（entities 叠加层）=================

    @Override
    public boolean entityScanCapable() { return true; }

    @Override
    public String nearbyEntitiesJson(double radius) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null || c.world == null) return null;
        double r2 = radius * radius;
        ClientPlayerEntity p = c.player;
        List<Object> out = new ArrayList<>();
        for (Entity e : c.world.getEntities()) {
            if (e == p) continue;
            double dx = e.getX() - p.getX();
            double dy = e.getY() - p.getY();
            double dz = e.getZ() - p.getZ();
            if (dx * dx + dy * dy + dz * dz > r2) continue;
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("type", Registries.ENTITY_TYPE.getId(e.getType()).toString());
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

    // ================= ⑥ 读背包面（query_inventory / query_inventory_slot）=================

    @Override
    public boolean inventoryCapable() { return true; }

    @Override
    public String inventoryJson() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null) return null;
        PlayerInventory inv = c.player.getInventory();
        if (inv == null) return null;
        int size = inv.size();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("size", size);
        List<Object> slots = new ArrayList<>();
        for (int i = 0; i < size; i++) {
            ItemStack s = inv.getStack(i);
            if (s == null || s.isEmpty()) continue;
            slots.add(stackJson(i, s));
        }
        m.put("slots", slots);
        int sel = inv.getSelectedSlot();
        m.put("selectedSlot", sel);
        ItemStack main = inv.getSelectedStack();
        m.put("mainHand", (main == null || main.isEmpty()) ? null : stackJson(sel, main));
        List<Object> hotbar = new ArrayList<>();
        for (int i = 0; i < 9 && i < size; i++) {
            ItemStack s = inv.getStack(i);
            hotbar.add((s == null || s.isEmpty()) ? emptyStackJson(i) : stackJson(i, s));
        }
        m.put("hotbar", hotbar);
        m.put("idKind", "registryName");
        return Json.of(m);
    }

    private static Map<String, Object> stackJson(int slot, ItemStack s) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("slot", slot);
        m.put("empty", Boolean.FALSE);
        m.put("itemId", Registries.ITEM.getId(s.getItem()).toString());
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

    // ================= ⑦ 点屏幕 / 操作容器 =================

    @Override public boolean guiActionCapable() { return true; }

    private static String menuTypeOf(ScreenHandler sh) {
        try {
            return Registries.SCREEN_HANDLER.getId(sh.getType()).toString();
        } catch (Throwable t) {
            return null;
        }
    }

    @Override
    public String slotsJson() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null || c.currentScreen == null) return null;
        if (!(c.currentScreen instanceof HandledScreen<?> hs)) return null;
        ScreenHandler sh = hs.getScreenHandler();
        if (sh == null) return null;
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("screen", c.currentScreen.getClass().getSimpleName());
        m.put("menuType", menuTypeOf(sh));
        m.put("containerId", sh.syncId);
        List<Object> slots = new ArrayList<>();
        for (int i = 0; i < sh.slots.size(); i++) {
            Slot s = sh.slots.get(i);
            Map<String, Object> e = new LinkedHashMap<>();
            e.put("index", i);
            e.put("x", s.x);
            e.put("y", s.y);
            ItemStack st = s.getStack();
            if (st == null || st.isEmpty()) {
                e.put("empty", Boolean.TRUE);
            } else {
                e.put("empty", Boolean.FALSE);
                e.put("itemId", Registries.ITEM.getId(st.getItem()).toString());
                e.put("count", st.getCount());
            }
            slots.add(e);
        }
        m.put("slots", slots);
        return Json.of(m);
    }

    private static ScreenHandler openHandler(MinecraftClient c) {
        if (c == null || c.player == null || c.currentScreen == null) return null;
        if (!(c.currentScreen instanceof HandledScreen<?> hs)) return null;
        return hs.getScreenHandler();
    }

    @Override
    public GuiResult clickSlot(int slot, int button, boolean shift) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null || c.interactionManager == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家 / 交互管理器不可用");
        }
        ScreenHandler sh = openHandler(c);
        if (sh == null) {
            return GuiResult.fail(GuiResult.NO_SCREEN_OPEN,
                    "当前没有打开的容器界面（screen=" + screenName() + "）⇒ 没有槽位可点");
        }
        if (slot < 0 || slot >= sh.slots.size()) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE,
                    "slot=" + slot + " 越界（本档 slotCount=" + sh.slots.size() + "）");
        }
        SlotActionType type = shift ? SlotActionType.QUICK_MOVE : SlotActionType.PICKUP;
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
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.currentScreen == null) {
            return GuiResult.fail(GuiResult.NO_SCREEN_OPEN, "当前没有打开任何界面 ⇒ 没有控件可点");
        }
        List<Object> els = widgetElements(c.currentScreen);
        if (index < 0 || index >= els.size()) {
            return GuiResult.fail(GuiResult.WIDGET_OUT_OF_RANGE,
                    "index=" + index + " 越界（当前界面控件数=" + els.size() + "）");
        }
        Object el = els.get(index);
        if (!(el instanceof ClickableWidget w)) {
            return GuiResult.fail(GuiResult.WIDGET_NOT_CLICKABLE,
                    "这一项不是可点控件：" + (el == null ? "null" : el.getClass().getSimpleName()));
        }
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("type", w.getClass().getSimpleName());
        d.put("text", w.getMessage().getString());
        d.put("x", Integer.valueOf(w.getX()));
        d.put("y", Integer.valueOf(w.getY()));
        d.put("width", Integer.valueOf(w.getWidth()));
        d.put("height", Integer.valueOf(w.getHeight()));
        if (!w.visible || !w.active) {
            return GuiResult.fail(GuiResult.WIDGET_NOT_CLICKABLE,
                    "该控件不可点（visible=" + w.visible + " active=" + w.active + "）：" + w.getMessage().getString(), d);
        }
        double cx = w.getX() + w.getWidth() / 2.0;
        double cy = w.getY() + w.getHeight() / 2.0;
        d.put("centerX", Double.valueOf(cx));
        d.put("centerY", Double.valueOf(cy));
        d.put("clickPath", "Screen.mouseClicked(new Click(cx,cy,MouseInput(0,0)), false)");
        boolean accepted;
        try {
            accepted = c.currentScreen.mouseClicked(new Click(cx, cy, new MouseInput(0, 0)), false);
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

    @Override
    public GuiResult useOn(double x, double y, double z) {
        MinecraftClient c = MinecraftClient.getInstance();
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
        BlockHitResult bhr = new BlockHitResult(new Vec3d(hx, hy, hz), side, pos, false);
        ActionResult res;
        try {
            res = c.interactionManager.interactBlock(c.player, Hand.MAIN_HAND, bhr);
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
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null || c.world == null || c.interactionManager == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家/世界（或交互管理器不可用）");
        }
        ItemStack held = c.player.getMainHandStack();
        if (held == null || held.isEmpty()) {
            return GuiResult.fail(GuiResult.NO_ITEM_IN_HAND,
                    "主手上没有东西 ⇒ 放不了方块（先把方块选到快捷栏主手）");
        }
        BlockPos target = new BlockPos((int) Math.floor(x), (int) Math.floor(y), (int) Math.floor(z));
        if (!c.world.isChunkLoaded(target.getX() >> 4, target.getZ() >> 4)) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "目标区块未加载：" + target.toShortString());
        }
        BlockState cur = c.world.getBlockState(target);
        if (!cur.isReplaceable()) {
            return GuiResult.fail(GuiResult.TARGET_NOT_PLACEABLE,
                    "目标位置已被不可替换的方块占住（"
                            + Registries.BLOCK.getId(cur.getBlock()) + "）："
                            + target.toShortString());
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
        BlockHitResult bhr = new BlockHitResult(new Vec3d(hx, hy, hz), side, support, false);
        ActionResult res;
        try {
            res = c.interactionManager.interactBlock(c.player, Hand.MAIN_HAND, bhr);
        } catch (Throwable t) {
            return GuiResult.fail(GuiResult.PLACE_FAILED, "放置通路抛异常：" + t);
        }
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("support", support.toShortString());
        d.put("side", side.name());
        d.put("held", Registries.ITEM.getId(held.getItem()).toString());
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

    // ================= ⑧ select_slot / drop_item / slotSync / walk / playerMeta =================

    @Override
    public GuiResult selectSlot(int slot) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家 ⇒ 切不了选中槽");
        }
        PlayerInventory inv = c.player.getInventory();
        if (inv == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有物品栏 ⇒ 切不了选中槽");
        }
        if (slot < 0 || slot > 8) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE, "slot=" + slot + " 越界（快捷栏 0..8）");
        }
        int prev = inv.getSelectedSlot();
        inv.setSelectedSlot(slot);
        int now = inv.getSelectedSlot();
        ItemStack main = inv.getSelectedStack();
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("previousSlot", Integer.valueOf(prev));
        d.put("selectedSlot", Integer.valueOf(now));
        d.put("mainHand", (main == null || main.isEmpty()) ? null : stackJson(now, main));
        d.put("previousChanged", Boolean.valueOf(prev != now));
        d.put("note", "走本档 PlayerInventory#setSelectedSlot；selectedSlot 是切换后复读的值");
        return GuiResult.ok(d);
    }

    @Override public boolean slotSyncCapable() { return true; }

    @Override
    public GuiResult setSelectedSlotSynced(int slot) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家 ⇒ 切不了选中槽");
        }
        PlayerInventory inv = c.player.getInventory();
        if (inv == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有物品栏 ⇒ 切不了选中槽");
        }
        if (slot < 0 || slot > 8) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE, "slot=" + slot + " 越界（快捷栏 0..8）");
        }
        int prev = inv.getSelectedSlot();
        inv.setSelectedSlot(slot);
        int now = inv.getSelectedSlot();
        ItemStack main = inv.getSelectedStack();
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("previousSlot", Integer.valueOf(prev));
        d.put("selectedSlot", Integer.valueOf(now));
        d.put("mainHand", (main == null || main.isEmpty()) ? null : stackJson(now, main));
        d.put("previousChanged", Boolean.valueOf(prev != now));
        d.put("syncRoute", "UpdateSelectedSlotC2SPacket -> ClientPlayNetworkHandler.sendPacket(Packet)");
        d.put("syncRouteNote", "强制向服务端发送 UpdateSelectedSlotC2SPacket");

        ClientPlayNetworkHandler nh = c.getNetworkHandler();
        if (nh == null) {
            d.put("packetSent", Boolean.FALSE);
            d.put("packetClass", null);
            d.put("packetSendError", "mc.getNetworkHandler() == null（还没进世界 / 单人菜单）");
            return GuiResult.ok(d);
        }
        try {
            nh.sendPacket(new UpdateSelectedSlotC2SPacket(now));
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

    @Override public boolean walkCapable() { return true; }

    @Override
    public boolean walkDrive(float forward, float strafe, boolean jump, float yaw) {
        MinecraftClient c = MinecraftClient.getInstance();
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
        MinecraftClient c = MinecraftClient.getInstance();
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
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null) return null;
        return Boolean.valueOf(c.player.isOnGround());
    }

    @Override
    public GuiResult dropItem(int slot, int count, boolean all) {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null || c.interactionManager == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家 / 交互管理器不可用");
        }
        PlayerInventory inv = c.player.getInventory();
        if (inv == null) return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有物品栏");
        int size = inv.size();
        if (slot < 0) slot = inv.getSelectedSlot();
        if (slot < 0 || slot >= size) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE,
                    "slot=" + slot + " 越界（本档物品栏 size=" + size + "）");
        }
        ScreenHandler sh = c.player.currentScreenHandler;
        if (sh == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD,
                    "没有可用的物品栏菜单（player.currentScreenHandler=null）");
        }
        int menuSlot = -1;
        for (int i = 0; i < sh.slots.size(); i++) {
            Slot s = sh.slots.get(i);
            if (s.inventory == inv && s.getIndex() == slot) { menuSlot = i; break; }
        }
        if (menuSlot < 0) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE,
                    "slot=" + slot + " 在当前菜单里找不到对应的格子 ⇒ 先打开含该格的菜单");
        }
        ItemStack before = sh.slots.get(menuSlot).getStack();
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
            d.put("note", "该格本来就是空的 ⇒ 没丢任何东西");
            return GuiResult.ok(d);
        }
        String droppedId = Registries.ITEM.getId(before.getItem()).toString();
        int stackCount = before.getCount();
        int beforeCount = stackCount;
        int want = (all || count < 0) ? stackCount : Math.min(count, stackCount);
        boolean whole = want >= stackCount;
        int button = whole ? 1 : 0;
        try {
            if (whole) {
                c.interactionManager.clickSlot(sh.syncId, menuSlot, button, SlotActionType.THROW, c.player);
            } else {
                for (int k = 0; k < want; k++) {
                    c.interactionManager.clickSlot(sh.syncId, menuSlot, 0, SlotActionType.THROW, c.player);
                }
            }
        } catch (Throwable t) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE, "THROW 点击抛异常：" + t);
        }
        ItemStack after = sh.slots.get(menuSlot).getStack();
        int afterCount = (after == null || after.isEmpty()) ? 0 : after.getCount();
        boolean empty = after == null || after.isEmpty();
        int delta = beforeCount - afterCount;
        d.put("before", Integer.valueOf(beforeCount));
        d.put("after", Integer.valueOf(afterCount));
        d.put("dropped", Integer.valueOf(delta));
        d.put("count", Integer.valueOf(want));
        d.put("empty", Boolean.valueOf(empty));
        d.put("remaining", Integer.valueOf(empty ? 0 : after.getCount()));
        d.put("id", empty ? null : Registries.ITEM.getId(after.getItem()).toString());
        d.put("droppedId", droppedId);
        d.put("idKind", "registryName");
        d.put("button", Integer.valueOf(button));
        d.put("note", whole
                ? "THROW button=1（原版丢整叠）"
                : (want == 1 ? "THROW button=0（原版丢一个）"
                        : "THROW button=0 连点 " + want + " 次（原版只有丢一个/整叠两档）"));
        if (want > 0 && delta <= 0) {
            return GuiResult.fail(GuiResult.DROP_ITEM_NOT_APPLIED,
                    "这一击没落地：请求丢 " + want + " 个，但点击后该格仍是 " + beforeCount + " 个", d);
        }
        if (want > 0 && delta < want) {
            d.put("count", Integer.valueOf(delta));
            d.put("requestedCount", Integer.valueOf(want));
            d.put("partial", Boolean.TRUE);
            d.put("note", "部分落地：请求丢 " + want + " 个，实际只少了 " + delta + " 个。");
        }
        return GuiResult.ok(d);
    }

    @Override
    public String playerMetaJson() {
        MinecraftClient c = MinecraftClient.getInstance();
        if (c == null || c.player == null) return null;
        Map<String, Object> m = new LinkedHashMap<>();
        String gm = null;
        if (c.interactionManager != null) {
            GameMode g = c.interactionManager.getCurrentGameMode();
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
        m.put("note", "gameMode 取自 ClientPlayerInteractionManager#getCurrentGameMode（GameMode#getId）；"
                + "flying/canFly 取自 PlayerAbilities.flying/allowFlying；"
                + "cheats = 集成服务器 PlayerManager#areCheatsAllowed（多人服拿不到 ⇒ null）");
        return Json.of(m);
    }

    private static String round2(double v) {
        return String.valueOf(Math.round(v * 100.0) / 100.0);
    }
}
