package com.bandd.playtest.forge_1_15_2;

import com.bandd.playtest.core.CommandResult;
import com.bandd.playtest.core.GameBridge;
import com.bandd.playtest.core.GuiResult;
import com.bandd.playtest.core.Json;
import com.bandd.playtest.core.MiningTracker;
import net.minecraft.client.Minecraft;
import net.minecraft.client.entity.player.ClientPlayerEntity;
import net.minecraft.util.ScreenShotHelper;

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
 * forge 1.15.2 适配层（Forge 31.2.50 / official 1.15.2，Java 8）。
 *
 * <p>补齐 11 组核心能力（均经 javap 对 {@code forge-1.15.2-31.2.50_mapped_official_1.15.2.jar} 逐条核实）：
 * <ul>
 *   <li>状态器：{@code blockAt}/{@code topSolidY}/{@code worldEnvJson}（{@code Registry.BLOCK}、{@code World.isOutsideBuildHeight(y)}）</li>
 *   <li>实体扫描：{@code nearbyEntitiesJson}（{@code ClientWorld.entitiesForRendering}、{@code Registry.ENTITY_TYPE}）</li>
 *   <li>背包：{@code inventoryJson}（{@code Registry.ITEM}、{@code PlayerEntity.inventory} 公开字段）</li>
 *   <li>GUI/容器与槽位：{@code slotsJson}/{@code clickSlot}/{@code clickWidget}/{@code useOn}/{@code placeBlock}/{@code selectSlot}/{@code dropItem}（{@code ContainerScreen.getMenu}、{@code Slot.getSlotIndex}、4 参 {@code PlayerController.useItemOn}、{@code Widget.getMessage()} 直接返回 {@code String}）</li>
 *   <li>槽位服务端同步：{@code setSelectedSlotSynced}（{@code CHeldItemChangePacket}）</li>
 *   <li>移动面：{@code walkCapable}/{@code walkDrive}/{@code walkStop}/{@code playerOnGround}（{@code p.onGround} 字段）</li>
 *   <li>窗口聚焦：{@code windowFocused}（{@code Minecraft.isWindowActive()}）</li>
 *   <li>挖矿进度：{@code MiningTracker} + {@code mineStatus()}（T20-①）</li>
 *   <li>命令：{@code runCommand}（Brigadier 解析 + 单人执行 / 联机走带前导 {@code /} 的 {@code ClientPlayerEntity.chat}）</li>
 *   <li>{@code playerMetaJson} / {@code widgetsJson} / {@code gameDirectory}</li>
 * </ul>
 *
 * <p>本档未接 Cloth Config，不实现 {@code configGuiAvailable}/{@code openSettingsScreen}。
 */
public final class ForgeAdapter implements GameBridge {

    private static final String PLATFORM = "forge";
    private static final String MC_VERSION = "1.15.2";

    private static final List<String> KEYS = Arrays.asList(
            "forward", "back", "left", "right", "jump",
            "sneak", "sprint", "attack", "use", "inventory");

    @Override public String platform() { return PLATFORM; }
    @Override public String mcVersion() { return MC_VERSION; }

    @Override
    public boolean ready() {
        Minecraft c = Minecraft.getInstance();
        return c != null && c.player != null && c.level != null;
    }

    @Override
    public String clientPhase() {
        Minecraft c = Minecraft.getInstance();
        if (c == null) return null;
        if (c.level != null) {
            return c.hasSingleplayerServer() ? "singleplayer" : "multiplayer";
        }
        if (c.screen instanceof net.minecraft.client.gui.screen.ConnectingScreen
                || c.screen instanceof net.minecraft.client.gui.screen.DownloadTerrainScreen
                || c.screen instanceof net.minecraft.client.gui.screen.WorldLoadProgressScreen) {
            return "connecting";
        }
        return "menu";
    }

    @Override
    public int lanPort() {
        Minecraft c = Minecraft.getInstance();
        if (c == null || !c.hasSingleplayerServer()) return 0;
        net.minecraft.server.integrated.IntegratedServer s = c.getSingleplayerServer();
        if (s == null || !s.isPublished()) return 0;
        int p = s.getPort();
        return p > 0 ? p : 0;
    }

    @Override public List<String> supportedKeys() { return KEYS; }

    private static net.minecraft.client.settings.KeyBinding km(String key) {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.options == null) return null;
        switch (key) {
            case "forward":   return c.options.keyUp;
            case "back":      return c.options.keyDown;
            case "left":      return c.options.keyLeft;
            case "right":     return c.options.keyRight;
            case "jump":      return c.options.keyJump;
            case "sneak":     return c.options.keyShift;
            case "sprint":    return c.options.keySprint;
            case "attack":    return c.options.keyAttack;
            case "use":       return c.options.keyUse;
            case "inventory": return c.options.keyInventory;
            default:          return null;
        }
    }

    @Override
    public boolean isPressed(String key) {
        net.minecraft.client.settings.KeyBinding k = km(key);
        return k != null && k.isDown();
    }

    @Override
    public void setPressed(String key, boolean down) {
        net.minecraft.client.settings.KeyBinding k = km(key);
        if (k == null) return;
        if (down) net.minecraft.client.settings.KeyBinding.click(k.getKey());
        k.setDown(down);
        if (!down) syncWalkHeldReleased(key);
    }

    private static String dimensionId(net.minecraft.client.world.ClientWorld w) {
        if (w == null || w.getDimension() == null || w.getDimension().getType() == null) return null;
        net.minecraft.util.ResourceLocation rl =
                net.minecraft.world.dimension.DimensionType.getName(w.getDimension().getType());
        return rl == null ? null : rl.toString();
    }

    @Override
    public String playerStateJson() {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.player == null) {
            m.put("present", Boolean.FALSE);
            return Json.of(m);
        }
        ClientPlayerEntity p = c.player;
        m.put("present", Boolean.TRUE);
        m.put("name", p.getName().getString());
        m.put("x", Double.valueOf(p.getX()));
        m.put("y", Double.valueOf(p.getY()));
        m.put("z", Double.valueOf(p.getZ()));
        m.put("health", Float.valueOf(p.getHealth()));
        m.put("onGround", Boolean.valueOf(p.onGround));
        m.put("yaw", Float.valueOf(p.yRot));
        m.put("pitch", Float.valueOf(p.xRot));
        m.put("dimension", dimensionId(c.level));
        m.put("screen", screenName());
        return Json.of(m);
    }

    @Override
    public String screenName() {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.screen == null) return null;
        return c.screen.getClass().getSimpleName();
    }

    @Override
    public String screenshotPath() {
        Minecraft c = Minecraft.getInstance();
        if (c == null) return null;
        try {
            ScreenShotHelper.grab(c.gameDirectory, c.getWindow().getWidth(), c.getWindow().getHeight(), c.getMainRenderTarget(), t -> { });
        } catch (Throwable t) {
            return null;
        }
        return new File(c.gameDirectory, "screenshots").getAbsolutePath();
    }

    @Override
    public void openWorld(String worldName) {
        Minecraft c = Minecraft.getInstance();
        if (c == null || worldName == null || worldName.isEmpty()) return;
        c.selectLevel(worldName, worldName, newWorldSettings(c.gameDirectory, worldName));
    }

    private static net.minecraft.world.WorldSettings newWorldSettings(File gameDir, String worldName) {
        File saveDir = gameDir == null ? null : new File(new File(gameDir, "saves"), worldName);
        if (saveDir != null && new File(saveDir, "level.dat").isFile()) return null;
        return new net.minecraft.world.WorldSettings(
                0L, net.minecraft.world.GameType.CREATIVE, true, false, net.minecraft.world.WorldType.NORMAL)
                .enableSinglePlayerCommands();
    }

    @Override
    public void chatCommand(String command) {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.player == null || command == null) return;
        c.player.chat(command.startsWith("/") ? command : "/" + command);
    }

    @Override
    public CommandResult runCommand(String command) {
        Minecraft mc = Minecraft.getInstance();
        String cmd = command.startsWith("/") ? command.substring(1) : command;
        if (mc == null || mc.getConnection() == null) {
            chatCommand(command);
            return new CommandResult(false, null, "客户端未连接：无命令派发器，无法给出解析回执", null);
        }
        net.minecraft.client.network.play.ClientPlayNetHandler conn = mc.getConnection();
        com.mojang.brigadier.CommandDispatcher<net.minecraft.command.ISuggestionProvider> d = conn.getCommands();
        com.mojang.brigadier.ParseResults<net.minecraft.command.ISuggestionProvider> pr =
                d.parse(cmd, conn.getSuggestionsProvider());
        if (!parsedOk(pr)) return new CommandResult(false, null, firstError(pr), cursorOf(pr));

        net.minecraft.server.MinecraftServer server = mc.getSingleplayerServer();
        if (server != null) {
            net.minecraft.command.CommandSource src = commandSource(server);
            com.mojang.brigadier.CommandDispatcher<net.minecraft.command.CommandSource> sd =
                    server.getCommands().getDispatcher();
            com.mojang.brigadier.ParseResults<net.minecraft.command.CommandSource> spr = sd.parse(cmd, src);
            if (!parsedOk(spr)) return new CommandResult(false, null, firstError(spr), cursorOf(spr));
            try {
                int r = sd.execute(spr);
                return new CommandResult(true, String.valueOf(r), null, null);
            } catch (Throwable t) {
                return new CommandResult(true, null, msgOf(t), cursorOf(t));
            }
        }
        if (mc.player == null) {
            return new CommandResult(false, null, "联机模式但 player=null，无法发出命令", null);
        }
        try { d.execute(pr); } catch (Throwable ignored) { }
        mc.player.chat("/" + cmd);
        return new CommandResult(true, null, null, null);
    }

    private static net.minecraft.command.CommandSource commandSource(net.minecraft.server.MinecraftServer server) {
        for (net.minecraft.entity.player.ServerPlayerEntity p : server.getPlayerList().getPlayers()) {
            return p.createCommandSourceStack();
        }
        return server.createCommandSourceStack();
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

    private final java.util.Deque<String> CHAT = new java.util.concurrent.ConcurrentLinkedDeque<String>();
    public void pushChat(String line) { CHAT.addLast(line); while (CHAT.size() > 200) CHAT.pollFirst(); }

    @Override public List<String> drainChat() {
        List<String> out = new ArrayList<String>();
        String s;
        while ((s = CHAT.pollFirst()) != null) out.add(s);
        return out;
    }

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

    @Override
    public boolean look(double yaw, double pitch) {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.player == null) return false;
        c.player.yRot = (float) yaw;
        c.player.xRot = (float) pitch;
        return true;
    }

    @Override
    public boolean closeScreen() {
        Minecraft c = Minecraft.getInstance();
        if (c == null) return false;
        boolean hasContainer = c.player != null
                && (c.player.containerMenu != c.player.inventoryMenu
                        || c.screen instanceof net.minecraft.client.gui.screen.inventory.ContainerScreen);
        if (hasContainer) {
            c.player.closeContainer();
            return true;
        }
        if (c.screen == null) return true;
        c.setScreen(null);
        return true;
    }

    private final MiningTracker miningTracker = new MiningTracker();
    private net.minecraft.util.math.BlockPos mining = null;
    private net.minecraft.util.Direction miningDir = null;

    private static long nowMs() { return System.currentTimeMillis(); }

    private static net.minecraft.util.math.BlockRayTraceResult pickLookingAt(Minecraft c) {
        net.minecraft.util.math.Vec3d eye = c.player.getEyePosition(1.0F);
        double reach = c.player.isCreative() ? 5.0D : 4.5D;
        net.minecraft.util.math.Vec3d end = eye.add(c.player.getViewVector(1.0F).scale(reach));
        net.minecraft.util.math.BlockRayTraceResult bhr = c.level.clip(new net.minecraft.util.math.RayTraceContext(
                eye, end, net.minecraft.util.math.RayTraceContext.BlockMode.OUTLINE,
                net.minecraft.util.math.RayTraceContext.FluidMode.NONE, c.player));
        if (bhr.getType() == net.minecraft.util.math.RayTraceResult.Type.BLOCK) return bhr;
        if (c.hitResult instanceof net.minecraft.util.math.BlockRayTraceResult) {
            net.minecraft.util.math.BlockRayTraceResult hb = (net.minecraft.util.math.BlockRayTraceResult) c.hitResult;
            if (hb.getType() == net.minecraft.util.math.RayTraceResult.Type.BLOCK) return hb;
        }
        return null;
    }

    @Override
    public String mineLookingAt() {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.player == null || c.level == null || c.gameMode == null) return null;
        net.minecraft.util.math.BlockRayTraceResult bhr = pickLookingAt(c);
        if (bhr == null) return null;
        net.minecraft.util.math.BlockPos pos = bhr.getBlockPos();
        if (c.level.getBlockState(pos).isAir()) return null;
        if (!pos.equals(this.mining)) {
            this.miningDir = bhr.getDirection();
            boolean started = c.gameMode.startDestroyBlock(pos, this.miningDir);
            if (!started) {
                this.mining = null;
                this.miningTracker.clear();
                return null;
            }
            this.mining = pos;
            String blockId;
            try {
                blockId = net.minecraft.util.registry.Registry.BLOCK
                        .getKey(c.level.getBlockState(pos).getBlock()).toString();
            } catch (Throwable t) {
                blockId = null;
            }
            this.miningTracker.aim(pos.getX(), pos.getY(), pos.getZ(), blockId, nowMs());
        }
        return pos.getX() + "," + pos.getY() + "," + pos.getZ();
    }

    @Override
    public void tick() {
        Minecraft c = Minecraft.getInstance();
        if (this.mining == null || c == null || c.level == null || c.gameMode == null) {
            this.mining = null;
            this.miningTracker.clear();
            return;
        }
        boolean air;
        try {
            air = c.level.getBlockState(this.mining).isAir();
        } catch (Throwable t) {
            air = false;
        }
        String stop = this.miningTracker.beginTick(air, nowMs());
        if (stop != null) {
            this.mining = null;
            return;
        }
        boolean cont = c.gameMode.continueDestroyBlock(this.mining, this.miningDir);
        this.miningTracker.noteContinueReturned(cont);
    }

    @Override
    public Map<String, Object> mineStatus() {
        return this.miningTracker.status();
    }

    @Override
    public Boolean windowFocused() {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null) return null;
        return Boolean.valueOf(mc.isWindowActive());
    }

    private static List<Object> widgetElements(Object screen) {
        List<Object> out = new ArrayList<Object>();
        Set<Object> seen = Collections.newSetFromMap(new IdentityHashMap<Object, Boolean>());
        collectWidgets(screen, out, seen);
        return out;
    }

    private static void collectWidgets(Object el, List<Object> out, Set<Object> seen) {
        if (el == null || !seen.add(el)) return;
        if (el instanceof net.minecraft.client.gui.widget.Widget) {
            out.add(el);
        }
        if (el instanceof net.minecraft.client.gui.INestedGuiEventHandler) {
            net.minecraft.client.gui.INestedGuiEventHandler ce =
                    (net.minecraft.client.gui.INestedGuiEventHandler) el;
            for (net.minecraft.client.gui.IGuiEventListener ch : ce.children()) {
                collectWidgets(ch, out, seen);
            }
        }
    }

    @Override
    public String widgetsJson() {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.screen == null) return "[]";
        List<Object> out = new ArrayList<Object>();
        for (Object el : widgetElements(mc.screen)) {
            if (el instanceof net.minecraft.client.gui.widget.Widget) {
                net.minecraft.client.gui.widget.Widget w =
                        (net.minecraft.client.gui.widget.Widget) el;
                Map<String, Object> m = new LinkedHashMap<String, Object>();
                m.put("type", w.getClass().getSimpleName());
                m.put("x", Integer.valueOf(w.x));
                m.put("y", Integer.valueOf(w.y));
                m.put("width", Integer.valueOf(w.getWidth()));
                m.put("height", Integer.valueOf(w.getHeight()));
                m.put("text", w.getMessage());
                m.put("active", Boolean.valueOf(w.active));
                m.put("visible", Boolean.valueOf(w.visible));
                m.put("focused", Boolean.valueOf(w.isFocused()));
                out.add(m);
            }
        }
        return Json.of(out);
    }

    @Override
    public String gameDirectory() {
        Minecraft mc = Minecraft.getInstance();
        return mc == null ? null : mc.gameDirectory.getAbsolutePath();
    }

    @Override public boolean stateMapCapable() { return true; }

    private final net.minecraft.util.math.BlockPos.Mutable probePos =
            new net.minecraft.util.math.BlockPos.Mutable();

    @Override
    public String blockAt(int x, int y, int z) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.level == null) return null;
        if (net.minecraft.world.World.isOutsideBuildHeight(y)) return null;
        if (!mc.level.hasChunk(x >> 4, z >> 4)) return null;
        net.minecraft.block.BlockState st = mc.level.getBlockState(probePos.set(x, y, z));
        return net.minecraft.util.registry.Registry.BLOCK.getKey(st.getBlock()).toString();
    }

    @Override
    public int topSolidY(int x, int z) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.level == null) return Integer.MIN_VALUE;
        if (!mc.level.hasChunk(x >> 4, z >> 4)) return Integer.MIN_VALUE;
        return mc.level.getHeight(net.minecraft.world.gen.Heightmap.Type.WORLD_SURFACE, x, z) - 1;
    }

    @Override
    public String worldEnvJson() {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.level == null) return null;
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        long day = mc.level.getDayTime();
        m.put("dayTime", Long.valueOf(day));
        m.put("timeOfDay", Long.valueOf(((day % 24000L) + 24000L) % 24000L));
        m.put("raining", Boolean.valueOf(mc.level.isRaining()));
        m.put("thundering", Boolean.valueOf(mc.level.isThundering()));
        return Json.of(m);
    }

    @Override public boolean entityScanCapable() { return true; }

    @Override
    public String nearbyEntitiesJson(double radius) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null || mc.level == null) return null;
        double r2 = radius * radius;
        ClientPlayerEntity p = mc.player;
        List<Object> out = new ArrayList<Object>();
        for (net.minecraft.entity.Entity e : mc.level.entitiesForRendering()) {
            if (e == p) continue;
            double dx = e.getX() - p.getX();
            double dy = e.getY() - p.getY();
            double dz = e.getZ() - p.getZ();
            if (dx * dx + dy * dy + dz * dz > r2) continue;
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            m.put("type", net.minecraft.util.registry.Registry.ENTITY_TYPE.getKey(e.getType()).toString());
            m.put("cls", e.getClass().getSimpleName());
            m.put("x", Double.valueOf(e.getX()));
            m.put("y", Double.valueOf(e.getY()));
            m.put("z", Double.valueOf(e.getZ()));
            out.add(m);
        }
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("count", Integer.valueOf(out.size()));
        m.put("entities", out);
        return Json.of(m);
    }

    @Override public boolean inventoryCapable() { return true; }

    @Override
    public String inventoryJson() {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null) return null;
        net.minecraft.entity.player.PlayerInventory inv = mc.player.inventory;
        if (inv == null) return null;
        int size = inv.getContainerSize();
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("size", Integer.valueOf(size));
        List<Object> slots = new ArrayList<Object>();
        for (int i = 0; i < size; i++) {
            net.minecraft.item.ItemStack s = inv.getItem(i);
            if (s == null || s.isEmpty()) continue;
            slots.add(stackJson(i, s));
        }
        m.put("slots", slots);
        int sel = inv.selected;
        m.put("selectedSlot", Integer.valueOf(sel));
        net.minecraft.item.ItemStack main = inv.getSelected();
        m.put("mainHand", (main == null || main.isEmpty()) ? null : stackJson(sel, main));
        List<Object> hotbar = new ArrayList<Object>();
        for (int i = 0; i < 9 && i < size; i++) {
            net.minecraft.item.ItemStack s = inv.getItem(i);
            hotbar.add((s == null || s.isEmpty()) ? emptyStackJson(i) : stackJson(i, s));
        }
        m.put("hotbar", hotbar);
        m.put("idKind", "registryName");
        return Json.of(m);
    }

    private static Map<String, Object> stackJson(int slot, net.minecraft.item.ItemStack s) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("slot", Integer.valueOf(slot));
        m.put("empty", Boolean.FALSE);
        m.put("itemId", net.minecraft.util.registry.Registry.ITEM.getKey(s.getItem()).toString());
        m.put("idKind", "registryName");
        m.put("count", Integer.valueOf(s.getCount()));
        return m;
    }

    private static Map<String, Object> emptyStackJson(int slot) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("slot", Integer.valueOf(slot));
        m.put("empty", Boolean.TRUE);
        return m;
    }

    @Override public boolean guiActionCapable() { return true; }

    private static String menuTypeOf(net.minecraft.inventory.container.Container menu) {
        try {
            return net.minecraft.util.registry.Registry.MENU.getKey(menu.getType()).toString();
        } catch (Throwable t) {
            return null;
        }
    }

    private static net.minecraft.inventory.container.Container openMenu(Minecraft mc) {
        if (mc == null || mc.player == null || mc.screen == null) return null;
        if (!(mc.screen instanceof net.minecraft.client.gui.screen.inventory.ContainerScreen)) return null;
        return ((net.minecraft.client.gui.screen.inventory.ContainerScreen<?>) mc.screen).getMenu();
    }

    @Override
    public String slotsJson() {
        Minecraft mc = Minecraft.getInstance();
        net.minecraft.inventory.container.Container menu = openMenu(mc);
        if (menu == null) return null;
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("screen", mc.screen.getClass().getSimpleName());
        m.put("menuType", menuTypeOf(menu));
        m.put("containerId", Integer.valueOf(menu.containerId));
        List<Object> slots = new ArrayList<Object>();
        for (int i = 0; i < menu.slots.size(); i++) {
            net.minecraft.inventory.container.Slot s = menu.slots.get(i);
            Map<String, Object> e = new LinkedHashMap<String, Object>();
            e.put("index", Integer.valueOf(i));
            e.put("x", Integer.valueOf(s.x));
            e.put("y", Integer.valueOf(s.y));
            net.minecraft.item.ItemStack st = s.getItem();
            if (st == null || st.isEmpty()) {
                e.put("empty", Boolean.TRUE);
            } else {
                e.put("empty", Boolean.FALSE);
                e.put("itemId", net.minecraft.util.registry.Registry.ITEM.getKey(st.getItem()).toString());
                e.put("count", Integer.valueOf(st.getCount()));
            }
            slots.add(e);
        }
        m.put("slots", slots);
        return Json.of(m);
    }

    @Override
    public GuiResult clickSlot(int slot, int button, boolean shift) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null || mc.gameMode == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家 / gameMode 不可用");
        }
        net.minecraft.inventory.container.Container menu = openMenu(mc);
        if (menu == null) {
            return GuiResult.fail(GuiResult.NO_SCREEN_OPEN,
                    "当前没有打开的容器界面（screen=" + screenName() + "）⇒ 没有槽位可点");
        }
        if (slot < 0 || slot >= menu.slots.size()) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE,
                    "slot=" + slot + " 越界（本档 slotCount=" + menu.slots.size() + "）");
        }
        net.minecraft.inventory.container.ClickType type = shift
                ? net.minecraft.inventory.container.ClickType.QUICK_MOVE
                : net.minecraft.inventory.container.ClickType.PICKUP;
        try {
            mc.gameMode.handleInventoryMouseClick(menu.containerId, slot, button, type, mc.player);
        } catch (Throwable t) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE, "handleInventoryMouseClick 抛异常：" + t);
        }
        Map<String, Object> d = new LinkedHashMap<String, Object>();
        d.put("containerId", Integer.valueOf(menu.containerId));
        d.put("slotCount", Integer.valueOf(menu.slots.size()));
        d.put("screen", mc.screen.getClass().getSimpleName());
        d.put("menuType", menuTypeOf(menu));
        return GuiResult.ok(d);
    }

    @Override
    public GuiResult clickWidget(int index) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.screen == null) {
            return GuiResult.fail(GuiResult.NO_SCREEN_OPEN, "当前没有打开任何界面 ⇒ 没有控件可点");
        }
        List<Object> els = widgetElements(mc.screen);
        if (index < 0 || index >= els.size()) {
            return GuiResult.fail(GuiResult.WIDGET_OUT_OF_RANGE,
                    "index=" + index + " 越界（当前界面控件数=" + els.size() + "）");
        }
        Object el = els.get(index);
        if (!(el instanceof net.minecraft.client.gui.widget.Widget)) {
            return GuiResult.fail(GuiResult.WIDGET_NOT_CLICKABLE,
                    "这一项不是可点控件：" + (el == null ? "null" : el.getClass().getSimpleName()));
        }
        net.minecraft.client.gui.widget.Widget w =
                (net.minecraft.client.gui.widget.Widget) el;
        Map<String, Object> d = new LinkedHashMap<String, Object>();
        d.put("type", w.getClass().getSimpleName());
        d.put("text", w.getMessage());
        d.put("x", Integer.valueOf(w.x));
        d.put("y", Integer.valueOf(w.y));
        d.put("width", Integer.valueOf(w.getWidth()));
        d.put("height", Integer.valueOf(w.getHeight()));
        if (!w.visible || !w.active) {
            return GuiResult.fail(GuiResult.WIDGET_NOT_CLICKABLE,
                    "该控件不可点（visible=" + w.visible + " active=" + w.active + "）：" + w.getMessage(), d);
        }
        double cx = w.x + w.getWidth() / 2.0;
        double cy = w.y + w.getHeight() / 2.0;
        d.put("centerX", Double.valueOf(cx));
        d.put("centerY", Double.valueOf(cy));
        d.put("clickPath", "Screen.mouseClicked(cx, cy, 0)");
        boolean accepted;
        try {
            accepted = mc.screen.mouseClicked(cx, cy, 0);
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

    private static void aimAt(Minecraft mc, double tx, double ty, double tz) {
        double dx = tx - mc.player.getX();
        double dy = ty - mc.player.getEyeY();
        double dz = tz - mc.player.getZ();
        double horiz = Math.sqrt(dx * dx + dz * dz);
        mc.player.yRot = (float) Math.toDegrees(Math.atan2(-dx, dz));
        mc.player.xRot = (float) -Math.toDegrees(Math.atan2(dy, horiz));
    }

    private static double reachOf(Minecraft mc) {
        return mc.player.isCreative() ? 5.0D : 4.5D;
    }

    private static String round2(double v) {
        return String.valueOf(Math.round(v * 100.0) / 100.0);
    }

    @Override
    public GuiResult useOn(double x, double y, double z) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null || mc.level == null || mc.gameMode == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家/世界（或 gameMode 不可用）");
        }
        net.minecraft.util.math.BlockPos pos = new net.minecraft.util.math.BlockPos(
                (int) Math.floor(x), (int) Math.floor(y), (int) Math.floor(z));
        if (!mc.level.hasChunk(pos.getX() >> 4, pos.getZ() >> 4)) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "目标区块未加载：" + pos.toShortString() + " ⇒ 不假装点到了");
        }
        net.minecraft.util.math.Vec3d eye = mc.player.getEyePosition(1.0F);
        net.minecraft.util.math.Vec3d center = new net.minecraft.util.math.Vec3d(
                pos.getX() + 0.5, pos.getY() + 0.5, pos.getZ() + 0.5);
        double dist = eye.distanceTo(center);
        double reach = reachOf(mc);
        if (dist > reach + 0.5D) {
            return GuiResult.fail(GuiResult.TARGET_TOO_FAR,
                    "够不着：" + pos.toShortString() + " 距眼睛 " + round2(dist) + " > 触及 " + reach);
        }
        double ox = eye.x - center.x, oy = eye.y - center.y, oz = eye.z - center.z;
        double ax = Math.abs(ox), ay = Math.abs(oy), az = Math.abs(oz);
        net.minecraft.util.Direction side;
        double hx = center.x, hy = center.y, hz = center.z;
        if (ax >= ay && ax >= az) {
            side = ox >= 0 ? net.minecraft.util.Direction.EAST : net.minecraft.util.Direction.WEST;
            hx += ox >= 0 ? 0.5D : -0.5D;
        } else if (ay >= az) {
            side = oy >= 0 ? net.minecraft.util.Direction.UP : net.minecraft.util.Direction.DOWN;
            hy += oy >= 0 ? 0.5D : -0.5D;
        } else {
            side = oz >= 0 ? net.minecraft.util.Direction.SOUTH : net.minecraft.util.Direction.NORTH;
            hz += oz >= 0 ? 0.5D : -0.5D;
        }
        aimAt(mc, center.x, center.y, center.z);
        net.minecraft.util.math.BlockRayTraceResult bhr = new net.minecraft.util.math.BlockRayTraceResult(
                new net.minecraft.util.math.Vec3d(hx, hy, hz), side, pos, false);
        net.minecraft.util.ActionResultType res;
        try {
            res = mc.gameMode.useItemOn(mc.player, mc.level, net.minecraft.util.Hand.MAIN_HAND, bhr);
        } catch (Throwable t) {
            return GuiResult.fail(GuiResult.USE_FAILED, "交互通路抛异常：" + t);
        }
        Map<String, Object> d = new LinkedHashMap<String, Object>();
        d.put("target", pos.toShortString());
        d.put("side", side.name());
        d.put("distance", Double.valueOf(Math.round(dist * 100.0) / 100.0));
        d.put("hit", round2(hx) + "," + round2(hy) + "," + round2(hz));
        d.put("result", String.valueOf(res));
        d.put("screen", screenName());
        if (res == null || !res.consumesAction()) {
            return GuiResult.fail(GuiResult.USE_FAILED,
                    "游戏没受理这次右键（ActionResultType 不是 consumesAction）：" + pos.toShortString(), d);
        }
        return GuiResult.ok(d);
    }

    @Override
    public GuiResult placeBlock(double x, double y, double z) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null || mc.level == null || mc.gameMode == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家/世界（或 gameMode 不可用）");
        }
        net.minecraft.item.ItemStack held = mc.player.getMainHandItem();
        if (held == null || held.isEmpty()) {
            return GuiResult.fail(GuiResult.NO_ITEM_IN_HAND,
                    "主手上没有东西 ⇒ 放不了方块（先把方块选到快捷栏主手）");
        }
        net.minecraft.util.math.BlockPos target = new net.minecraft.util.math.BlockPos(
                (int) Math.floor(x), (int) Math.floor(y), (int) Math.floor(z));
        if (!mc.level.hasChunk(target.getX() >> 4, target.getZ() >> 4)) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "目标区块未加载：" + target.toShortString());
        }
        net.minecraft.block.BlockState cur = mc.level.getBlockState(target);
        if (!cur.getMaterial().isReplaceable()) {
            return GuiResult.fail(GuiResult.TARGET_NOT_PLACEABLE,
                    "目标位置已被不可替换的方块占住（"
                            + net.minecraft.util.registry.Registry.BLOCK.getKey(cur.getBlock())
                            + "）：" + target.toShortString());
        }
        net.minecraft.util.Direction side = null;
        net.minecraft.util.math.BlockPos support = null;
        for (net.minecraft.util.Direction dir : net.minecraft.util.Direction.values()) {
            net.minecraft.util.math.BlockPos nb = target.relative(dir);
            if (nb.equals(target)) continue;
            if (!mc.level.hasChunk(nb.getX() >> 4, nb.getZ() >> 4)) continue;
            if (mc.level.getBlockState(nb).getMaterial().isReplaceable()) continue;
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
        double dx = hx - mc.player.getX(), dy = hy - mc.player.getEyeY(), dz = hz - mc.player.getZ();
        double dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        double reach = reachOf(mc);
        if (dist > reach + 0.5D) {
            return GuiResult.fail(GuiResult.TARGET_TOO_FAR,
                    "够不着：" + target.toShortString() + " 距眼睛 " + round2(dist) + " > 触及 " + reach);
        }
        aimAt(mc, hx, hy, hz);
        net.minecraft.util.math.BlockRayTraceResult bhr = new net.minecraft.util.math.BlockRayTraceResult(
                new net.minecraft.util.math.Vec3d(hx, hy, hz), side, support, false);
        net.minecraft.util.ActionResultType res;
        try {
            res = mc.gameMode.useItemOn(mc.player, mc.level, net.minecraft.util.Hand.MAIN_HAND, bhr);
        } catch (Throwable t) {
            return GuiResult.fail(GuiResult.PLACE_FAILED, "放置通路抛异常：" + t);
        }
        Map<String, Object> d = new LinkedHashMap<String, Object>();
        d.put("support", support.toShortString());
        d.put("side", side.name());
        d.put("held", net.minecraft.util.registry.Registry.ITEM.getKey(held.getItem()).toString());
        d.put("heldCount", Integer.valueOf(held.getCount()));
        d.put("distance", Double.valueOf(Math.round(dist * 100.0) / 100.0));
        d.put("result", String.valueOf(res));
        if (res == null || !res.consumesAction()) {
            return GuiResult.fail(GuiResult.PLACE_FAILED,
                    "放置没被游戏受理（ActionResultType 不是 consumesAction）：" + target.toShortString(), d);
        }
        d.put("placed", target.toShortString());
        return GuiResult.ok(d);
    }

    @Override
    public GuiResult selectSlot(int slot) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家 ⇒ 切不了选中槽");
        }
        net.minecraft.entity.player.PlayerInventory inv = mc.player.inventory;
        if (inv == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有物品栏 ⇒ 切不了选中槽");
        }
        if (slot < 0 || slot > 8) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE, "slot=" + slot + " 越界（快捷栏 0..8）");
        }
        int prev = inv.selected;
        inv.selected = slot;
        int now = inv.selected;
        net.minecraft.item.ItemStack main = inv.getSelected();
        Map<String, Object> d = new LinkedHashMap<String, Object>();
        d.put("previousSlot", Integer.valueOf(prev));
        d.put("selectedSlot", Integer.valueOf(now));
        d.put("mainHand", (main == null || main.isEmpty()) ? null : stackJson(now, main));
        d.put("previousChanged", Boolean.valueOf(prev != now));
        d.put("note", "走本档 PlayerInventory.selected 公开字段；selectedSlot 是切换后复读的值");
        return GuiResult.ok(d);
    }

    @Override public boolean slotSyncCapable() { return true; }

    @Override
    public GuiResult setSelectedSlotSynced(int slot) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家 ⇒ 切不了选中槽");
        }
        net.minecraft.entity.player.PlayerInventory inv = mc.player.inventory;
        if (inv == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有物品栏 ⇒ 切不了选中槽");
        }
        if (slot < 0 || slot > 8) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE, "slot=" + slot + " 越界（快捷栏 0..8）");
        }
        int prev = inv.selected;
        inv.selected = slot;
        int now = inv.selected;
        net.minecraft.item.ItemStack main = inv.getSelected();
        Map<String, Object> d = new LinkedHashMap<String, Object>();
        d.put("previousSlot", Integer.valueOf(prev));
        d.put("selectedSlot", Integer.valueOf(now));
        d.put("mainHand", (main == null || main.isEmpty()) ? null : stackJson(now, main));
        d.put("previousChanged", Boolean.valueOf(prev != now));
        d.put("syncRoute", "CHeldItemChangePacket -> ClientPlayNetHandler.send(IPacket)");

        net.minecraft.client.network.play.ClientPlayNetHandler conn = mc.getConnection();
        if (conn == null) {
            d.put("packetSent", Boolean.FALSE);
            d.put("packetClass", null);
            d.put("packetSendError", "mc.getConnection() == null（还没进世界 / 单人菜单）");
            return GuiResult.ok(d);
        }
        try {
            conn.send(new net.minecraft.network.play.client.CHeldItemChangePacket(now));
            d.put("packetSent", Boolean.TRUE);
            d.put("packetClass", "CHeldItemChangePacket");
            d.put("packetSlot", Integer.valueOf(now));
        } catch (Throwable t) {
            d.put("packetSent", Boolean.FALSE);
            d.put("packetClass", "CHeldItemChangePacket");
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
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null || mc.options == null) return false;
        if (mc.screen != null) { walkStop(); return false; }
        ClientPlayerEntity p = mc.player;
        boolean[] want = {
            forward > 0.05f,
            forward < -0.05f,
            strafe > 0.05f,
            strafe < -0.05f,
            jump
        };
        net.minecraft.client.settings.KeyBinding[] keys = {
            mc.options.keyUp,
            mc.options.keyDown,
            mc.options.keyLeft,
            mc.options.keyRight,
            mc.options.keyJump
        };
        for (int i = 0; i < keys.length; i++) {
            if (keys[i] == null) continue;
            if (want[i]) {
                keys[i].setDown(true);
                walkHeld[i] = true;
            } else if (walkHeld[i]) {
                keys[i].setDown(false);
                walkHeld[i] = false;
            }
        }
        if (!Float.isNaN(yaw)) {
            p.yRot = yaw;
        }
        return true;
    }

    @Override
    public void walkStop() {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.options == null) {
            Arrays.fill(walkHeld, false);
            return;
        }
        net.minecraft.client.settings.KeyBinding[] keys = {
            mc.options.keyUp,
            mc.options.keyDown,
            mc.options.keyLeft,
            mc.options.keyRight,
            mc.options.keyJump
        };
        for (int i = 0; i < keys.length; i++) {
            if (walkHeld[i] && keys[i] != null) {
                keys[i].setDown(false);
            }
            walkHeld[i] = false;
        }
    }

    @Override
    public Boolean playerOnGround() {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null) return null;
        return Boolean.valueOf(mc.player.onGround);
    }

    @Override
    public GuiResult dropItem(int slot, int count, boolean all) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null || mc.gameMode == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家 / gameMode 不可用");
        }
        net.minecraft.entity.player.PlayerInventory inv = mc.player.inventory;
        if (inv == null) return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有物品栏");
        int size = inv.getContainerSize();
        if (slot < 0) slot = inv.selected;
        if (slot < 0 || slot >= size) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE,
                    "slot=" + slot + " 越界（本档物品栏 size=" + size + "）");
        }
        net.minecraft.inventory.container.Container menu = mc.player.containerMenu;
        if (menu == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有可用的物品栏菜单（player.containerMenu=null）");
        }
        int menuSlot = -1;
        for (int i = 0; i < menu.slots.size(); i++) {
            net.minecraft.inventory.container.Slot s = menu.slots.get(i);
            if (s.container == inv && s.getSlotIndex() == slot) { menuSlot = i; break; }
        }
        if (menuSlot < 0) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE,
                    "slot=" + slot + " 在当前菜单里找不到对应的格子（开着容器时 armour/offhand 不在该菜单）");
        }
        net.minecraft.item.ItemStack before = menu.slots.get(menuSlot).getItem();
        Map<String, Object> d = new LinkedHashMap<String, Object>();
        d.put("slot", Integer.valueOf(slot));
        d.put("menuSlot", Integer.valueOf(menuSlot));
        d.put("containerId", Integer.valueOf(menu.containerId));
        d.put("menuSource", "player.containerMenu");
        if (before == null || before.isEmpty()) {
            d.put("count", Integer.valueOf(0));
            d.put("empty", Boolean.TRUE);
            d.put("remaining", Integer.valueOf(0));
            d.put("id", null);
            d.put("droppedId", null);
            d.put("note", "该格本来就是空的 ⇒ 没丢任何东西");
            return GuiResult.ok(d);
        }
        String droppedId = net.minecraft.util.registry.Registry.ITEM.getKey(before.getItem()).toString();
        int stackCount = before.getCount();
        int beforeCount = stackCount;
        int want = (all || count < 0) ? stackCount : Math.min(count, stackCount);
        boolean whole = want >= stackCount;
        int button = whole ? 1 : 0;
        try {
            if (whole) {
                mc.gameMode.handleInventoryMouseClick(menu.containerId, menuSlot, button,
                        net.minecraft.inventory.container.ClickType.THROW, mc.player);
            } else {
                for (int k = 0; k < want; k++) {
                    mc.gameMode.handleInventoryMouseClick(menu.containerId, menuSlot, 0,
                            net.minecraft.inventory.container.ClickType.THROW, mc.player);
                }
            }
        } catch (Throwable t) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE, "THROW 点击抛异常：" + t);
        }
        net.minecraft.item.ItemStack after = menu.slots.get(menuSlot).getItem();
        int afterCount = (after == null || after.isEmpty()) ? 0 : after.getCount();
        boolean empty = after == null || after.isEmpty();
        int delta = beforeCount - afterCount;
        d.put("before", Integer.valueOf(beforeCount));
        d.put("after", Integer.valueOf(afterCount));
        d.put("dropped", Integer.valueOf(delta));
        d.put("count", Integer.valueOf(want));
        d.put("empty", Boolean.valueOf(empty));
        d.put("remaining", Integer.valueOf(empty ? 0 : after.getCount()));
        d.put("id", empty ? null
                : net.minecraft.util.registry.Registry.ITEM.getKey(after.getItem()).toString());
        d.put("droppedId", droppedId);
        d.put("idKind", "registryName");
        d.put("button", Integer.valueOf(button));
        d.put("note", whole
                ? "THROW button=1（原版丢整叠）"
                : (want == 1 ? "THROW button=0（原版丢一个）"
                        : "THROW button=0 连点 " + want + " 次"));
        if (want > 0 && delta <= 0) {
            return GuiResult.fail(GuiResult.DROP_ITEM_NOT_APPLIED,
                    "这一击没落地：请求丢 " + want + " 个，但点击后该格仍是 " + beforeCount + " 个", d);
        }
        if (want > 0 && delta < want) {
            d.put("count", Integer.valueOf(delta));
            d.put("requestedCount", Integer.valueOf(want));
            d.put("partial", Boolean.TRUE);
            d.put("note", "部分落地：请求丢 " + want + " 个，实际只少了 " + delta + " 个");
        }
        return GuiResult.ok(d);
    }

    @Override
    public String playerMetaJson() {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null) return null;
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        String gm = null;
        if (mc.gameMode != null && mc.gameMode.getPlayerMode() != null) {
            gm = mc.gameMode.getPlayerMode().getName();
        }
        m.put("gameMode", gm);
        m.put("flying", Boolean.valueOf(mc.player.abilities.flying));
        m.put("canFly", Boolean.valueOf(mc.player.abilities.mayfly));
        Boolean cheats = null;
        if (mc.hasSingleplayerServer()) {
            net.minecraft.server.MinecraftServer s = mc.getSingleplayerServer();
            if (s != null) {
                net.minecraft.world.server.ServerWorld sw =
                        s.getLevel(net.minecraft.world.dimension.DimensionType.OVERWORLD);
                if (sw != null && sw.getLevelData() != null) {
                    cheats = Boolean.valueOf(sw.getLevelData().getAllowCommands());
                }
            }
        }
        m.put("cheats", cheats);
        m.put("note", "gameMode=PlayerController#getPlayerMode; abilities=flying/mayfly; cheats=WorldInfo#getAllowCommands");
        return Json.of(m);
    }
}
