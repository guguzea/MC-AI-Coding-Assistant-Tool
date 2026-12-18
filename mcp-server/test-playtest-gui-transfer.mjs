import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, dirname, basename } from "node:path";
import { tmpdir } from "node:os";
import { findJavacs, pickJavac } from "./scripts/_lib/find-javac.mjs";
import { injectGuiTransfer } from "./dist/generators/playtest-gui-transfer.js";

test("generated Java evaluates stable matches, stale streak, mismatch and no-op offline", (t) => {
  const compiler = pickJavac(17, { list: findJavacs() });
  if (!compiler) return t.skip("JDK 17+ missing");
  const fixture = '                case "land": {\n    private static void next() {';
  const emitted = injectGuiTransfer(fixture, "fabric", "1.21.11", "temporary_client_tick_driver");
  const i = emitted.indexOf("    static final class GuiTransferObservation");
  const j = emitted.indexOf("    private static GuiTransferObservation", i);
  assert.ok(i >= 0 && j > i);
  const parent = realpathSync.native(tmpdir());
  const root = mkdtempSync(join(parent, "mc-gui-transfer-"));
  try {
  const src = join(root, "GuiTransferTest.java");
  writeFileSync(src, "public class GuiTransferTest {\n" + emitted.slice(i, j) + `
      private static void check(String expected, String actual) {
          if (!expected.equals(actual)) throw new AssertionError(expected + " != " + actual);
      }
      public static void main(String[] args) {
          GuiTransferObservation p = new GuiTransferObservation();
          check("pending", p.observe(-1, 0, -1, 1, false));
          check("pending", p.observe(-1, 1, -1, 1, false));
          check("pending", p.observe(-1, 1, -1, 1, false));
          check("pending", p.observe(0, 0, -1, 1, false));
          check("pending", p.observe(-1, 1, -1, 1, false));
          check("pending", p.observe(-1, 1, -1, 1, false));
          check("passed", p.observe(-1, 1, -1, 1, true));
          check("gui_transfer_timeout", new GuiTransferObservation().observe(0, 0, -1, 1, true));
          check("gui_transfer_mismatch", new GuiTransferObservation().observe(-2, 2, -1, 1, true));
      }
  }`);
  const exe = join(dirname(compiler.path), process.platform === "win32" ? "java.exe" : "java");
  for (const [program, args] of [[compiler.path, ["-d", root, src]], [exe, ["-cp", root, "GuiTransferTest"]]]) {
    const run = spawnSync(program, args, { cwd: root, encoding: "utf8", timeout: 20000 });
    assert.equal(run.status, 0, String(run.error ?? "") + run.stdout + run.stderr);
  }
  } finally {
    const full = realpathSync.native(root);
    if (dirname(full) !== parent || !basename(full).startsWith("mc-gui-transfer-")) throw new Error("Refuse to delete a non-fixture path");
    rmSync(full, { recursive: true, force: true });
  }
});
