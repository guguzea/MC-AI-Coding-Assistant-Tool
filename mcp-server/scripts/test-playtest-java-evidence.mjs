/**
 * Offline game-free smoke. Compile the emitted client block-breaking branch and
 * shared evidence transaction against small fixtures, not Minecraft or saved worlds.
 * Run after tsc with a JDK 17+ in JAVA_HOME (or on PATH).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { scratchRemove, scratchWriteText } from "../../scripts/_lib/write-guard.mjs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatePlaytestDriver } from "../dist/generators/playtest-driver.js";
import { playtestRoundEvidenceJava } from "../dist/generators/playtest-round-evidence.js";

const result = generatePlaytestDriver({
  modId: "testmod", platform: "fabric", version: "1.21.1", driverMode: "temporary_client_tick_driver",
});
const source = result.files?.["playtest/PlaytestQaDriver.java"];
assert.ok(source, JSON.stringify(result.errors));
const begin = source.indexOf('case "break": {');
const end = source.indexOf('case "gui": {', begin);
assert.ok(begin >= 0 && end > begin, "expected the real generated break branch");
const java = [
  'import java.io.IOException;',
  'import java.nio.charset.StandardCharsets;',
  'import java.nio.file.*;',
  'import java.time.Instant;',
  'public class EvidenceHarness {',
  playtestRoundEvidenceJava,
  '  static final class BlockPos {',
  '    final int index;',
  '    BlockPos(int index) { this.index = index; }',
  '    BlockPos down() { return this; }',
  '    String toShortString() { return String.valueOf(index); }',
  '  }',
  '  static final class ClientPlayerEntity {',
  '    int index;',
  '    void setPitch(float pitch) {}',
  '    boolean isOnGround() { return true; }',
  '    BlockPos getBlockPos() { return new BlockPos(index); }',
  '  }',
  '  static final class Key {',
  '    boolean pressed;',
  '    void setPressed(boolean b) { pressed = b; }',
  '  }',
  '  static final class Options { Key attackKey = new Key(); }',
  '  static final class MinecraftClient {',
  '    Options options = new Options();',
  '    String[] world = { "stone", "dirt" };',
  '    void setScreen(Object screen) {}',
  '  }',
  '  static String blockPosText = "", blockBefore = "", blockAfter = "";',
  '  static BlockPos targetPos;',
  '  static int stepTicks, breakAttackTicks;',
  '  static boolean breakClearedLcc, passed, failed;',
  '  static int optI(String rest, String option, int dflt) { return 1; }',
  '  static String nl() { return System.lineSeparator(); }',
  '  static String jsonEsc(String value) { return value; }',
  '  static void log(String message) {}',
  '  static String blockId(MinecraftClient c, BlockPos p) { return c.world[p.index]; }',
  '  static void failIntent(MinecraftClient c, ClientPlayerEntity p, String code, String detail) { failed = true; }',
  '  static void next() { passed = true; }',
  '  static void tick(MinecraftClient client, ClientPlayerEntity player) {',
  '    String rest = "";',
  '    switch ("break") {',
  source.slice(begin, end),
  '    }',
  '  }',
  '  static void require(boolean test, String detail) { if (!test) throw new AssertionError(detail); }',
  '  static boolean step(MinecraftClient client, ClientPlayerEntity player, int target, boolean canBreak) {',
  '    passed = failed = false;',
  '    player.index = target;',
  '    for (stepTicks = 1; stepTicks <= 5 && !passed && !failed; stepTicks++) {',
  '      if (stepTicks > 1 && canBreak && client.options.attackKey.pressed) client.world[target] = "air";',
  '      tick(client, player);',
  '    }',
  '    require(passed != failed, "step did not produce a single verdict");',
  '    return passed;',
  '  }',
  '  public static void main(String[] args) throws IOException {',
  '    MinecraftClient client = new MinecraftClient();',
  '    ClientPlayerEntity player = new ClientPlayerEntity();',
  '    require(step(client, player, 0, true), "first block must break, even with ticks=1");',
  '    require(!step(client, player, 0, false), "same already broken block cannot pass again");',
  '    require(!step(client, player, 1, false), "different unchanged block must not borrow old break");',
  '    require(step(client, player, 1, true), "different block with new proof must pass");',
  '    client.world[1] = "dirt";',
  '    require(step(client, player, 1, true), "restored same block can be independently broken");',
  '    Path dir = Paths.get(args[0]);',
  '    writeEvidenceAtomically(dir.resolve("exit-code.txt"), "0");',
  '    require(beginRoundEvidence(dir, "exit-code.txt"), "begin must publish running");',
  '    require(!Files.exists(dir.resolve("exit-code.txt")), "old exit code survived begin");',
  '    String first = roundId;',
  '    Path marker = dir.resolve("sync-file");',
  '    writeSyncMarker(marker, 1);',
  '    require(syncMarkerWitness(marker).contains(first), "wait must record owner round");',
  '    publishRoundStatus(dir, "complete", "0");',
  '    require(beginRoundEvidence(dir, "exit-code.txt"), "another round must replace existing marker");',
  '    require(!first.equals(roundId), "round identity reused");',
  '    require(syncMarkerWitness(marker).contains(first), "old marker must retain original owner after new round");',
  '    writeSyncMarker(marker, 1);',
  '    require(syncMarkerWitness(marker).contains(roundId), "new touch transports the new identity");',
  '    String running = new String(Files.readAllBytes(dir.resolve("round-status.json")), StandardCharsets.UTF_8);',
  '    require(running.contains("running") && !running.contains(first), "old completion survived rotation");',
  '  }',
  '}',
].join("\n");
const javaBin = (name) => process.env.JAVA_HOME
  ? join(process.env.JAVA_HOME, "bin", name + (process.platform === "win32" ? ".exe" : ""))
  : name;
const work = mkdtempSync(join(tmpdir(), "mc-playtest-java-"));
try {
  const file = join(work, "EvidenceHarness.java");
  scratchWriteText(file, java);
  execFileSync(javaBin("javac"), ["--release", "8", "-encoding", "UTF-8", "-d", work, file], { stdio: "inherit" });
  execFileSync(javaBin("java"), ["-cp", work, "EvidenceHarness", work], { stdio: "inherit" });
  assert.equal(JSON.parse(readFileSync(join(work, "round-status.json"), "utf8")).phase, "running");
  console.log("Playtest Java evidence harness passed");
} finally {
  scratchRemove(work);
}
