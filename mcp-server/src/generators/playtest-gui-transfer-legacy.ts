const MODE = "temporary_client_tick_driver";
export const LEGACY_GUI_TRANSFER_TARGETS = [
  { platform: "forge", version: "1.12.2", mode: MODE },
  { platform: "forge", version: "1.13.2", mode: MODE },
  { platform: "forge", version: "1.14.4", mode: MODE },
  { platform: "forge", version: "1.15.2", mode: MODE },
  { platform: "forge", version: "1.16.5", mode: MODE },
  { platform: "liteloader", version: "1.12.2", mode: MODE },
  { platform: "rift", version: "1.13", mode: MODE },
] as const;

export function rewriteLegacyGuiTransfer(source: string, platform: string, version: string): string {
  if (!LEGACY_GUI_TRANSFER_TARGETS.some(target => target.platform === platform && target.version === version)) {
    throw new Error("GUI transfer legacy adapter is not defined for " + platform + "/" + version);
  }
  if (version === "1.14.4" || version === "1.15.2" || version === "1.16.5") {
    return rewriteContainerScreenGui(source, version === "1.14.4");
  }
  // These named runtime surfaces share MCP's GuiContainer/Container API.
  // MCP stable 39 uses getNameForObject; snapshot 20180921 uses getKey.
  const registry = version === "1.13.2" ? "net.minecraftforge.registries.ForgeRegistries.ITEMS.getKey"
    : version === "1.12.2" ? "net.minecraft.item.Item.REGISTRY.getNameForObject" : "net.minecraft.item.Item.REGISTRY.getKey";
  return source
    .replaceAll("net.minecraft.client.gui.screen.ingame.HandledScreen<?>", "net.minecraft.client.gui.inventory.GuiContainer")
    .replaceAll("net.minecraft.screen.ScreenHandler", "net.minecraft.inventory.Container")
    .replaceAll("net.minecraft.screen.slot.SlotActionType.QUICK_MOVE", "net.minecraft.inventory.ClickType.QUICK_MOVE")
    .replaceAll("MinecraftClient client", "Minecraft client")
    .replaceAll("ClientPlayerEntity player", "EntityPlayerSP player")
    .replaceAll("Registries.ITEM.getId(stack.getItem()).toString()", "String.valueOf(" + registry + "(stack.getItem()))")
    .replaceAll("screen.getScreenHandler()", "screen.inventorySlots")
    .replaceAll("player.currentScreenHandler", "player.openContainer")
    .replaceAll("player.playerScreenHandler", "player.inventoryContainer")
    .replaceAll("handler.slots", "handler.inventorySlots")
    .replaceAll("handler.syncId", "handler.windowId")
    .replaceAll("client.interactionManager", "client.playerController")
    .replaceAll(".clickSlot(", ".windowClick(")
    .replaceAll("player.getInventory().size()", "player.inventory.getSizeInventory()")
    .replaceAll("player.getInventory().getStack(i)", "player.inventory.getStackInSlot(i)")
    .replaceAll("player.getInventory()", "player.inventory");
}

function rewriteContainerScreenGui(source: string, snapshot: boolean): string {
  // The 1.14.4 snapshot uses MCP field spellings. The 1.15.2/1.16.5
  // official mappings renamed members before changing the class packages.
  const common = source
    .replaceAll("net.minecraft.client.gui.screen.ingame.HandledScreen<?>", "net.minecraft.client.gui.screen.inventory.ContainerScreen<?>")
    .replaceAll("net.minecraft.screen.ScreenHandler", "net.minecraft.inventory.container.Container")
    .replaceAll("net.minecraft.screen.slot.SlotActionType.QUICK_MOVE", "net.minecraft.inventory.container.ClickType.QUICK_MOVE")
    .replaceAll("MinecraftClient client", "Minecraft client")
    .replaceAll("Registries.ITEM.getId(stack.getItem()).toString()", "String.valueOf(net.minecraftforge.registries.ForgeRegistries.ITEMS.getKey(stack.getItem()))")
    .replaceAll("player.getInventory().size()", snapshot ? "player.inventory.getSizeInventory()" : "player.inventory.getContainerSize()")
    .replaceAll("player.getInventory().getStack(i)", snapshot ? "player.inventory.getStackInSlot(i)" : "player.inventory.getItem(i)")
    .replaceAll("player.getInventory()", "player.inventory");
  return snapshot ? common
    .replaceAll("screen.getScreenHandler()", "screen.getContainer()")
    .replaceAll("player.currentScreenHandler", "player.openContainer")
    .replaceAll("player.playerScreenHandler", "player.container")
    .replaceAll("handler.slots", "handler.inventorySlots")
    .replaceAll("handler.syncId", "handler.windowId")
    .replaceAll("client.interactionManager", "client.playerController")
    .replaceAll(".clickSlot(", ".windowClick(")
  : common
    .replaceAll("client.currentScreen", "client.screen")
    .replaceAll("client.world", "client.level")
    .replaceAll("client.interactionManager", "client.gameMode")
    .replaceAll("screen.getScreenHandler()", "screen.getMenu()")
    .replaceAll("player.currentScreenHandler", "player.containerMenu")
    .replaceAll("player.playerScreenHandler", "player.inventoryMenu")
    .replaceAll("handler.syncId", "handler.containerId")
    .replaceAll(".getStack()", ".getItem()")
    .replaceAll(".inventory == player.inventory", ".container == player.inventory")
    .replaceAll(".clickSlot(", ".handleInventoryMouseClick(");
}
