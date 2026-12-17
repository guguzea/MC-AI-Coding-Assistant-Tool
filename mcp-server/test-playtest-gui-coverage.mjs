import test from "node:test";
import assert from "node:assert/strict";
import { getGuiCoverage } from "./dist/playtest-steps/gui-coverage.js";
import { compilePlaytestSteps } from "./dist/playtest-steps/index.js";
import { PLAYTEST_VERIFIED_TIER, PLAYTEST_MOD_GENERATOR_READY, generatePlaytestDriver } from "./dist/generators/playtest-driver.js";
import { GUI_TRANSFER_TARGETS } from "./dist/generators/playtest-gui-transfer.js";

const key = ({ platform, version }) => platform + "/" + version;
const temporary = new Set(PLAYTEST_VERIFIED_TIER.map(key));
const twoInOne = new Set(PLAYTEST_MOD_GENERATOR_READY.map(key));
const targets = new Set(GUI_TRANSFER_TARGETS.map(key));
const rows = getGuiCoverage();

test("coverage is an exact sorted union with explicit route boundaries", () => {
  assert.equal(rows.length, 58);
  assert.deepEqual(rows.map(key), [...new Set([...temporary, ...twoInOne])].sort());
  assert.deepEqual([...new Set(rows.map(r => r.platform))], ["fabric", "forge", "liteloader", "modloader", "neoforge", "quilt", "rift"]);
  assert.deepEqual(rows.filter(r => r.guiTransfer === "implemented").map(key), [...targets].sort());
  for (const r of rows) {
    assert.equal(r.twoInOneGeneratorReady, twoInOne.has(key(r)));
    assert.equal(r.temporaryDriverTier, temporary.has(key(r)));
    assert.equal(r.compileVerification, "not_run");
    assert.equal(r.runtimeVerification, "not_run");
  }
});

test("offline evidence distinguishes complete drivers, helper ABI and gaps", () => {
  const count = value => rows.filter(r=>r.recordedOfflineEvidence===value).length;
  assert.equal(rows.filter(r=>r.guiTransfer==="implemented").length,54);
  assert.equal(count("full_generated_driver_compile"),23);
  assert.equal(count("generated_helper_native_abi_compile"),29);
  assert.equal(count("generated_helper_vanilla_abi_only"),2);
  assert.deepEqual(rows.filter(r=>r.recordedOfflineEvidence==="none").map(key).sort(),
    ["modloader/1.2.5","modloader/1.5.2","modloader/1.6.2","rift/1.13.2"]);
});

test("every coverage row agrees with the plan compiler and raw temporary driver generator", () => {
  for (const r of rows) {
    const id = key(r);
    const input = { platform: r.platform, version: r.version, driverMode: "temporary_client_tick_driver" };
    const plan = compilePlaytestSteps(["gui_transfer slot=2 item=example:output slotDelta=-1 inventoryDelta=1 timeout=80"], input);
    const raw = generatePlaytestDriver(input);
    const source = Object.entries(raw.files ?? {}).filter(([file]) => file.endsWith(".java")).map(([, text]) => text).join("\n");
    const implemented = r.guiTransfer === "implemented";
    assert.equal(plan.ok, implemented, id);
    assert.equal(source.includes("GuiTransferObservation"), implemented, id);
    if (implemented) {
      assert.ok(source.includes("guiTransferTick("), id);
      assert.deepEqual(raw.errors ?? [], [], id);
    } else {
      assert.equal(plan.status, "unsupported", id);
      assert.ok(plan.issues.length > 0, id);
      assert.deepEqual(plan.executablePlan, [], id);
      if (r.temporaryDriverTier) assert.ok(source.includes("gui_transfer_unverified"), id);
      else assert.equal(r.guiTransfer, "different_client_route", id);
    }
  }
});
