package com.bandd.playtest.fabric26;

import com.bandd.playtest.core.CommandResult;
import com.bandd.playtest.core.GameBridge;
import com.bandd.playtest.core.GuiResult;
import com.bandd.playtest.core.Json;
import com.bandd.playtest.core.MiningTracker;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.Screenshot;
import net.minecraft.client.gui.components.AbstractWidget;
import net.minecraft.client.gui.components.events.ContainerEventHandler;
import net.minecraft.client.gui.components.events.GuiEventListener;
import net.minecraft.client.gui.screens.ConnectScreen;
import net.minecraft.client.gui.screens.LevelLoadingScreen;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.gui.screens.inventory.AbstractContainerScreen;
import net.minecraft.client.input.MouseButtonEvent;
import net.minecraft.client.input.MouseButtonInfo;
import net.minecraft.client.multiplayer.ClientPacketListener;
import net.minecraft.client.multiplayer.ClientSuggestionProvider;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.client.server.IntegratedServer;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.network.protocol.game.ServerboundSetCarriedItemPacket;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.InteractionHand;
import net.minecraft.world.InteractionResult;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.player.Inventory;
import net.minecraft.world.inventory.AbstractContainerMenu;
import net.minecraft.world.inventory.ContainerInput;
import net.minecraft.world.inventory.Slot;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.ClipContext;
import net.minecraft.world.level.GameType;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.HitResult;
import net.minecraft.world.phys.Vec3;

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
 * fabric 26.2 适配层（去混淆 / Mojmap）。
 *
 * **名字来源（逐条 javap 实测）**：
 *   F:\MOD_TEST\caches\fabric-loom\minecraftMaven\net\minecraft\minecraft-merged-deobf\26.2\minecraft-merged-deobf-26.2.jar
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

    private final BlockPos.MutableBlockPos probePos = new BlockPos.MutableBlockPos();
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
    public String mcVersion() { return "26.2"; }

    @Override
    public boolean ready() {
        Minecraft c = Minecraft.getInstance();
        return c != null && c.player != null && c.level != null;
    }

    /**
     * 本机客户端当前阶段。
     * 注：26.2 Minecraft 无 screen 字段（javap 实测）⇒ 当前界面取 c.gui.screen()。
     */
    @Override
    public String clientPhase() {
        Minecraft c = Minecraft.getInstance();
        if (c == null) return null;
        if (c.level != null) {
            return c.hasSingleplayerServer() ? "singleplayer" : "multiplayer";
        }
        Screen s = c.gui.screen();
        if (s instanceof ConnectScreen || s instanceof LevelLoadingScreen) {
            return "connecting";
        }
        return "menu";
    }

    @Override
    public int lanPort() {
        Minecraft c = Minecraft.getInstance();
        if (c == null || !c.hasSingleplayerServer()) return 0;
        IntegratedServer server = c.getSingleplayerServer();
        if (server == null || !server.isPublished()) return 0;
        int p = server.getPort();
        return p > 0 ? p : 0;
    }

    @Override
    public void tick() {
        Minecraft c = Minecraft.getInstance();
        if (this.miningPos == null || c == null || c.level == null || c.gameMode == null) return;
        boolean air;
        try {
            air = c.level.getBlockState(this.miningPos).isAir();
        } catch (Throwable t) {
            air = false;
        }
        String stop = this.miningTracker.beginTick(air, nowMs());
        if (stop != null) {
            this.miningPos = null;
            return;
        }
        boolean cont = c.gameMode.continueDestroyBlock(this.miningPos, this.miningSide);
        this.miningTracker.noteContinueReturned(cont);
    }

    @Override
    public Map<String, Object> mineStatus() {
        return this.miningTracker.status();
    }

    @Override
    public Boolean windowFocused() {
        Minecraft c = Minecraft.getInstance();
        if (c == null) return null;
        return Boolean.valueOf(c.isWindowActive());
    }

    /**
     * 关掉当前界面。
     * [T41] 容器界面或 {@code containerMenu != inventoryMenu} 时走 {@code c.player.closeContainer()}，
     * 防止只清客户端界面导致服务端残留旧容器 containerId。
     */
    @Override
    public boolean closeScreen() {
        Minecraft c = Minecraft.getInstance();
        if (c == null) return false;
        Screen cur = c.gui.screen();
        boolean hasContainer = c.player != null
                && (c.player.containerMenu != c.player.inventoryMenu
                        || cur instanceof AbstractContainerScreen);
        if (hasContainer) {
            c.player.closeContainer();
            return true;
        }
        if (cur == null) return true;
        c.gui.setScreen(null);
        return true;
    }

    @Override
    public String mineLookingAt() {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.player == null || c.level == null || c.gameMode == null) return null;
        Vec3 eye = c.player.getEyePosition(1.0F);
        double reach = c.player.isCreative() ? 5.0D : 4.5D;
        Vec3 end = eye.add(c.player.getViewVector(1.0F).scale(reach));
        BlockHitResult bhr = c.level.clip(new ClipContext(
                eye, end, ClipContext.Block.OUTLINE, ClipContext.Fluid.NONE, c.player));
        if (bhr == null || bhr.getType() != HitResult.Type.BLOCK) {
            if (c.hitResult instanceof BlockHitResult hb && hb.getType() == HitResult.Type.BLOCK) {
                bhr = hb;
            } else {
                return null;
            }
        }
        BlockPos pos = bhr.getBlockPos();
        Direction side = bhr.getDirection();
        if (!pos.equals(this.miningPos)) {
            if (!c.gameMode.startDestroyBlock(pos, side)) {
                this.miningPos = null;
                this.miningTracker.clear();
                return null;
            }
            this.miningPos = pos;
            this.miningSide = side;
            String blockId = null;
            try {
                blockId = BuiltInRegistries.BLOCK.getKey(c.level.getBlockState(pos).getBlock()).toString();
            } catch (Throwable ignored) {
                blockId = null;
            }
            this.miningTracker.aim(pos.getX(), pos.getY(), pos.getZ(), blockId, nowMs());
        }
        return pos.getX() + "," + pos.getY() + "," + pos.getZ();
    }

    @Override
    public List<String> supportedKeys() { return KEYS; }

    private static KeyMapping km(String key) {
        Minecraft c = Minecraft.getInstance();
        if (c == null) return null;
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
        KeyMapping k = km(key);
        return k != null && k.isDown();
    }

    @Override
    public void setPressed(String key, boolean down) {
        KeyMapping k = km(key);
        if (k == null) return;
        // ⚠ 26.2 KeyMapping 无 getKey()/saveString()（javap 实测）⇒ 只能用 getDefaultKey()。
        if (down) KeyMapping.click(k.getDefaultKey());
        k.setDown(down);
        if (!down) syncWalkHeldReleased(key);
    }

    @Override
    public String playerStateJson() {
        Minecraft c = Minecraft.getInstance();
        Map<String, Object> m = new LinkedHashMap<>();
        if (c == null || c.player == null) {
            m.put("present", Boolean.FALSE);
            return Json.of(m);
        }
        LocalPlayer p = c.player;
        m.put("present", Boolean.TRUE);
        m.put("name", p.getName().getString());
        m.put("x", p.getX());
        m.put("y", p.getY());
        m.put("z", p.getZ());
        m.put("health", p.getHealth());
        m.put("onGround", p.onGround());
        m.put("yaw", p.getYRot());
        m.put("pitch", p.getXRot());
        m.put("dimension", c.level == null ? null : c.level.dimension().identifier().toString());
        m.put("screen", screenName());
        return Json.of(m);
    }

    @Override
    public String screenName() {
        Minecraft c = Minecraft.getInstance();
        if (c == null) return null;
        Screen s = c.gui.screen();
        return s == null ? null : s.getClass().getSimpleName();
    }

    @Override
    public String screenshotPath() {
        Minecraft c = Minecraft.getInstance();
        if (c == null) return null;
        try {
            // javap 实测 26.2：Screenshot.grab(Minecraft, boolean)
            Screenshot.grab(c, false);
        } catch (Throwable t) {
            return null;
        }
        File dir = new File(c.gameDirectory, "screenshots");
        return dir.getAbsolutePath();
    }

    @Override
    public void openWorld(String worldName) {
        Minecraft c = Minecraft.getInstance();
        if (c == null) return;
        c.createWorldOpenFlows().openWorld(worldName, () -> { });
    }

    // ================= 化身（第二个角色）=================

    @Override public String giveBot(String item, int count) { return null; }
    @Override public void joinServer(String address) { }
    @Override public boolean setServerAuth(boolean online) { return false; }

    @Override
    public boolean look(double yaw, double pitch) {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.player == null) return false;
        c.player.setYRot((float) yaw);
        c.player.setXRot((float) pitch);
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
        if (Minecraft.getInstance() == null) return null;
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
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.getConnection() == null) return;
        String cmd = command.startsWith("/") ? command.substring(1) : command;
        c.getConnection().sendCommand(cmd);
    }

    // ================= ① 命令真回执（chat_command）=================

    @Override
    public CommandResult runCommand(String command) {
        Minecraft c = Minecraft.getInstance();
        String cmd = command.startsWith("/") ? command.substring(1) : command;
        if (c == null || c.getConnection() == null) {
            chatCommand(command);
            return new CommandResult(false, null, "客户端未连接：无命令派发器，无法给出解析回执", null);
        }
        ClientPacketListener h = c.getConnection();
        com.mojang.brigadier.CommandDispatcher<ClientSuggestionProvider> d = h.getCommands();
        com.mojang.brigadier.ParseResults<ClientSuggestionProvider> pr = d.parse(cmd, h.getSuggestionsProvider());
        if (!parsedOk(pr)) return new CommandResult(false, null, firstError(pr), cursorOf(pr));

        IntegratedServer server = c.getSingleplayerServer();
        if (server != null) {
            CommandSourceStack src = commandSource(server);
            com.mojang.brigadier.CommandDispatcher<CommandSourceStack> sd = server.getCommands().getDispatcher();
            com.mojang.brigadier.ParseResults<CommandSourceStack> spr = sd.parse(cmd, src);
            if (!parsedOk(spr)) return new CommandResult(false, null, firstError(spr), cursorOf(spr));
            try {
                int r = sd.execute(spr);
                return new CommandResult(true, String.valueOf(r), null, null);
            } catch (Throwable t) {
                return new CommandResult(true, null, msgOf(t), cursorOf(t));
            }
        }
        try { d.execute(pr); } catch (Throwable ignored) { }
        h.sendCommand(cmd);
        return new CommandResult(true, null, null, null);
    }

    private static CommandSourceStack commandSource(IntegratedServer server) {
        for (ServerPlayer p : server.getPlayerList().getPlayers()) {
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
        if (el instanceof AbstractWidget) {
            out.add(el);
        }
        if (el instanceof ContainerEventHandler ceh) {
            for (GuiEventListener ch : ceh.children()) collectWidgets(ch, out, seen);
        }
    }

    @Override
    public String widgetsJson() {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.gui.screen() == null) return "[]";
        List<Object> out = new ArrayList<>();
        for (Object el : widgetElements(c.gui.screen())) {
            if (el instanceof AbstractWidget w) {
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
        Minecraft c = Minecraft.getInstance();
        return c == null ? null : c.gameDirectory.getAbsolutePath();
    }

    // ================= ④ 状态器取值面（query_state / query_map）=================

    @Override
    public boolean stateMapCapable() { return true; }

    @Override
    public String blockAt(int x, int y, int z) {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.level == null) return null;
        if (c.level.isOutsideBuildHeight(y)) return null;
        if (!c.level.hasChunk(x >> 4, z >> 4)) return null;
        BlockState st = c.level.getBlockState(probePos.set(x, y, z));
        return BuiltInRegistries.BLOCK.getKey(st.getBlock()).toString();
    }

    @Override
    public int topSolidY(int x, int z) {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.level == null) return Integer.MIN_VALUE;
        if (!c.level.hasChunk(x >> 4, z >> 4)) return Integer.MIN_VALUE;
        return c.level.getHeight(Heightmap.Types.WORLD_SURFACE, x, z) - 1;
    }

    @Override
    public String worldEnvJson() {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.level == null) return null;
        long dayTime = c.level.getDefaultClockTime();
        long timeOfDay = ((dayTime % 24000L) + 24000L) % 24000L;
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("timeOfDay", timeOfDay);
        m.put("dayTime", dayTime);
        m.put("raining", c.level.isRaining());
        m.put("thundering", c.level.isThundering());
        return Json.of(m);
    }

    // ================= ⑤ 实体扫描面（entities 叠加层）=================

    @Override
    public boolean entityScanCapable() { return true; }

    @Override
    public String nearbyEntitiesJson(double radius) {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.player == null || c.level == null) return null;
        double r2 = radius * radius;
        LocalPlayer p = c.player;
        List<Object> out = new ArrayList<>();
        for (Entity e : c.level.entitiesForRendering()) {
            if (e == p) continue;
            double dx = e.getX() - p.getX();
            double dy = e.getY() - p.getY();
            double dz = e.getZ() - p.getZ();
            if (dx * dx + dy * dy + dz * dz > r2) continue;
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("type", BuiltInRegistries.ENTITY_TYPE.getKey(e.getType()).toString());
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
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.player == null) return null;
        Inventory inv = c.player.getInventory();
        if (inv == null) return null;
        int size = inv.getContainerSize();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("size", size);
        List<Object> slots = new ArrayList<>();
        for (int i = 0; i < size; i++) {
            ItemStack s = inv.getItem(i);
            if (s == null || s.isEmpty()) continue;
            slots.add(stackJson(i, s));
        }
        m.put("slots", slots);
        int sel = inv.getSelectedSlot();
        m.put("selectedSlot", sel);
        ItemStack main = inv.getSelectedItem();
        m.put("mainHand", (main == null || main.isEmpty()) ? null : stackJson(sel, main));
        List<Object> hotbar = new ArrayList<>();
        for (int i = 0; i < 9 && i < size; i++) {
            ItemStack s = inv.getItem(i);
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
        m.put("itemId", BuiltInRegistries.ITEM.getKey(s.getItem()).toString());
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

    private static String menuTypeOf(AbstractContainerMenu sh) {
        try {
            return BuiltInRegistries.MENU.getKey(sh.getType()).toString();
        } catch (Throwable t) {
            return null;
        }
    }

    @Override
    public String slotsJson() {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.player == null) return null;
        Screen cur = c.gui.screen();
        if (!(cur instanceof AbstractContainerScreen<?> hs)) return null;
        AbstractContainerMenu sh = hs.getMenu();
        if (sh == null) return null;
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("screen", cur.getClass().getSimpleName());
        m.put("menuType", menuTypeOf(sh));
        m.put("containerId", sh.containerId);
        List<Object> slots = new ArrayList<>();
        for (int i = 0; i < sh.slots.size(); i++) {
            Slot s = sh.slots.get(i);
            Map<String, Object> e = new LinkedHashMap<>();
            e.put("index", i);
            e.put("x", s.x);
            e.put("y", s.y);
            ItemStack st = s.getItem();
            if (st == null || st.isEmpty()) {
                e.put("empty", Boolean.TRUE);
            } else {
                e.put("empty", Boolean.FALSE);
                e.put("itemId", BuiltInRegistries.ITEM.getKey(st.getItem()).toString());
                e.put("count", st.getCount());
            }
            slots.add(e);
        }
        m.put("slots", slots);
        return Json.of(m);
    }

    private static AbstractContainerMenu openMenu(Minecraft c) {
        if (c == null || c.player == null) return null;
        Screen cur = c.gui.screen();
        if (!(cur instanceof AbstractContainerScreen<?> hs)) return null;
        return hs.getMenu();
    }

    @Override
    public GuiResult clickSlot(int slot, int button, boolean shift) {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.player == null || c.gameMode == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家 / 交互管理器不可用");
        }
        AbstractContainerMenu sh = openMenu(c);
        if (sh == null) {
            return GuiResult.fail(GuiResult.NO_SCREEN_OPEN,
                    "当前没有打开的容器界面（screen=" + screenName() + "）⇒ 没有槽位可点");
        }
        if (slot < 0 || slot >= sh.slots.size()) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE,
                    "slot=" + slot + " 越界（本档 slotCount=" + sh.slots.size() + "）");
        }
        ContainerInput type = shift ? ContainerInput.QUICK_MOVE : ContainerInput.PICKUP;
        try {
            c.gameMode.handleContainerInput(sh.containerId, slot, button, type, c.player);
        } catch (Throwable t) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE, "handleContainerInput 抛异常：" + t);
        }
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("containerId", sh.containerId);
        d.put("slotCount", sh.slots.size());
        d.put("screen", screenName());
        d.put("menuType", menuTypeOf(sh));
        return GuiResult.ok(d);
    }

    @Override
    public GuiResult clickWidget(int index) {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.gui.screen() == null) {
            return GuiResult.fail(GuiResult.NO_SCREEN_OPEN, "当前没有打开任何界面 ⇒ 没有控件可点");
        }
        Screen cur = c.gui.screen();
        List<Object> els = widgetElements(cur);
        if (index < 0 || index >= els.size()) {
            return GuiResult.fail(GuiResult.WIDGET_OUT_OF_RANGE,
                    "index=" + index + " 越界（当前界面控件数=" + els.size() + "）");
        }
        Object el = els.get(index);
        if (!(el instanceof AbstractWidget w)) {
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
        d.put("clickPath", "Screen.mouseClicked(new MouseButtonEvent(cx,cy,MouseButtonInfo(0,0)), false)");
        boolean accepted;
        try {
            accepted = cur.mouseClicked(new MouseButtonEvent(cx, cy, new MouseButtonInfo(0, 0)), false);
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

    private static void aimAt(Minecraft c, double tx, double ty, double tz) {
        double dx = tx - c.player.getX();
        double dy = ty - c.player.getEyeY();
        double dz = tz - c.player.getZ();
        double horiz = Math.sqrt(dx * dx + dz * dz);
        c.player.setYRot((float) Math.toDegrees(Math.atan2(-dx, dz)));
        c.player.setXRot((float) -Math.toDegrees(Math.atan2(dy, horiz)));
    }

    private static double reachOf(Minecraft c) {
        return c.player.isCreative() ? 5.0D : 4.5D;
    }

    @Override
    public GuiResult useOn(double x, double y, double z) {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.player == null || c.level == null || c.gameMode == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家/世界（或交互管理器不可用）");
        }
        BlockPos pos = new BlockPos((int) Math.floor(x), (int) Math.floor(y), (int) Math.floor(z));
        if (!c.level.hasChunk(pos.getX() >> 4, pos.getZ() >> 4)) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "目标区块未加载：" + pos.toShortString() + " ⇒ 不假装点到了");
        }
        Vec3 eye = c.player.getEyePosition(1.0F);
        Vec3 center = new Vec3(pos.getX() + 0.5, pos.getY() + 0.5, pos.getZ() + 0.5);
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
        BlockHitResult bhr = new BlockHitResult(new Vec3(hx, hy, hz), side, pos, false);
        InteractionResult res;
        try {
            res = c.gameMode.useItemOn(c.player, InteractionHand.MAIN_HAND, bhr);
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
        if (res == null || !res.consumesAction()) {
            return GuiResult.fail(GuiResult.USE_FAILED,
                    "游戏没受理这次右键（InteractionResult 不是 consumesAction）：" + pos.toShortString(), d);
        }
        return GuiResult.ok(d);
    }

    @Override
    public GuiResult placeBlock(double x, double y, double z) {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.player == null || c.level == null || c.gameMode == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家/世界（或交互管理器不可用）");
        }
        ItemStack held = c.player.getMainHandItem();
        if (held == null || held.isEmpty()) {
            return GuiResult.fail(GuiResult.NO_ITEM_IN_HAND,
                    "主手上没有东西 ⇒ 放不了方块（先把方块选到快捷栏主手）");
        }
        BlockPos target = new BlockPos((int) Math.floor(x), (int) Math.floor(y), (int) Math.floor(z));
        if (!c.level.hasChunk(target.getX() >> 4, target.getZ() >> 4)) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "目标区块未加载：" + target.toShortString());
        }
        BlockState cur = c.level.getBlockState(target);
        if (!cur.canBeReplaced()) {
            return GuiResult.fail(GuiResult.TARGET_NOT_PLACEABLE,
                    "目标位置已被不可替换的方块占住（"
                            + BuiltInRegistries.BLOCK.getKey(cur.getBlock()) + "）："
                            + target.toShortString());
        }
        Direction side = null;
        BlockPos support = null;
        for (Direction d : Direction.values()) {
            BlockPos nb = target.offset(d.getStepX(), d.getStepY(), d.getStepZ());
            if (nb.equals(target)) continue;
            if (!c.level.hasChunk(nb.getX() >> 4, nb.getZ() >> 4)) continue;
            if (c.level.getBlockState(nb).canBeReplaced()) continue;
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
        BlockHitResult bhr = new BlockHitResult(new Vec3(hx, hy, hz), side, support, false);
        InteractionResult res;
        try {
            res = c.gameMode.useItemOn(c.player, InteractionHand.MAIN_HAND, bhr);
        } catch (Throwable t) {
            return GuiResult.fail(GuiResult.PLACE_FAILED, "放置通路抛异常：" + t);
        }
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("support", support.toShortString());
        d.put("side", side.name());
        d.put("held", BuiltInRegistries.ITEM.getKey(held.getItem()).toString());
        d.put("heldCount", Integer.valueOf(held.getCount()));
        d.put("distance", Double.valueOf(round2(dist)));
        d.put("result", String.valueOf(res));
        if (res == null || !res.consumesAction()) {
            return GuiResult.fail(GuiResult.PLACE_FAILED,
                    "放置没被游戏受理（InteractionResult 不是 consumesAction）：" + target.toShortString(), d);
        }
        d.put("placed", target.toShortString());
        return GuiResult.ok(d);
    }

    // ================= ⑧ select_slot / drop_item / slotSync / walk / playerMeta =================

    @Override
    public GuiResult selectSlot(int slot) {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.player == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家 ⇒ 切不了选中槽");
        }
        Inventory inv = c.player.getInventory();
        if (inv == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有物品栏 ⇒ 切不了选中槽");
        }
        if (slot < 0 || slot > 8) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE, "slot=" + slot + " 越界（快捷栏 0..8）");
        }
        int prev = inv.getSelectedSlot();
        inv.setSelectedSlot(slot);
        int now = inv.getSelectedSlot();
        ItemStack main = inv.getSelectedItem();
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("previousSlot", Integer.valueOf(prev));
        d.put("selectedSlot", Integer.valueOf(now));
        d.put("mainHand", (main == null || main.isEmpty()) ? null : stackJson(now, main));
        d.put("previousChanged", Boolean.valueOf(prev != now));
        d.put("note", "走本档 Inventory#setSelectedSlot；selectedSlot 是切换后复读的值");
        return GuiResult.ok(d);
    }

    @Override public boolean slotSyncCapable() { return true; }

    @Override
    public GuiResult setSelectedSlotSynced(int slot) {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.player == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家 ⇒ 切不了选中槽");
        }
        Inventory inv = c.player.getInventory();
        if (inv == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有物品栏 ⇒ 切不了选中槽");
        }
        if (slot < 0 || slot > 8) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE, "slot=" + slot + " 越界（快捷栏 0..8）");
        }
        int prev = inv.getSelectedSlot();
        inv.setSelectedSlot(slot);
        int now = inv.getSelectedSlot();
        ItemStack main = inv.getSelectedItem();
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("previousSlot", Integer.valueOf(prev));
        d.put("selectedSlot", Integer.valueOf(now));
        d.put("mainHand", (main == null || main.isEmpty()) ? null : stackJson(now, main));
        d.put("previousChanged", Boolean.valueOf(prev != now));
        d.put("syncRoute", "ServerboundSetCarriedItemPacket -> ClientPacketListener.send(Packet)");
        d.put("syncRouteNote", "直接更新客户端选中槽并向服务端发送 ServerboundSetCarriedItemPacket");

        ClientPacketListener nh = c.getConnection();
        if (nh == null) {
            d.put("packetSent", Boolean.FALSE);
            d.put("packetClass", null);
            d.put("packetSendError", "mc.getConnection() == null（还没进世界 / 单人菜单）");
            return GuiResult.ok(d);
        }
        try {
            nh.send(new ServerboundSetCarriedItemPacket(now));
            d.put("packetSent", Boolean.TRUE);
            d.put("packetClass", "ServerboundSetCarriedItemPacket");
            d.put("packetSlot", Integer.valueOf(now));
        } catch (Throwable t) {
            d.put("packetSent", Boolean.FALSE);
            d.put("packetClass", "ServerboundSetCarriedItemPacket");
            d.put("packetSendError", String.valueOf(t));
        }
        return GuiResult.ok(d);
    }

    @Override public boolean walkCapable() { return true; }

    @Override
    public boolean walkDrive(float forward, float strafe, boolean jump, float yaw) {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.player == null || c.options == null) return false;
        if (c.gui.screen() != null) return false;
        LocalPlayer p = c.player;
        boolean[] want = {
            forward > 0.05f,
            forward < -0.05f,
            strafe > 0.05f,
            strafe < -0.05f,
            jump
        };
        KeyMapping[] keys = {
            c.options.keyUp,
            c.options.keyDown,
            c.options.keyLeft,
            c.options.keyRight,
            c.options.keyJump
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
            p.setYRot(yaw);
        }
        return true;
    }

    @Override
    public void walkStop() {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.options == null) {
            Arrays.fill(walkHeld, false);
            return;
        }
        KeyMapping[] keys = {
            c.options.keyUp,
            c.options.keyDown,
            c.options.keyLeft,
            c.options.keyRight,
            c.options.keyJump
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
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.player == null) return null;
        return Boolean.valueOf(c.player.onGround());
    }

    @Override
    public GuiResult dropItem(int slot, int count, boolean all) {
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.player == null || c.gameMode == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有玩家 / 交互管理器不可用");
        }
        Inventory inv = c.player.getInventory();
        if (inv == null) return GuiResult.fail(GuiResult.NOT_IN_WORLD, "没有物品栏");
        int size = inv.getContainerSize();
        if (slot < 0) slot = inv.getSelectedSlot();
        if (slot < 0 || slot >= size) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE,
                    "slot=" + slot + " 越界（本档物品栏 size=" + size + "）");
        }
        AbstractContainerMenu sh = c.player.containerMenu;
        if (sh == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD,
                    "没有可用的物品栏菜单（player.containerMenu=null）");
        }
        int menuSlot = -1;
        for (int i = 0; i < sh.slots.size(); i++) {
            Slot s = sh.slots.get(i);
            if (s.container == inv && s.getContainerSlot() == slot) { menuSlot = i; break; }
        }
        if (menuSlot < 0) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE,
                    "slot=" + slot + " 在当前菜单里找不到对应的格子 ⇒ 先打开含该格的菜单");
        }
        ItemStack before = sh.slots.get(menuSlot).getItem();
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("slot", Integer.valueOf(slot));
        d.put("menuSlot", Integer.valueOf(menuSlot));
        d.put("containerId", Integer.valueOf(sh.containerId));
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
        String droppedId = BuiltInRegistries.ITEM.getKey(before.getItem()).toString();
        int stackCount = before.getCount();
        int beforeCount = stackCount;
        int want = (all || count < 0) ? stackCount : Math.min(count, stackCount);
        boolean whole = want >= stackCount;
        int button = whole ? 1 : 0;
        try {
            if (whole) {
                c.gameMode.handleContainerInput(sh.containerId, menuSlot, button, ContainerInput.THROW, c.player);
            } else {
                for (int k = 0; k < want; k++) {
                    c.gameMode.handleContainerInput(sh.containerId, menuSlot, 0, ContainerInput.THROW, c.player);
                }
            }
        } catch (Throwable t) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE, "THROW 点击抛异常：" + t);
        }
        ItemStack after = sh.slots.get(menuSlot).getItem();
        int afterCount = (after == null || after.isEmpty()) ? 0 : after.getCount();
        boolean empty = after == null || after.isEmpty();
        int delta = beforeCount - afterCount;
        d.put("before", Integer.valueOf(beforeCount));
        d.put("after", Integer.valueOf(afterCount));
        d.put("dropped", Integer.valueOf(delta));
        d.put("count", Integer.valueOf(want));
        d.put("empty", Boolean.valueOf(empty));
        d.put("remaining", Integer.valueOf(empty ? 0 : after.getCount()));
        d.put("id", empty ? null : BuiltInRegistries.ITEM.getKey(after.getItem()).toString());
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
        Minecraft c = Minecraft.getInstance();
        if (c == null || c.player == null) return null;
        Map<String, Object> m = new LinkedHashMap<>();
        String gm = null;
        if (c.gameMode != null) {
            GameType g = c.gameMode.getPlayerMode();
            if (g != null) gm = g.getSerializedName();
        }
        m.put("gameMode", gm);
        m.put("flying", Boolean.valueOf(c.player.getAbilities().flying));
        m.put("canFly", Boolean.valueOf(c.player.getAbilities().mayfly));
        Boolean cheats = null;
        if (c.hasSingleplayerServer()) {
            IntegratedServer s = c.getSingleplayerServer();
            if (s != null && s.getWorldData() != null) {
                cheats = Boolean.valueOf(s.getWorldData().isAllowCommands());
            }
        }
        m.put("cheats", cheats);
        m.put("note", "gameMode 取自 MultiPlayerGameMode#getPlayerMode；"
                + "flying/canFly 取自 Abilities.flying/mayfly；"
                + "cheats = 集成服务器 WorldData#isAllowCommands（多人服拿不到 ⇒ null）");
        return Json.of(m);
    }

    private static String round2(double v) {
        return String.valueOf(Math.round(v * 100.0) / 100.0);
    }
}
