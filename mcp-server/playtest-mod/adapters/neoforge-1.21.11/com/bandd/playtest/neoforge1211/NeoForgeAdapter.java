package com.bandd.playtest.neoforge1211;

import com.bandd.playtest.core.CommandResult;
import com.bandd.playtest.core.GameBridge;
import com.bandd.playtest.core.GuiResult;
import com.bandd.playtest.core.Json;
import com.bandd.playtest.core.MiningTracker;
import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.ParseResults;
import com.mojang.brigadier.context.CommandContextBuilder;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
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
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.client.server.IntegratedServer;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.network.protocol.game.ServerboundSetCarriedItemPacket;
import net.minecraft.server.permissions.Permissions;
import net.minecraft.world.InteractionHand;
import net.minecraft.world.InteractionResult;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.player.Inventory;
import net.minecraft.world.inventory.AbstractContainerMenu;
import net.minecraft.world.inventory.ClickType;
import net.minecraft.world.inventory.InventoryMenu;
import net.minecraft.world.inventory.Slot;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.ClipContext;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.HitResult;
import net.minecraft.world.phys.Vec3;
import net.neoforged.neoforge.client.ClientCommandHandler;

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
 * NeoForge 1.21.11 适配层（mojmap 名）。
 *
 * **名字来源**：仓库已核实的 forge/neoforge 档表（reference/generators/playtest-driver.ts:98-171）
 * + NeoForge 改写表（同文件 :1745-1789：NeoForge.EVENT_BUS / ClientTickEvent$Post / options.keyUp 系）
 * + 本档真编译复核。运行期行为未核实。
 *
 * ⚠️ 与 fabric 档的差异（同一个 core，换一层 adapter 就够）：
 *   MinecraftClient→Minecraft、ClientPlayerEntity→LocalPlayer、
 *   options.forwardKey→options.keyUp、setPressed→setDown、isPressed→isDown、
 *   runDirectory→gameDirectory、getFramebuffer→getMainRenderTarget、
 *   getNetworkHandler→getConnection、currentScreen→screen、getRegistryKey→dimension()、
 *   **ResourceKey.location()→identifier()**（NeoForge 1.21.11 的 ResourceKey 已无 location()；
 *   javap + sources jar 实测：identifier() 返回键自身的 Identifier（如 minecraft:overworld），registry() 返回注册表名（minecraft:dimension））
 */
public final class NeoForgeAdapter implements GameBridge {

    private static final List<String> KEYS = Arrays.asList(
            "forward", "back", "left", "right", "jump", "sneak", "sprint", "attack", "use", "inventory");

    @Override
    public String platform() { return "neoforge"; }

    @Override
    public String mcVersion() { return "1.21.11"; }

    @Override
    public boolean ready() {
        Minecraft mc = Minecraft.getInstance();
        return mc != null && mc.player != null && mc.level != null;
    }

    /**
     * 本机客户端当前阶段。判据逐条 javap 取证（本档合并件，见类头注释）：
     *   Minecraft.level / Minecraft.screen 字段、hasSingleplayerServer()、getSingleplayerServer():IntegratedServer；
     *   net.minecraft.client.gui.screens.{ConnectScreen,LevelLoadingScreen} 均为 public。
     *   ⚠ 本档已无 ReceivingLevelScreen（javap 取证：合并件无该类；1.21.10 起其职责并入 LevelLoadingScreen +
     *     NeoForge DimensionTransitionScreenManager）⇒ connecting 只判这两类；登录收包那一刻的屏未纳入 // TODO(未核实)。
     * ⚠ 不用 getConnection() 当判据：它等价于 player==null?null:player.connection，单人世界同样非 null ⇒ 区分不了单机/多人。
     */
    @Override
    public String clientPhase() {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null) return null;
        if (mc.level != null) {
            // 在某个世界里：有本机集成服务器 = 自己的单人/局域网世界；否则 = 连到别人的服务器
            return mc.hasSingleplayerServer() ? "singleplayer" : "multiplayer";
        }
        // 还没有世界：区分「正在连接/加载」与「主菜单」
        if (mc.screen instanceof ConnectScreen
                || mc.screen instanceof LevelLoadingScreen) {
            return "connecting";
        }
        return "menu";
    }

    /**
     * 本机集成服务器当前实际监听的端口。javap 取证（本档合并件）：
     *   IntegratedServer.isPublished():boolean / getPort():int 存在；Minecraft.getSingleplayerServer():IntegratedServer。
     * 没开局域网 / 不是本机集成服务器 / 取不到 ⇒ 0。
     */
    @Override
    public int lanPort() {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || !mc.hasSingleplayerServer()) return 0;
        IntegratedServer server = mc.getSingleplayerServer();
        if (server == null || !server.isPublished()) return 0;
        int p = server.getPort();
        return p > 0 ? p : 0;
    }

    private final MiningTracker miningTracker = new MiningTracker();
    private boolean walkHeldForward = false;
    private boolean walkHeldBack = false;
    private boolean walkHeldLeft = false;
    private boolean walkHeldRight = false;
    private boolean walkHeldJump = false;

    private static long nowMs() {
        return System.currentTimeMillis();
    }

    /** 每 client tick 推进挖矿进度（core.onTick → bridge.tick）。 */
    @Override
    public void tick() {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null || mc.level == null || mc.gameMode == null) {
            this.mining = null;
            this.miningTracker.clear();
            if (mc == null || mc.player == null || mc.level == null) {
                walkStop();
            }
            return;
        }
        if (this.mining == null || !this.miningTracker.hasTarget()) return;
        boolean air;
        try {
            air = mc.level.getBlockState(this.mining).isAir();
        } catch (Throwable t) {
            air = false;
        }
        String stop = this.miningTracker.beginTick(air, nowMs());
        if (stop != null) {
            this.mining = null;
            return;
        }
        boolean cont = mc.gameMode.continueDestroyBlock(this.mining, this.miningDir);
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

    @Override
    public List<String> supportedKeys() { return KEYS; }

    /** 逻辑键 → mojmap 的 Options 字段（见 playtest-driver.ts:169）。 */
    private static KeyMapping km(String key) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.options == null) return null;
        switch (key) {
            case "forward":   return mc.options.keyUp;
            case "back":      return mc.options.keyDown;
            case "left":      return mc.options.keyLeft;
            case "right":     return mc.options.keyRight;
            case "jump":      return mc.options.keyJump;
            case "sneak":     return mc.options.keyShift;
            case "sprint":    return mc.options.keySprint;
            case "attack":    return mc.options.keyAttack;
            case "use":       return mc.options.keyUse;
            case "inventory": return mc.options.keyInventory;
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
        // ⚠ MC 的「点击类」动作（挖矿/放置/开背包）不是读 isDown 启动的：
        // Minecraft.handleKeybinds() 里是 `while (keyAttack.consumeClick()) startAttack();`，
        // 而 consumeClick() 只认 KeyMapping.click() 累加的 clickCount —— setDown() 不累加。
        if (down) KeyMapping.click(k.getKey());
        k.setDown(down);
        if (!down) syncWalkHeldReleased(key);
    }

    @Override
    public String playerStateJson() {
        Minecraft mc = Minecraft.getInstance();
        Map<String, Object> m = new LinkedHashMap<>();
        if (mc == null || mc.player == null) {
            m.put("present", Boolean.FALSE);
            return Json.of(m);
        }
        LocalPlayer p = mc.player;
        m.put("present", Boolean.TRUE);
        m.put("name", p.getName().getString());
        m.put("x", p.getX());
        m.put("y", p.getY());
        m.put("z", p.getZ());
        m.put("yaw", p.getYRot());
        m.put("pitch", p.getXRot());
        m.put("health", p.getHealth());
        m.put("onGround", p.onGround());
        m.put("dimension", mc.level == null ? null : mc.level.dimension().identifier().toString());
        m.put("screen", screenName());
        return Json.of(m);
    }

    @Override
    public String screenName() {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.screen == null) return null;
        return mc.screen.getClass().getSimpleName();
    }

    /** 1.21.11 形态：Screenshot.grab(File, RenderTarget, Consumer) —— 第一参数是 gameDirectory，不是 Minecraft 实例
 *  （名字来源 playtest-driver.ts:152；本注释曾被写错成 grab(Minecraft,…)，2026-10-31 由子代理实测指出后改正）。 */
    @Override
    public String screenshotPath() {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null) return null;
        try {
            Screenshot.grab(mc.gameDirectory, mc.getMainRenderTarget(), c -> { });
        } catch (Throwable t) {
            return null;
        }
        return new File(mc.gameDirectory, "screenshots").getAbsolutePath();
    }

    /**
     * 进世界。名字来源 = 仓库已核实的 neoforge 1.20.6+ 改写表（playtest-driver.ts:1714-1719，javap 实测 2026-10-01）：
     * 1.20.5+ 起 `WorldOpenFlows.loadLevel(Screen,String)` 已删，入口改名 `openWorld(String, Runnable)`。
     * （我第一次写成了未改写的基串 `loadLevel(null, world)` ⇒ 编译报「找不到符号」，由该表纠正。）
     */
    @Override
    public void openWorld(String worldName) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null) return;
        mc.createWorldOpenFlows().openWorld(worldName, () -> { });
    }

    // ================= 化身（第二个角色）=================
    // 权威名来源：javap neoforge-21.11.45-merged.jar（2026-11-01）
    //   FakePlayerFactory.get(ServerLevel, GameProfile) -> FakePlayer（extends ServerPlayer）
    //   ServerLevel.addNewPlayer(ServerPlayer) -> private addPlayer -> entityManager.addNewEntity
    //     ⇒ ChunkMap 广播生成包给**真人客户端**（走真人的连接，不走假玩家的假连接）⇒ 可见
    //   ServerPlayer.teleportTo(double,double,double) / setGameMode(GameType)
    //   ServerLevel.removePlayerImmediately(ServerPlayer, Entity.RemovalReason)
    private Object bot;
    private boolean botIsMannequin;

    // ---- 聊天桥（事件在入口 PlaytestMod 里挂，这里只做缓冲）----
    private final java.util.Deque<String> chatInbox = new java.util.concurrent.ConcurrentLinkedDeque<>();

    /** 由入口的聊天事件回调推入。 */
    public void pushChat(String line) {
        chatInbox.addLast(line);
        while (chatInbox.size() > 200) chatInbox.pollFirst();
    }

    @Override
    public java.util.List<String> drainChat() {
        java.util.List<String> out = new java.util.ArrayList<>();
        String s;
        while ((s = chatInbox.pollFirst()) != null) out.add(s);
        return out;
    }

    @Override
    public String spawnBot(String name, double distance) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null) return null;
        net.minecraft.world.phys.Vec3 look = mc.player.getLookAngle();
        double x = mc.player.getX() + look.x * distance;
        double y = mc.player.getY();
        double z = mc.player.getZ() + look.z * distance;

        // ① 首选：服务端假玩家（有物品栏、能以玩家身份破坏/放置）
        String why = "unknown";
        if (!mc.hasSingleplayerServer()) {
            why = "hasSingleplayerServer()=false（不是单人/局域网世界）";
        } else {
            net.minecraft.server.MinecraftServer server = mc.getSingleplayerServer();
            if (server == null) {
                why = "getSingleplayerServer()=null";
            } else {
                // ⚠ 真机教训（2026-11-01）：mc.player.level() 是**客户端** ClientLevel，
                //   永远不是 ServerLevel ⇒ 必须从 server 侧按维度取关卡。
                net.minecraft.server.level.ServerLevel level = server.getLevel(mc.player.level().dimension());
                if (level == null) {
                    why = "server.getLevel(维度) 返回 null";
                } else {
                    com.mojang.authlib.GameProfile profile = new com.mojang.authlib.GameProfile(
                            java.util.UUID.nameUUIDFromBytes(("bandd_playtest:" + name).getBytes(java.nio.charset.StandardCharsets.UTF_8)),
                            name);
                    net.neoforged.neoforge.common.util.FakePlayer fp =
                            net.neoforged.neoforge.common.util.FakePlayerFactory.get(level, profile);
                    fp.setGameMode(net.minecraft.world.level.GameType.SURVIVAL);
                    fp.setPos(x, y, z);
                    level.addNewPlayer(fp);      // ⇒ 可见（ChunkMap 广播给真人客户端）
                    // 补「玩家票据」，否则化身周围**不加载区块**（它不在 PlayerList，没人替它发票据）。
                    // 1.21.11 的 TicketType 已拆分：PLAYER_SPAWN / PLAYER_LOADING / PLAYER_SIMULATION（无单个 PLAYER）。
                    try {
                        level.getChunkSource().addTicketWithRadius(
                                net.minecraft.server.level.TicketType.PLAYER_LOADING,
                                new net.minecraft.world.level.ChunkPos(fp.blockPosition()), 3);
                    } catch (Throwable t) {
                        System.err.println("[bandd-playtest] 化身票据失败: " + t);
                    }
                    bot = fp;
                    botIsMannequin = false;
                    return "fake_player";
                }
            }
        }
        // ② 退路：mannequin（玩家形状、无连接玩家的化身；1.21.9+）—— **不静默**，把原因带回给调用方
        chatCommand("summon minecraft:mannequin " + x + " " + y + " " + z
                + " {Tags:[\"bandd_bot\"],CustomName:'\"" + name + "\"',CustomNameVisible:1b}");
        bot = null;
        botIsMannequin = true;
        return "mannequin: " + why;
    }

    /**
     * 把**化身的物品栏**开到**真人**屏幕上。
     * 为什么能这么绕：假玩家自己开不了 GUI（FakePlayer.openMenu 的字节码就是 `return OptionalInt.empty()`），
     * 但"开 GUI"本质是给**某个客户端**发 ClientboundOpenScreenPacket ⇒ 发给真人的连接即可。
     * 用 MenuType.GENERIC_9x4（4×9=36 格，正好等于玩家物品栏 36 格）；客户端会据此建一个 36 格 ChestMenu，
     * 槽位序号与本地菜单一一对应 ⇒ 内容随 broadcastChanges 实时同步。
     */
    private int botTickCounter = 0;
    private int botPickedUp = 0;

    /**
     * 显式补上化身"活着"的那部分。
     * **根因（javap 实测）**：FakePlayer.tick() 的字节码只有 `return`（NeoForge 置空）⇒ 玩家自身的
     * 捡拾/物理/饥饿逻辑永不运行。这里每 5 tick 把附近掉落物喂给它：ItemEntity.playerTouch(Player) 是 public。
     */
    @Override
    public void tickBot() {
        if (!(bot instanceof net.minecraft.server.level.ServerPlayer bp)) return;
        if (++botTickCounter % 5 != 0) return;
        if (!(bp.level() instanceof net.minecraft.server.level.ServerLevel level)) return;
        java.util.List<net.minecraft.world.entity.item.ItemEntity> items = level.getEntitiesOfClass(
                net.minecraft.world.entity.item.ItemEntity.class,
                bp.getBoundingBox().inflate(1.5, 1.0, 1.5));
        for (net.minecraft.world.entity.item.ItemEntity it : items) {
            try {
                it.playerTouch(bp);
                botPickedUp++;
            } catch (Throwable t) {
                System.err.println("[bandd-playtest] 化身捡拾失败: " + t);
            }
        }
    }

    // ================= 化身的"玩家功能" =================
    // 形状**复用仓库已核实的 driver 调用**（playtest-driver.ts:722/826/827）：
    //   客户端侧 MultiPlayerGameMode.destroyBlock(BlockPos) / useItemOn(Player, hand, BlockHitResult) / useItem(...)
    // ⇒ 服务端对应物 = ServerPlayerGameMode 的同名方法（javap 实测 1.21.11 全在）。
    // id 类名按本档口径：**Identifier**（neoforge/1.21.11/AGENTS.md:「1.21.11 文档把 ResourceLocation 换成 Identifier」）。

    @Override
    public String giveBot(String item, int count) {
        if (!(bot instanceof net.minecraft.server.level.ServerPlayer bp)) return null;
        net.minecraft.resources.Identifier id = net.minecraft.resources.Identifier.tryParse(item);
        if (id == null || !net.minecraft.core.registries.BuiltInRegistries.ITEM.containsKey(id)) return null;
        // 注意：Registry.get(Identifier) 返回 Optional<Holder.Reference<T>>；按 id 取实例要用 getValue(Identifier)。
        bp.getInventory().add(new net.minecraft.world.item.ItemStack(
                net.minecraft.core.registries.BuiltInRegistries.ITEM.getValue(id), count));
        return count + "x " + item;
    }
    /** 本机玩家转视角（1.21.11：`Entity.setYRot/setXRot`，与化身代码同一对方法）。 */
    @Override public boolean look(double yaw, double pitch) {
        net.minecraft.client.Minecraft mc = net.minecraft.client.Minecraft.getInstance();
        if (mc == null || mc.player == null) return false;
        mc.player.setYRot((float) yaw);
        mc.player.setXRot((float) pitch);
        return true;
    }

    /** 关掉当前界面：容器菜单打开时走 closeContainer()，防止服务端残留旧 containerId。 */
    @Override public boolean closeScreen() {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null) return false;
        boolean hasContainer = mc.player != null
                && (mc.player.containerMenu != mc.player.inventoryMenu
                        || mc.screen instanceof AbstractContainerScreen<?>);
        if (hasContainer) {
            mc.player.closeContainer();
            return true;
        }
        if (mc.screen == null) return true;
        mc.setScreen(null);
        return true;
    }

    /** 挖矿目标（跨 tick 持续破坏用）。 */
    private BlockPos mining = null;
    private Direction miningDir = null;

    private static BlockHitResult pickLookingAt(Minecraft mc) {
        Vec3 eye = mc.player.getEyePosition(1.0F);
        double reach = mc.player.blockInteractionRange();
        Vec3 end = eye.add(mc.player.getViewVector(1.0F).scale(reach));
        BlockHitResult bhr = mc.level.clip(new ClipContext(
                eye, end, ClipContext.Block.OUTLINE, ClipContext.Fluid.NONE, mc.player));
        if (bhr.getType() == HitResult.Type.BLOCK) return bhr;
        if (mc.hitResult instanceof BlockHitResult hb
                && hb.getType() == HitResult.Type.BLOCK) return hb;
        return null;
    }

    @Override public String mineLookingAt() {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null || mc.level == null || mc.gameMode == null) return null;
        BlockHitResult bhr = pickLookingAt(mc);
        if (bhr == null) return null;
        BlockPos pos = bhr.getBlockPos();
        if (mc.level.getBlockState(pos).isAir()) return null;
        Direction dir = bhr.getDirection();
        if (!pos.equals(this.mining)) {
            if (!mc.gameMode.startDestroyBlock(pos, dir)) {
                this.mining = null;
                this.miningTracker.clear();
                return null;
            }
            this.mining = pos;
            this.miningDir = dir;
            String blockId;
            try {
                blockId = BuiltInRegistries.BLOCK.getKey(mc.level.getBlockState(pos).getBlock()).toString();
            } catch (Throwable t) {
                blockId = null;
            }
            this.miningTracker.aim(pos.getX(), pos.getY(), pos.getZ(), blockId, nowMs());
        }
        return pos.getX() + "," + pos.getY() + "," + pos.getZ();
    }


    @Override
    public boolean lookBot(double yaw, double pitch) {
        if (!(bot instanceof net.minecraft.server.level.ServerPlayer bp)) return false;
        bp.setYRot((float) yaw);
        bp.setXRot((float) pitch);
        return true;
    }

    @Override
    public String breakBotBlock(double x, double y, double z) {
        if (!(bot instanceof net.minecraft.server.level.ServerPlayer bp)) return null;
        net.minecraft.core.BlockPos pos = net.minecraft.core.BlockPos.containing(x, y, z);
        aimAt(bp, x + 0.5, y + 0.5, z + 0.5);
        boolean ok = bp.gameMode.destroyBlock(pos);
        return ok ? pos.toShortString() : null;
    }

    @Override
    public String placeBotBlock(double x, double y, double z) {
        if (!(bot instanceof net.minecraft.server.level.ServerPlayer bp)) return null;
        net.minecraft.world.item.ItemStack held = bp.getMainHandItem();
        if (held.isEmpty()) return null;
        aimAt(bp, x + 0.5, y + 0.5, z + 0.5);
        net.minecraft.world.phys.HitResult hr = bp.pick(5.0, 1.0F, false);
        if (!(hr instanceof net.minecraft.world.phys.BlockHitResult bhr)) return null;
        net.minecraft.world.InteractionResult res = bp.gameMode.useItemOn(bp, bp.level(), held,
                net.minecraft.world.InteractionHand.MAIN_HAND, bhr);
        return res.consumesAction() ? bhr.getBlockPos().toShortString() : null;
    }

    /** 把化身转向某个世界坐标（MC 的 yaw/pitch 约定）。 */
    private static void aimAt(net.minecraft.server.level.ServerPlayer bp, double tx, double ty, double tz) {
        double dx = tx - bp.getX();
        double dy = ty - bp.getEyeY();
        double dz = tz - bp.getZ();
        double horiz = Math.sqrt(dx * dx + dz * dz);
        bp.setYRot((float) Math.toDegrees(Math.atan2(-dx, dz)));
        bp.setXRot((float) -Math.toDegrees(Math.atan2(dy, horiz)));
    }

    /** 开关本机服务端认证（javap 实测 MinecraftServer.setUsesAuthentication(boolean) 是 public）。 */
    @Override
    public boolean setServerAuth(boolean online) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || !mc.hasSingleplayerServer()) return false;
        net.minecraft.server.MinecraftServer s = mc.getSingleplayerServer();
        if (s == null) return false;
        s.setUsesAuthentication(online);
        return true;
    }

    /** 作为真客户端连服务器/局域网世界（javap 实测：ConnectScreen.startConnecting + ServerAddress.parseString）。 */
    @Override
    public void joinServer(String address) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null) return;
        net.minecraft.client.multiplayer.resolver.ServerAddress addr =
                net.minecraft.client.multiplayer.resolver.ServerAddress.parseString(address);
        net.minecraft.client.multiplayer.ServerData data = new net.minecraft.client.multiplayer.ServerData(
                "bandd-bot", address, net.minecraft.client.multiplayer.ServerData.Type.OTHER);
        net.minecraft.client.gui.screens.ConnectScreen.startConnecting(
                mc.screen, mc, addr, data, false, null);
    }

    @Override
    public String openBotInventory() {
        Minecraft mc = Minecraft.getInstance();
        if (!(bot instanceof net.minecraft.server.level.ServerPlayer botPlayer)) return null;
        if (!mc.hasSingleplayerServer()) return null;
        net.minecraft.server.MinecraftServer server = mc.getSingleplayerServer();
        if (server == null) return null;
        net.minecraft.server.level.ServerPlayer human = null;
        for (net.minecraft.server.level.ServerPlayer p : server.getPlayerList().getPlayers()) { human = p; break; }
        if (human == null) return null;
        human.openMenu(new net.minecraft.world.SimpleMenuProvider(
                (id, inv, p) -> new BotInventoryMenu(id, inv, botPlayer.getInventory()),
                net.minecraft.network.chat.Component.literal("AI 的物品栏（假玩家 " + botPlayer.getName().getString() + "）")));
        return "chest_9x4 -> human screen";
    }

    /** 只读的 36 格视图：槽位直接映射到化身自己的 Inventory。 */
    static final class BotInventoryMenu extends net.minecraft.world.inventory.AbstractContainerMenu {
        private final net.minecraft.world.Container botInv;

        BotInventoryMenu(int id, net.minecraft.world.entity.player.Inventory playerInv,
                         net.minecraft.world.Container botInv) {
            super(net.minecraft.world.inventory.MenuType.GENERIC_9x4, id);
            this.botInv = botInv;
            for (int row = 0; row < 4; row++) {
                for (int col = 0; col < 9; col++) {
                    addSlot(new net.minecraft.world.inventory.Slot(botInv, col + row * 9, 8 + col * 18, 18 + row * 18));
                }
            }
            for (int row = 0; row < 3; row++) {
                for (int col = 0; col < 9; col++) {
                    addSlot(new net.minecraft.world.inventory.Slot(playerInv, col + row * 9 + 9, 8 + col * 18, 103 + row * 18));
                }
            }
            for (int col = 0; col < 9; col++) {
                addSlot(new net.minecraft.world.inventory.Slot(playerInv, col, 8 + col * 18, 161));
            }
        }

        @Override
        public boolean stillValid(net.minecraft.world.entity.player.Player p) { return true; }

        /** 只读查看：暂不允许把东西搬进化身（要搬得另做白名单）。 */
        @Override
        public net.minecraft.world.item.ItemStack quickMoveStack(net.minecraft.world.entity.player.Player p, int idx) {
            return net.minecraft.world.item.ItemStack.EMPTY;
        }
    }

    @Override
    public void moveBotTo(double x, double y, double z) {
        if (bot instanceof net.minecraft.server.level.ServerPlayer sp) {
            sp.teleportTo(x, y, z);
        } else if (botIsMannequin) {
            chatCommand("tp @e[tag=bandd_bot,limit=1] " + x + " " + y + " " + z);
        }
    }

    @Override
    public void despawnBot() {
        if (bot instanceof net.minecraft.server.level.ServerPlayer sp
                && sp.level() instanceof net.minecraft.server.level.ServerLevel level) {
            try {
                level.getChunkSource().removeTicketWithRadius(
                        net.minecraft.server.level.TicketType.PLAYER_LOADING,
                        new net.minecraft.world.level.ChunkPos(sp.blockPosition()), 3);
            } catch (Throwable t) {
                System.err.println("[bandd-playtest] 化身票据回收失败: " + t);
            }
            level.removePlayerImmediately(sp, net.minecraft.world.entity.Entity.RemovalReason.DISCARDED);
        } else if (botIsMannequin) {
            chatCommand("kill @e[tag=bandd_bot,limit=1]");
        }
        bot = null;
        botIsMannequin = false;
    }

    @Override
    public void chatCommand(String command) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.getConnection() == null) return;
        String cmd = command.startsWith("/") ? command.substring(1) : command;
        mc.getConnection().sendCommand(cmd);
    }

    @Override
    public CommandResult runCommand(String command) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null) return null;
        String cmd = command.startsWith("/") ? command.substring(1) : command;
        try {
            CommandDispatcher<CommandSourceStack> clientDisp = ClientCommandHandler.getDispatcher();
            if (clientDisp != null) {
                ParseResults<CommandSourceStack> cpr = clientDisp.parse(cmd, ClientCommandHandler.getSource());
                if (isExecutableParse(cpr)) {
                    int res = clientDisp.execute(cpr);
                    return new CommandResult(true, Integer.toString(res), null, null);
                }
            }
        } catch (CommandSyntaxException cse) {
            return new CommandResult(false, null, cse.getRawMessage().getString(), Integer.valueOf(cse.getCursor()));
        } catch (Throwable ignored) {
        }
        ClientPacketListener conn = mc.getConnection();
        if (conn == null) return null;
        return parseAndDispatchServerTree(conn, conn.getCommands(), conn.getSuggestionsProvider(), cmd);
    }

    private static <S> boolean isExecutableParse(ParseResults<S> pr) {
        if (pr == null || !pr.getExceptions().isEmpty() || pr.getReader().canRead()) return false;
        CommandContextBuilder<S> ctx = pr.getContext();
        while (ctx.getChild() != null) ctx = ctx.getChild();
        return ctx.getCommand() != null;
    }

    private static <S> CommandResult parseAndDispatchServerTree(
            ClientPacketListener conn, CommandDispatcher<S> disp, S src, String cmd) {
        if (disp == null || src == null) return null;
        ParseResults<S> pr = disp.parse(cmd, src);
        if (isExecutableParse(pr)) {
            conn.sendCommand(cmd);
            return new CommandResult(true, "1", null, null);
        }
        if (!pr.getExceptions().isEmpty()) {
            CommandSyntaxException first = pr.getExceptions().values().iterator().next();
            return new CommandResult(false, null, first.getRawMessage().getString(), Integer.valueOf(first.getCursor()));
        }
        int cursor = pr.getReader().getCursor();
        String err = pr.getReader().canRead() ? "没有匹配到可执行命令" : "命令不完整";
        return new CommandResult(false, null, err, Integer.valueOf(cursor));
    }

    @Override
    public String gameDirectory() {
        Minecraft mc = Minecraft.getInstance();
        return (mc == null || mc.gameDirectory == null) ? null : mc.gameDirectory.getAbsolutePath();
    }

    @Override
    public String playerMetaJson() {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null) return null;
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("gameMode", (mc.gameMode != null && mc.gameMode.getPlayerMode() != null)
                ? mc.gameMode.getPlayerMode().getName() : null);
        m.put("flying", Boolean.valueOf(mc.player.getAbilities().flying));
        m.put("canFly", Boolean.valueOf(mc.player.getAbilities().mayfly));
        boolean cheats;
        if (mc.hasSingleplayerServer() && mc.getSingleplayerServer() != null) {
            cheats = mc.getSingleplayerServer().getWorldData().isAllowCommands();
        } else {
            cheats = mc.player.permissions().hasPermission(Permissions.COMMANDS_GAMEMASTER);
        }
        m.put("cheats", Boolean.valueOf(cheats));
        return Json.of(m);
    }

    private static List<AbstractWidget> collectScreenWidgets(Screen screen) {
        List<AbstractWidget> out = new ArrayList<>();
        if (screen == null) return out;
        Set<GuiEventListener> seen = Collections.newSetFromMap(new IdentityHashMap<GuiEventListener, Boolean>());
        collectWidgets(screen.children(), out, seen);
        return out;
    }

    private static void collectWidgets(List<? extends GuiEventListener> children,
                                       List<AbstractWidget> out,
                                       Set<GuiEventListener> seen) {
        if (children == null) return;
        for (GuiEventListener child : children) {
            if (child == null || !seen.add(child)) continue;
            if (child instanceof AbstractWidget) {
                out.add((AbstractWidget) child);
            }
            if (child instanceof ContainerEventHandler) {
                collectWidgets(((ContainerEventHandler) child).children(), out, seen);
            }
        }
    }

    @Override
    public String widgetsJson() {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.screen == null) return "[]";
        List<AbstractWidget> widgets = collectScreenWidgets(mc.screen);
        List<Object> out = new ArrayList<>(widgets.size());
        for (int i = 0; i < widgets.size(); i++) {
            AbstractWidget w = widgets.get(i);
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("index", Integer.valueOf(i));
            row.put("cls", w.getClass().getSimpleName());
            row.put("text", w.getMessage() == null ? "" : w.getMessage().getString());
            row.put("x", Integer.valueOf(w.getX()));
            row.put("y", Integer.valueOf(w.getY()));
            row.put("width", Integer.valueOf(w.getWidth()));
            row.put("height", Integer.valueOf(w.getHeight()));
            row.put("active", Boolean.valueOf(w.isActive()));
            row.put("visible", Boolean.valueOf(w.visible));
            row.put("focused", Boolean.valueOf(w.isFocused()));
            out.add(row);
        }
        return Json.of(out);
    }

    @Override
    public boolean stateMapCapable() { return true; }

    @Override
    public String blockAt(int x, int y, int z) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.level == null) return null;
        if (!mc.level.hasChunk(x >> 4, z >> 4)) return null;
        if (mc.level.isOutsideBuildHeight(y)) return null;
        BlockState st = mc.level.getBlockState(new BlockPos(x, y, z));
        return BuiltInRegistries.BLOCK.getKey(st.getBlock()).toString();
    }

    @Override
    public int topSolidY(int x, int z) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.level == null) return Integer.MIN_VALUE;
        if (!mc.level.hasChunk(x >> 4, z >> 4)) return Integer.MIN_VALUE;
        int h = mc.level.getHeight(Heightmap.Types.WORLD_SURFACE, x, z) - 1;
        if (mc.level.isOutsideBuildHeight(h)) return Integer.MIN_VALUE;
        if (mc.level.getBlockState(new BlockPos(x, h, z)).isAir()) return Integer.MIN_VALUE;
        return h;
    }

    @Override
    public String worldEnvJson() {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.level == null) return null;
        long dayTime = mc.level.getDayTime();
        long timeOfDay = Math.floorMod(dayTime, 24000L);
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("dayTime", Long.valueOf(dayTime));
        m.put("timeOfDay", Long.valueOf(timeOfDay));
        m.put("raining", Boolean.valueOf(mc.level.isRaining()));
        m.put("thundering", Boolean.valueOf(mc.level.isThundering()));
        return Json.of(m);
    }

    @Override
    public boolean entityScanCapable() { return true; }

    @Override
    public String nearbyEntitiesJson(double radius) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.level == null || mc.player == null) return null;
        double px = mc.player.getX(), py = mc.player.getY(), pz = mc.player.getZ();
        double r2 = radius * radius;
        List<Object> list = new ArrayList<>();
        for (Entity e : mc.level.entitiesForRendering()) {
            if (e == null || e == mc.player) continue;
            double dx = e.getX() - px, dy = e.getY() - py, dz = e.getZ() - pz;
            if (dx * dx + dy * dy + dz * dz > r2) continue;
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("type", BuiltInRegistries.ENTITY_TYPE.getKey(e.getType()).toString());
            row.put("cls", e.getClass().getSimpleName());
            row.put("name", e.getName() == null ? null : e.getName().getString());
            row.put("x", Double.valueOf(e.getX()));
            row.put("y", Double.valueOf(e.getY()));
            row.put("z", Double.valueOf(e.getZ()));
            if (e instanceof LivingEntity le) {
                row.put("health", Float.valueOf(le.getHealth()));
                row.put("maxHealth", Float.valueOf(le.getMaxHealth()));
            }
            list.add(row);
        }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("count", Integer.valueOf(list.size()));
        m.put("entities", list);
        return Json.of(m);
    }

    @Override
    public boolean inventoryCapable() { return true; }

    private static Map<String, Object> slotItemMap(int slot, ItemStack st) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("slot", Integer.valueOf(slot));
        if (st == null || st.isEmpty()) {
            m.put("empty", Boolean.TRUE);
            m.put("count", Integer.valueOf(0));
            return m;
        }
        m.put("empty", Boolean.FALSE);
        m.put("itemId", BuiltInRegistries.ITEM.getKey(st.getItem()).toString());
        m.put("idKind", "registryName");
        m.put("count", Integer.valueOf(st.getCount()));
        m.put("displayName", st.getHoverName() == null ? null : st.getHoverName().getString());
        return m;
    }

    @Override
    public String inventoryJson() {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null) return null;
        Inventory inv = mc.player.getInventory();
        int size = inv.getContainerSize();
        int selected = inv.getSelectedSlot();
        List<Object> slots = new ArrayList<>();
        for (int i = 0; i < size; i++) {
            ItemStack st = inv.getItem(i);
            if (!st.isEmpty()) slots.add(slotItemMap(i, st));
        }
        List<Object> hotbar = new ArrayList<>(9);
        for (int i = 0; i < 9; i++) {
            hotbar.add(slotItemMap(i, i < size ? inv.getItem(i) : ItemStack.EMPTY));
        }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("size", Integer.valueOf(size));
        m.put("slots", slots);
        m.put("selectedSlot", Integer.valueOf(selected));
        m.put("mainHand", slotItemMap(selected, (selected >= 0 && selected < size) ? inv.getItem(selected) : ItemStack.EMPTY));
        m.put("hotbar", hotbar);
        m.put("idKind", "registryName");
        return Json.of(m);
    }

    @Override
    public boolean guiActionCapable() { return true; }

    @Override
    public String slotsJson() {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null) return null;
        if (!(mc.screen instanceof AbstractContainerScreen<?> cs)) return null;
        AbstractContainerMenu menu = cs.getMenu();
        Inventory inv = mc.player.getInventory();
        String menuType = null;
        if (!(menu instanceof InventoryMenu)) {
            try {
                menuType = BuiltInRegistries.MENU.getKey(menu.getType()).toString();
            } catch (Throwable ignored) {
                menuType = null;
            }
        }
        List<Object> slotList = new ArrayList<>(menu.slots.size());
        for (int i = 0; i < menu.slots.size(); i++) {
            Slot s = menu.slots.get(i);
            ItemStack st = s.getItem();
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("index", Integer.valueOf(i));
            row.put("containerSlot", Integer.valueOf(s.getContainerSlot()));
            row.put("isPlayerInventory", Boolean.valueOf(s.container == inv));
            row.put("x", Integer.valueOf(s.x));
            row.put("y", Integer.valueOf(s.y));
            if (st.isEmpty()) {
                row.put("empty", Boolean.TRUE);
                row.put("count", Integer.valueOf(0));
            } else {
                row.put("empty", Boolean.FALSE);
                row.put("itemId", BuiltInRegistries.ITEM.getKey(st.getItem()).toString());
                row.put("idKind", "registryName");
                row.put("count", Integer.valueOf(st.getCount()));
            }
            slotList.add(row);
        }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("screen", cs.getClass().getSimpleName());
        m.put("menuClass", menu.getClass().getSimpleName());
        m.put("menuType", menuType);
        m.put("containerId", Integer.valueOf(menu.containerId));
        m.put("slotCount", Integer.valueOf(menu.slots.size()));
        m.put("slots", slotList);
        return Json.of(m);
    }

    @Override
    public GuiResult clickSlot(int slot, int button, boolean shift) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null || mc.gameMode == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "玩家或游戏模式不在场");
        }
        if (!(mc.screen instanceof AbstractContainerScreen<?> cs)) {
            return GuiResult.fail(GuiResult.NO_SCREEN_OPEN, "当前没有打开容器界面");
        }
        AbstractContainerMenu menu = cs.getMenu();
        if (slot < 0 || slot >= menu.slots.size()) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE,
                    "slot=" + slot + " 越界（菜单共 " + menu.slots.size() + " 格）");
        }
        ClickType ct = shift ? ClickType.QUICK_MOVE : ClickType.PICKUP;
        mc.gameMode.handleInventoryMouseClick(menu.containerId, slot, button, ct, mc.player);
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("slot", Integer.valueOf(slot));
        data.put("button", Integer.valueOf(button));
        data.put("shift", Boolean.valueOf(shift));
        data.put("action", ct.name());
        data.put("containerId", Integer.valueOf(menu.containerId));
        ItemStack carried = menu.getCarried();
        data.put("carried", carried == null || carried.isEmpty() ? null
                : BuiltInRegistries.ITEM.getKey(carried.getItem()).toString() + "x" + carried.getCount());
        return GuiResult.ok(data);
    }

    @Override
    public GuiResult clickWidget(int index) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.screen == null) {
            return GuiResult.fail(GuiResult.NO_SCREEN_OPEN, "当前没有打开界面");
        }
        Screen cur = mc.screen;
        List<AbstractWidget> widgets = collectScreenWidgets(cur);
        if (index < 0 || index >= widgets.size()) {
            return GuiResult.fail(GuiResult.WIDGET_OUT_OF_RANGE,
                    "widget index=" + index + " 越界（当前界面共 " + widgets.size() + " 个控件）");
        }
        AbstractWidget w = widgets.get(index);
        if (!w.visible || !w.isActive()) {
            return GuiResult.fail(GuiResult.WIDGET_NOT_CLICKABLE,
                    "控件 index=" + index + " 不可点击（visible=" + w.visible + ", active=" + w.isActive() + "）");
        }
        double cx = w.getX() + w.getWidth() / 2.0D;
        double cy = w.getY() + w.getHeight() / 2.0D;
        boolean handled = cur.mouseClicked(
                new MouseButtonEvent(cx, cy, new MouseButtonInfo(0, 0)), false);
        if (!handled) {
            return GuiResult.fail(GuiResult.WIDGET_CLICK_REJECTED,
                    "界面拒绝了控件点击（mouseClicked=false）index=" + index);
        }
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("index", Integer.valueOf(index));
        data.put("cls", w.getClass().getSimpleName());
        data.put("text", w.getMessage() == null ? "" : w.getMessage().getString());
        data.put("x", Double.valueOf(cx));
        data.put("y", Double.valueOf(cy));
        data.put("handled", Boolean.TRUE);
        data.put("screenAfter", screenName());
        return GuiResult.ok(data);
    }

    private static Direction faceToward(double dx, double dy, double dz) {
        double ax = Math.abs(dx), ay = Math.abs(dy), az = Math.abs(dz);
        if (ay >= ax && ay >= az) return dy >= 0 ? Direction.UP : Direction.DOWN;
        if (ax >= az) return dx >= 0 ? Direction.EAST : Direction.WEST;
        return dz >= 0 ? Direction.SOUTH : Direction.NORTH;
    }

    @Override
    public GuiResult useOn(double x, double y, double z) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null || mc.level == null || mc.gameMode == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "玩家或世界不在场");
        }
        BlockPos pos = BlockPos.containing(x, y, z);
        Vec3 center = Vec3.atCenterOf(pos);
        Vec3 eye = mc.player.getEyePosition(1.0F);
        double dist = eye.distanceTo(center);
        if (dist > 6.0D) {
            return GuiResult.fail(GuiResult.TARGET_TOO_FAR,
                    "目标方块 (" + pos.getX() + "," + pos.getY() + "," + pos.getZ() + ") 过远 dist=" + dist);
        }
        Direction face = faceToward(eye.x - center.x, eye.y - center.y, eye.z - center.z);
        Vec3 hitVec = center.add(face.getStepX() * 0.5D, face.getStepY() * 0.5D, face.getStepZ() * 0.5D);
        InteractionResult res = mc.gameMode.useItemOn(mc.player, InteractionHand.MAIN_HAND,
                new BlockHitResult(hitVec, face, pos, false));
        if (!res.consumesAction()) {
            return GuiResult.fail(GuiResult.USE_FAILED,
                    "useItemOn 未消费动作 result=" + res + " pos=" + pos.getX() + "," + pos.getY() + "," + pos.getZ());
        }
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("x", Integer.valueOf(pos.getX()));
        data.put("y", Integer.valueOf(pos.getY()));
        data.put("z", Integer.valueOf(pos.getZ()));
        data.put("face", face.getName());
        data.put("blockId", BuiltInRegistries.BLOCK.getKey(mc.level.getBlockState(pos).getBlock()).toString());
        data.put("result", String.valueOf(res));
        data.put("screenAfter", screenName());
        return GuiResult.ok(data);
    }

    @Override
    public GuiResult placeBlock(double x, double y, double z) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null || mc.level == null || mc.gameMode == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "玩家或世界不在场");
        }
        ItemStack held = mc.player.getMainHandItem();
        if (held == null || held.isEmpty()) {
            return GuiResult.fail(GuiResult.NO_ITEM_IN_HAND, "主手没有物品可放置");
        }
        BlockPos pos = BlockPos.containing(x, y, z);
        Vec3 center = Vec3.atCenterOf(pos);
        Vec3 eye = mc.player.getEyePosition(1.0F);
        double dist = eye.distanceTo(center);
        if (dist > 6.0D) {
            return GuiResult.fail(GuiResult.TARGET_TOO_FAR,
                    "放置目标 (" + pos.getX() + "," + pos.getY() + "," + pos.getZ() + ") 过远 dist=" + dist);
        }
        BlockState targetState = mc.level.getBlockState(pos);
        if (!targetState.canBeReplaced()) {
            return GuiResult.fail(GuiResult.TARGET_NOT_PLACEABLE,
                    "目标位置已有不可替换方块：" + BuiltInRegistries.BLOCK.getKey(targetState.getBlock()));
        }
        BlockPos support = null;
        Direction clickFace = null;
        Direction[] dirs = new Direction[] {
                Direction.DOWN, Direction.NORTH, Direction.SOUTH, Direction.WEST, Direction.EAST, Direction.UP
        };
        for (Direction d : dirs) {
            BlockPos adj = pos.relative(d);
            BlockState adjState = mc.level.getBlockState(adj);
            if (!adjState.isAir() && !adjState.canBeReplaced()) {
                support = adj;
                clickFace = d.getOpposite();
                break;
            }
        }
        if (support == null) {
            for (Direction d : dirs) {
                BlockPos adj = pos.relative(d);
                if (!mc.level.getBlockState(adj).isAir()) {
                    support = adj;
                    clickFace = d.getOpposite();
                    break;
                }
            }
        }
        if (support == null) {
            return GuiResult.fail(GuiResult.TARGET_NOT_PLACEABLE,
                    "目标位置 (" + pos.getX() + "," + pos.getY() + "," + pos.getZ() + ") 周围 6 个方向没有支撑方块");
        }
        String itemId = BuiltInRegistries.ITEM.getKey(held.getItem()).toString();
        Vec3 hitVec = Vec3.atCenterOf(support).add(
                clickFace.getStepX() * 0.5D, clickFace.getStepY() * 0.5D, clickFace.getStepZ() * 0.5D);
        InteractionResult res = mc.gameMode.useItemOn(mc.player, InteractionHand.MAIN_HAND,
                new BlockHitResult(hitVec, clickFace, support, false));
        if (!res.consumesAction()) {
            return GuiResult.fail(GuiResult.PLACE_FAILED,
                    "placeBlock 的 useItemOn 未消费动作 result=" + res + " item=" + itemId);
        }
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("x", Integer.valueOf(pos.getX()));
        data.put("y", Integer.valueOf(pos.getY()));
        data.put("z", Integer.valueOf(pos.getZ()));
        data.put("supportX", Integer.valueOf(support.getX()));
        data.put("supportY", Integer.valueOf(support.getY()));
        data.put("supportZ", Integer.valueOf(support.getZ()));
        data.put("face", clickFace.getName());
        data.put("itemId", itemId);
        data.put("placedId", BuiltInRegistries.BLOCK.getKey(mc.level.getBlockState(pos).getBlock()).toString());
        data.put("result", String.valueOf(res));
        return GuiResult.ok(data);
    }

    @Override
    public GuiResult selectSlot(int slot) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "玩家不在场");
        }
        if (slot < 0 || slot >= 9) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE, "快捷栏槽位必须在 0..8，收到 " + slot);
        }
        mc.player.getInventory().setSelectedSlot(slot);
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("slot", Integer.valueOf(slot));
        data.put("selectedSlot", Integer.valueOf(slot));
        data.put("inventorySelectedSlot", Integer.valueOf(mc.player.getInventory().getSelectedSlot()));
        return GuiResult.ok(data);
    }

    @Override
    public boolean slotSyncCapable() { return true; }

    @Override
    public GuiResult setSelectedSlotSynced(int slot) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "玩家不在场");
        }
        if (slot < 0 || slot >= 9) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE, "快捷栏槽位必须在 0..8，收到 " + slot);
        }
        mc.player.getInventory().setSelectedSlot(slot);
        ClientPacketListener conn = mc.getConnection();
        boolean synced = false;
        if (conn != null) {
            conn.send(new ServerboundSetCarriedItemPacket(slot));
            synced = true;
        }
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("slot", Integer.valueOf(slot));
        data.put("selectedSlot", Integer.valueOf(slot));
        data.put("inventorySelectedSlot", Integer.valueOf(mc.player.getInventory().getSelectedSlot()));
        data.put("serverSynced", Boolean.valueOf(synced));
        data.put("packetClass", synced ? "ServerboundSetCarriedItemPacket" : null);
        return GuiResult.ok(data);
    }

    @Override
    public GuiResult dropItem(int slot, int count, boolean all) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null || mc.gameMode == null) {
            return GuiResult.fail(GuiResult.NOT_IN_WORLD, "玩家或游戏模式不在场");
        }
        Inventory inv = mc.player.getInventory();
        int size = inv.getContainerSize();
        int targetSlot = slot < 0 ? inv.getSelectedSlot() : slot;
        if (targetSlot < 0 || targetSlot >= size) {
            return GuiResult.fail(GuiResult.SLOT_OUT_OF_RANGE,
                    "slot=" + targetSlot + " 越界（size=" + size + "）");
        }
        AbstractContainerMenu menu = mc.player.containerMenu;
        if (menu == null) {
            return GuiResult.fail(GuiResult.NO_SCREEN_OPEN, "player.containerMenu 为 null");
        }
        String menuSource = (menu == mc.player.inventoryMenu)
                ? "player.inventoryMenu"
                : ("player.containerMenu:" + (mc.screen != null
                        ? mc.screen.getClass().getSimpleName() : menu.getClass().getSimpleName()));
        int menuSlot = -1;
        for (int i = 0; i < menu.slots.size(); i++) {
            Slot s = menu.slots.get(i);
            if (s.container == inv && s.getContainerSlot() == targetSlot) {
                menuSlot = i;
                break;
            }
        }
        if (menuSlot < 0) {
            Map<String, Object> extra = new LinkedHashMap<>();
            extra.put("slot", Integer.valueOf(targetSlot));
            extra.put("menuSource", menuSource);
            extra.put("containerId", Integer.valueOf(menu.containerId));
            return GuiResult.fail(GuiResult.DROP_ITEM_NOT_APPLIED,
                    "物品栏槽位 " + targetSlot + " 未映射到当前菜单 " + menuSource, extra);
        }
        ItemStack beforeStack = inv.getItem(targetSlot);
        int beforeCount = beforeStack.isEmpty() ? 0 : beforeStack.getCount();
        String itemId = beforeStack.isEmpty() ? null : BuiltInRegistries.ITEM.getKey(beforeStack.getItem()).toString();
        if (beforeCount <= 0) {
            Map<String, Object> extra = new LinkedHashMap<>();
            extra.put("slot", Integer.valueOf(targetSlot));
            extra.put("menuSlot", Integer.valueOf(menuSlot));
            extra.put("menuSource", menuSource);
            extra.put("beforeCount", Integer.valueOf(0));
            return GuiResult.fail(GuiResult.DROP_ITEM_NOT_APPLIED,
                    "槽位 " + targetSlot + " 为空（beforeCount=0）", extra);
        }
        if (all || count < 0 || count >= beforeCount) {
            mc.gameMode.handleInventoryMouseClick(menu.containerId, menuSlot, 1, ClickType.THROW, mc.player);
        } else {
            for (int i = 0; i < count; i++) {
                mc.gameMode.handleInventoryMouseClick(menu.containerId, menuSlot, 0, ClickType.THROW, mc.player);
            }
        }
        ItemStack afterStack = inv.getItem(targetSlot);
        int afterCount = afterStack.isEmpty() ? 0 : afterStack.getCount();
        int dropped = Math.max(0, beforeCount - afterCount);
        if (dropped <= 0) {
            Map<String, Object> extra = new LinkedHashMap<>();
            extra.put("slot", Integer.valueOf(targetSlot));
            extra.put("menuSlot", Integer.valueOf(menuSlot));
            extra.put("menuSource", menuSource);
            extra.put("containerId", Integer.valueOf(menu.containerId));
            extra.put("beforeCount", Integer.valueOf(beforeCount));
            extra.put("afterCount", Integer.valueOf(afterCount));
            extra.put("id", itemId);
            return GuiResult.fail(GuiResult.DROP_ITEM_NOT_APPLIED,
                    "已通过 " + menuSource + " menuSlot=" + menuSlot + " 丢弃但本地计数未减少（beforeCount="
                            + beforeCount + ", afterCount=" + afterCount + "）", extra);
        }
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("slot", Integer.valueOf(targetSlot));
        data.put("menuSlot", Integer.valueOf(menuSlot));
        data.put("menuSource", menuSource);
        data.put("containerId", Integer.valueOf(menu.containerId));
        data.put("count", Integer.valueOf(dropped));
        data.put("dropped", Integer.valueOf(dropped));
        data.put("before", Integer.valueOf(beforeCount));
        data.put("beforeCount", Integer.valueOf(beforeCount));
        data.put("after", Integer.valueOf(afterCount));
        data.put("remaining", Integer.valueOf(afterCount));
        data.put("empty", Boolean.valueOf(afterCount == 0));
        data.put("id", itemId);
        data.put("idKind", "registryName");
        return GuiResult.ok(data);
    }

    @Override
    public boolean walkCapable() { return true; }

    private void syncWalkHeldReleased(String key) {
        switch (key) {
            case "forward": walkHeldForward = false; break;
            case "back":    walkHeldBack = false; break;
            case "left":    walkHeldLeft = false; break;
            case "right":   walkHeldRight = false; break;
            case "jump":    walkHeldJump = false; break;
            default: break;
        }
    }

    private static void setWalkKey(KeyMapping k, boolean heldBefore, boolean want) {
        if (k == null) return;
        if (want) {
            k.setDown(true);
        } else if (heldBefore) {
            k.setDown(false);
        }
    }

    @Override
    public boolean walkDrive(float forward, float strafe, boolean jump, float targetYaw) {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null || mc.options == null || mc.screen != null) {
            walkStop();
            return false;
        }
        if (!Float.isNaN(targetYaw)) {
            mc.player.setYRot(targetYaw);
            mc.player.setYHeadRot(targetYaw);
        }
        boolean wantForward = forward > 0.1F;
        boolean wantBack = forward < -0.1F;
        boolean wantLeft = strafe > 0.1F;
        boolean wantRight = strafe < -0.1F;
        setWalkKey(mc.options.keyUp, walkHeldForward, wantForward);
        setWalkKey(mc.options.keyDown, walkHeldBack, wantBack);
        setWalkKey(mc.options.keyLeft, walkHeldLeft, wantLeft);
        setWalkKey(mc.options.keyRight, walkHeldRight, wantRight);
        setWalkKey(mc.options.keyJump, walkHeldJump, jump);
        walkHeldForward = wantForward;
        walkHeldBack = wantBack;
        walkHeldLeft = wantLeft;
        walkHeldRight = wantRight;
        walkHeldJump = jump;
        return true;
    }

    @Override
    public void walkStop() {
        Minecraft mc = Minecraft.getInstance();
        if (mc != null && mc.options != null) {
            if (walkHeldForward && mc.options.keyUp != null) mc.options.keyUp.setDown(false);
            if (walkHeldBack && mc.options.keyDown != null) mc.options.keyDown.setDown(false);
            if (walkHeldLeft && mc.options.keyLeft != null) mc.options.keyLeft.setDown(false);
            if (walkHeldRight && mc.options.keyRight != null) mc.options.keyRight.setDown(false);
            if (walkHeldJump && mc.options.keyJump != null) mc.options.keyJump.setDown(false);
        }
        walkHeldForward = false;
        walkHeldBack = false;
        walkHeldLeft = false;
        walkHeldRight = false;
        walkHeldJump = false;
    }

    @Override
    public Boolean playerOnGround() {
        Minecraft mc = Minecraft.getInstance();
        if (mc == null || mc.player == null) return null;
        return Boolean.valueOf(mc.player.onGround());
    }
}
