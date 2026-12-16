import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { basename, dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("./dist/cli.js", import.meta.url));
const current = "c6345e61-89dd-4c60-8cd7-846254b50ecc";
const previous = "22d11b06-469e-46e9-9ed9-146f7cf1c602";
const expectLine = "step-002 expected slot=-1 inventory=1";
const passLine = "[QA] gui_transfer passed round=" + current + " " + expectLine + " actual slot=-1 inventory=1";
const unverifiedLine = "[QA] gui_transfer gui_transfer_unverified round=" + current + " " + expectLine + " no stable handled screen";

test("real CLI preserves current-round GUI evidence and nonpass states", { timeout: 120_000 }, () => {
  const parent = realpathSync.native(os.tmpdir());
  const dir = mkdtempSync(join(parent, "mc-gui-evidence-"));
  const env = { ...process.env, MC_SKILL_PLAYTEST_ROOT: dir, MC_SKILL_PLAYTEST_ALLOW: "1" };

  function fixture(options = {}) {
    const { done = true, lines = [], ids = ["step-002"], round = current, running = false, reason = "terminal test", extraIntentFailures = [] } = options;
    const code = done ? 0 : 1;
    writeFileSync(join(dir, "state.json"), JSON.stringify({ roundId: round, plan: { steps: 3, done: done ? 3 : 1 } }));
    writeFileSync(join(dir, "round-status.json"), JSON.stringify({ roundId: round, phase: running ? "running" : "complete", ...(running ? {} : { exitCode: code }) }));
    writeFileSync(join(dir, "rounds.jsonl"), JSON.stringify({
      round: 1, roundId: round, ok: done, steps: 3, done: done ? 3 : 1,
      ...(ids ? { guiTransferStepIds: ids } : {}), intentLog: extraIntentFailures, detail: reason,
    }) + "\n");
    writeFileSync(join(dir, "exit-code.txt"), code + "\n");
    writeFileSync(join(dir, "qa.log"), [
      "[QA] ROUND 1 START", ...lines, "[QA] RESULT " + round, "[QA] " + (done ? "DONE ::" : "ERROR:") + " [round 1] " + reason,
    ].join("\n") + "\n");
  }
  function read(expected) {
    const p = spawnSync(process.execPath, [cli, "inspect_playtest_evidence", "--evidenceDir=" + dir], {
      env, encoding: "utf8", maxBuffer: 4 * 1024 * 1024, timeout: 30_000,
    });
    assert.equal(p.error, undefined);
    assert.equal(p.status, expected === "pass" ? 0 : 1, p.stdout + p.stderr);
    const out = JSON.parse(p.stdout);
    assert.equal(out.success, expected === "pass");
    assert.equal(out.result.verdict, expected);
    return out.result;
  }
  try {
    fixture({ lines: [passLine] });
    const pass = read("pass").artifacts.guiTransfers;
    assert.deepEqual(pass.requiredIds, ["step-002"]);
    assert.deepEqual(pass.records[0].actual, { slot: -1, inventory: 1 });
    assert.equal(pass.records[0].roundId, current);

    fixture({ lines: [passLine.replace(current, previous)] });
    assert.deepEqual(read("inconclusive").artifacts.guiTransfers.records, []);

    fixture({ lines: [] });
    assert.deepEqual(read("inconclusive").artifacts.guiTransfers.missingIds, ["step-002"]);

    fixture({ lines: [passLine.replace(" actual slot=-1 inventory=1", " actual slot=0 inventory=0")] });
    assert.equal(read("inconclusive").artifacts.guiTransfers.state, "unverified");

    fixture({ lines: [passLine, passLine] });
    read("inconclusive");

    fixture({ lines: [passLine], running: true });
    read("inconclusive");

    for (const code of ["gui_transfer_timeout", "gui_transfer_mismatch"]) {
      const reason = "script failed :: " + code + " :: " + expectLine;
      fixture({ done: false, lines: [passLine.replace(" passed ", " " + code + " ").replace(" actual slot=-1 inventory=1", " actual slot=0 inventory=0")], reason });
      assert.equal(read("fail").artifacts.guiTransfers.records[0].code, code);
    }

    const reason = "script failed :: gui_transfer_unverified :: " + expectLine + " no stable handled screen";
    fixture({ done: false, lines: [unverifiedLine], reason });
    const unverified = read("inconclusive").artifacts.guiTransfers;
    assert.equal(unverified.records[0].status, "unverified");
    assert.equal(unverified.terminalUnverified, true);

    fixture({ done: false, lines: [unverifiedLine], reason, extraIntentFailures: [{ intent: "other", ok: false, failure: "real_failure" }] });
    read("fail"); // GUI observation loss may not cover up a different action's failure.

    fixture({ done: false, lines: [unverifiedLine.replace(current, previous)], reason });
    read("fail"); // A previous round's unverified event cannot downgrade genuine red.

    fixture({ lines: ["[QA] gui class=InventoryScreen clicked=true closed=true"], ids: null });
    assert.equal(read("pass").artifacts.guiTransfers, undefined);
  } finally {
    const full = realpathSync.native(dir);
    if (dirname(full) !== parent || !basename(full).startsWith("mc-gui-evidence-")) throw new Error("Refuse to delete outside fixture directory");
    rmSync(full, { recursive: true, force: true });
  }
});
