export const GUI_TRANSFER_TARGETS = [
  { platform: "fabric", version: "1.20.1", mode: "temporary_client_tick_driver" },
  { platform: "fabric", version: "1.21.1", mode: "temporary_client_tick_driver" },
  { platform: "fabric", version: "1.21.3", mode: "temporary_client_tick_driver" },
  { platform: "fabric", version: "1.21.4", mode: "temporary_client_tick_driver" },
  { platform: "fabric", version: "1.21.11", mode: "temporary_client_tick_driver" },
] as const;

export function isGuiTransferSupported(platform: string, version: string, mode: string): boolean {
  return GUI_TRANSFER_TARGETS.some(target => target.platform === platform && target.version === version && target.mode === mode);
}

export function injectGuiTransfer(source: string, platform: string, version: string, mode: string): string {
  const supported = isGuiTransferSupported(platform, version, mode);
  const anchor = '                case "land": {';
  if (source.indexOf(anchor) < 0 || source.indexOf(anchor) !== source.lastIndexOf(anchor)) {
    throw new Error("Expected exactly one Playtest extension insertion point");
  }
  const branch = supported ? `
                case "gui_transfer":
                    if (guiTransferTick(client, player, rest)) next();
                    return;
` : `
                case "gui_transfer":
                    String transferStep = String.format(java.util.Locale.ROOT, "step-%03d", stepIdx + 1);
                    log("[QA] gui_transfer gui_transfer_unverified round=" + roundId + " " + transferStep + " adapter unavailable");
                    failIntent(client, player, "gui_transfer_unverified", transferStep + " adapter unavailable");
                    return;
`;
  return source.replace(anchor, branch + anchor)
    .replace("    private static void next() {", (supported ? FABRIC_METHODS : "") + "    private static void next() {");
}

const FABRIC_METHODS = `
    private static net.minecraft.client.gui.screen.ingame.HandledScreen<?> transferScreen;
    private static int transferBeforeSlot;
    private static int transferBeforeInventory;
    static final class GuiTransferObservation {
        private int matchTicks;
        private boolean changed;
        String observe(int slotDelta, int inventoryDelta, int expectedSlot, int expectedInventory, boolean expired) {
            changed |= slotDelta != 0 || inventoryDelta != 0;
            matchTicks = slotDelta == expectedSlot && inventoryDelta == expectedInventory ? matchTicks + 1 : 0;
            if (matchTicks >= 3) return "passed";
            if (expired) return changed ? "gui_transfer_mismatch" : "gui_transfer_timeout";
            return "pending";
        }
    }
    private static GuiTransferObservation transferObservation;
    private static String transferRound;
    private static int transferStepIdx = -1;
    private static int transferCount(ItemStack stack, String item) {
        return !stack.isEmpty() && Registries.ITEM.getId(stack.getItem()).toString().equals(item) ? stack.getCount() : 0;
    }
    private static void guiTransferFail(MinecraftClient client, ClientPlayerEntity player, String code, String detail) {
        log("[QA] gui_transfer " + code + " round=" + roundId + " " + detail);
        failIntent(client, player, code, detail);
    }
    private static boolean guiTransferTick(MinecraftClient client, ClientPlayerEntity player, String opts) {
        if (!roundId.equals(transferRound) || stepIdx != transferStepIdx) {
            transferRound = roundId;
            transferStepIdx = stepIdx;
            transferScreen = null;
            transferObservation = new GuiTransferObservation();
        }
        int slot = optI(opts, "slot", -1);
        int wantSlot = optI(opts, "slotDelta", 0);
        int wantInventory = optI(opts, "inventoryDelta", 0);
        int timeout = optI(opts, "timeout", 80);
        String item = optS(opts, "item", "");
        String id = String.format(java.util.Locale.ROOT, "step-%03d", stepIdx + 1);
        String expected = id + " expected slot=" + wantSlot + " inventory=" + wantInventory;
        if (!activeIntent.isEmpty()) {
            guiTransferFail(client, player, "gui_transfer_unverified", id + " requires scripted plan");
            return false;
        }
        if (!firstBadNum(opts, "slot", "slotDelta", "inventoryDelta", "timeout").isEmpty()
            || slot < 0 || slot > 255 || wantSlot >= 0 || wantSlot < -4096
            || wantInventory <= 0 || wantInventory > 4096 || timeout < 1 || timeout > 1200
            || !item.matches("[a-z0-9_.-]+:[a-z0-9_./-]+")) {
            guiTransferFail(client, player, "gui_transfer_bad_args", id + " invalid slot, item, deltas or timeout");
            return false;
        }
        if (!(client.currentScreen instanceof net.minecraft.client.gui.screen.ingame.HandledScreen<?>)) {
            if (transferScreen != null || stepTicks >= timeout) {
                guiTransferFail(client, player, "gui_transfer_unverified", expected + " no stable handled screen");
            }
            return false;
        }
        net.minecraft.client.gui.screen.ingame.HandledScreen<?> screen =
            (net.minecraft.client.gui.screen.ingame.HandledScreen<?>) client.currentScreen;
        net.minecraft.screen.ScreenHandler handler = screen.getScreenHandler();
        if (player == null || client.world == null || player.getHealth() <= 0 || client.interactionManager == null || handler != player.currentScreenHandler
            || handler == player.playerScreenHandler || slot >= handler.slots.size()
            || handler.getSlot(slot).inventory == player.getInventory()
            || (transferScreen != null && screen != transferScreen)) {
            guiTransferFail(client, player, "gui_transfer_unverified", expected + " no stable non-player container slot");
            return false;
        }
        int slotCount = transferCount(handler.getSlot(slot).getStack(), item);
        int inventoryCount = 0;
        for (int i = 0; i < player.getInventory().size(); i++) {
            inventoryCount += transferCount(player.getInventory().getStack(i), item);
        }
        if (transferScreen == null) {
            if (stepTicks >= timeout) {
                guiTransferFail(client, player, "gui_transfer_unverified", expected + " timeout before dispatch");
                return false;
            }
            if (slotCount < -wantSlot) {
                guiTransferFail(client, player, "gui_transfer_unverified", expected + " insufficient baseline slot=" + slotCount);
                return false;
            }
            transferScreen = screen;
            transferBeforeSlot = slotCount;
            transferBeforeInventory = inventoryCount;
            client.interactionManager.clickSlot(handler.syncId, slot, 0, net.minecraft.screen.slot.SlotActionType.QUICK_MOVE, player);
            return false;
        }
        int slotDelta = slotCount - transferBeforeSlot;
        int inventoryDelta = inventoryCount - transferBeforeInventory;
        String actual = expected + " actual slot=" + slotDelta + " inventory=" + inventoryDelta;
        String status = transferObservation.observe(slotDelta, inventoryDelta, wantSlot, wantInventory, stepTicks >= timeout);
        if (status.equals("passed")) {
            log("[QA] gui_transfer passed round=" + roundId + " " + actual);
            return true;
        }
        if (!status.equals("pending")) guiTransferFail(client, player, status, actual);
        return false;
    }

`;
