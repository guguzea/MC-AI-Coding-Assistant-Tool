import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { lstatSync, mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const preflight = path.join(here, "scripts/check-playtest-preflight.mjs");
function fixture(t) {
  const parent = realpathSync.native(os.tmpdir());
  const dir = mkdtempSync(path.join(parent, "mc-step-preflight-"));
  const project = path.join(dir, "project");
  mkdirSync(project);
  t.after(() => {
    assert.equal(path.dirname(realpathSync.native(dir)), parent);
    assert.match(path.basename(dir), /^mc-step-preflight-/);
    assert.ok(!lstatSync(dir).isSymbolicLink());
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, project };
}
function check(project, artifact, status) {
  const run = spawnSync(process.execPath, [preflight, project, "--json", "--step-contract=" + artifact], { encoding: "utf8", timeout: 90000 });
  assert.equal(run.error, undefined);
  assert.equal(run.status, status, run.stdout + "\n" + run.stderr);
  const data = JSON.parse(run.stdout);
  assert.equal(data.summary.exitCode, status);
  return data.checks.find(c => c.id === "step-contract");
}

test("preflight denies malformed input and paths outside the selected project", { timeout: 180000 }, t => {
  const { dir, project } = fixture(t);
  writeFileSync(path.join(project, "broken.json"), "{");
  writeFileSync(path.join(project, "huge.json"), Buffer.alloc(1024 * 1024 + 1));
  writeFileSync(path.join(dir, "outside.json"), "{}");
  assert.equal(check(project, "broken.json", 1).code, "STEP_CONTRACT_JSON");
  for (const file of ["", "../outside.json", path.join(dir, "outside.json"), "huge.json"]) {
    assert.equal(check(project, file, 1).code, "STEP_CONTRACT_FILE");
  }
  try {
    symlinkSync(dir, path.join(project, "link"), process.platform === "win32" ? "junction" : "dir");
  } catch (e) {
    if (!["EPERM", "EACCES", "ENOSYS"].includes(e.code)) throw e;
    t.diagnostic("Symlink/junction creation unavailable: " + e.code);
    return;
  }
  assert.equal(check(project, "link/outside.json", 1).code, "STEP_CONTRACT_FILE");
});

test("preflight consumes the actual generated CLI step contract", { timeout: 180000 }, t => {
  const { project } = fixture(t);
  const plan = ["mark old:case", "gui", "gui_transfer slot=2 item=example:output slotDelta=-1 inventoryDelta=1 timeout=80"];
  const generated = spawnSync(process.execPath, [
    path.join(here, "dist/cli.js"), "generate_playtest_driver", "--platform=fabric",
    "--version=1.21.11", "--driverMode=temporary_client_tick_driver", "--preflightOnly", "--plan=" + JSON.stringify(plan)
  ], { encoding: "utf8", timeout: 60000, maxBuffer: 2 * 1024 * 1024 });
  assert.equal(generated.error, undefined);
  assert.equal(generated.status, 0, generated.stdout + "\n" + generated.stderr);
  const contract = JSON.parse(generated.stdout).result.planContract;
  assert.ok(contract && !Array.isArray(contract));
  const artifact = path.join(project, "contract.json");
  writeFileSync(artifact, JSON.stringify(contract));
  const accepted = check(project, "contract.json", 0);
  assert.equal(accepted.ok, true);
  assert.deepEqual(accepted.stepIds, ["step-001", "step-002", "step-003"]);
  writeFileSync(artifact, JSON.stringify({ ...contract, schema: "invalid" }));
  const rejected = check(project, "contract.json", 1);
  assert.equal(rejected.ok, false);
  assert.notEqual(rejected.code, "STEP_CONTRACT_VERIFIER_UNAVAILABLE");
});
