import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const server = dirname(fileURLToPath(import.meta.url));
const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "mc-skill-live-host-")));
const root = join(tmp, "authorized");
const sandboxDir = join(root, "fixture");
const control = join(sandboxDir, "playtest-live");
const outside = join(tmp, "outside");
mkdirSync(control, { recursive: true });
mkdirSync(join(outside, "playtest-live"), { recursive: true });

const env = {
  ...process.env,
  MC_SKILL_PLAYTEST_ALLOW: "1",
  MC_SKILL_PLAYTEST_ROOT: root,
  MC_SKILL_SKIP_DOWNLOAD: "1",
  MC_SKILL_SKIP_DATA_DOWNLOAD: "1",
  MC_SKILL_CACHE: join(tmp, "cache"),
};

const sessionId = randomUUID(), roundId = randomUUID();
const common = { sandboxDir, sessionId, roundId, confirmed: true };
const watch = { ...common, action: "watch" };
const act = { ...common, action: "act", id: "fixture-1", actionSeq: 1,
  observedSeq: 20, key: "forward", ticks: 3, timeoutMs: 1500 };
const file = name => join(control, name);
const read = name => JSON.parse(readFileSync(file(name), "utf8"));
const put = (name, value) => {
  const staged = file("." + randomUUID() + ".tmp");
  writeFileSync(staged, JSON.stringify(value), { flag: "wx" });
  renameSync(staged, file(name));
};
const observation = (fields = {}) => put("observation.json", {
  schema: "mc-skill/playtest-live@1", sessionId, roundId, seq: 20, tick: 40,
  nextActionSeq: 1, phase: "ready", ...fields,
});
async function awaitFile(name) {
  const deadline = Date.now() + 7000;
  while (!existsSync(file(name))) {
    assert.ok(Date.now() < deadline, "fixture did not see " + name);
    await sleep(10);
  }
  return read(name);
}
function cli(q, code, rc, envOverride={}) {
  const flags = Object.entries(q).map(([key, value]) => "--" + key + "=" + value);
  return new Promise((yes, no) => {
    execFile(process.execPath, [join(server, "dist", "cli.js"), "playtest_live", ...flags],
      { cwd: server, env:{...env, ...envOverride}, encoding: "utf8", timeout: 10000, windowsHide: true },
      (error, stdout, stderr) => {
        try {
          assert.equal(error?.code ?? 0, rc, stdout + "\n" + stderr);
          const output = JSON.parse(stdout);
          assert.equal(output.success, rc === 0);
          assert.equal(output.result.code, code);
          yes(output.result);
        } catch (e) { no(e); }
      });
  });
}
const client = new Client({ name: "playtest-live-fixture", version: "1" }, { capabilities: {} });
const transport = new StdioClientTransport({
  command: process.execPath, args: [join(server, "dist", "index.js")],
  cwd: server, env, stderr: "pipe",
});
async function mcp(q, code, failed = false) {
  const output = await client.callTool({ name: "playtest_live", arguments: q });
  assert.equal(output.isError === true, failed, JSON.stringify(output));
  const part = output.content.find(p => p.type === "text");
  assert.ok(part);
  const result = JSON.parse(part.text);
  assert.equal(result.code, code);
  return result;
}
let connected = false;
try {
  observation();
  await cli({ ...watch, sandboxDir: outside }, "LIVE_PATH_OUTSIDE", 1);
  await cli({ ...watch, sessionId: randomUUID() }, "LIVE_SESSION_MISMATCH", 1);
  await cli({ ...act, roundId: randomUUID() }, "LIVE_SESSION_MISMATCH", 1);
  assert.equal(existsSync(file("lease.json")), false);
  assert.equal(existsSync(file("request.json")), false);

  const seen = await cli(watch, "LIVE_OBSERVATION", 0);
  assert.equal(seen.observation.seq, 20);
  assert.equal(seen.runtimeVerification, "observation_only");
  const lease = read("lease.json");
  assert.equal(lease.sessionId, sessionId);
  assert.equal(lease.roundId, roundId);
  assert.ok(Number.isSafeInteger(lease.seq));

  await cli({ ...act, observedSeq: 11 }, "LIVE_STALE_OBSERVATION", 1);
  assert.equal(existsSync(file("request.json")), false);
  const competing = { sessionId, roundId, id: "other-writer", actionSeq: 1 };
  put("request.json", competing);
  await cli(act, "LIVE_CONFLICT", 1);
  assert.deepEqual(read("request.json"), competing);
  unlinkSync(file("request.json"));

  await client.connect(transport);
  connected = true;
  assert.ok((await client.listTools()).tools.some(t => t.name === "playtest_live"));
  const missed = await mcp({ ...act, id: "unobserved", timeoutMs: 50 }, "LIVE_ACTION_NOT_OBSERVED", true);
  assert.equal(missed.runtimeVerification, "unverified");
  assert.equal(read("request.json").id, "unobserved");
  unlinkSync(file("request.json"));

  // Fake producer acts only when the actual MCP process publishes its complete request.
  await Promise.all([
    mcp(act, "LIVE_OBSERVED").then(result => assert.equal(result.receipt.status, "observed")),
    (async () => {
      assert.deepEqual(await awaitFile("request.json"), {
        sessionId, roundId, id: act.id, actionSeq: 1, observedSeq: 20, key: "forward", ticks: 3,
      });
      unlinkSync(file("request.json"));
      observation({ seq: 23, tick: 43, nextActionSeq: 2,
        receipt: { id: act.id, actionSeq: 1, status: "observed" } });
    })(),
  ]);
  const replay = await cli(act, "LIVE_OBSERVED", 0);
  assert.equal(replay.duplicate, true);
  assert.equal(replay.receipt.id, act.id);
  assert.equal(existsSync(file("request.json")), false);
  await cli({ ...act, id: "second-id", actionSeq: 2, observedSeq: 23, timeoutMs: 50 }, "LIVE_ACTION_NOT_OBSERVED", 1);
  assert.equal(read("request.json").id, "second-id");

  await Promise.all([
    cli({ ...common, action: "stop", timeoutMs: 1500 }, "LIVE_STOPPED", 0,{MC_SKILL_PLAYTEST_LIVE_STOP_DIAGNOSTICS:"1"})
      .then(result => {
        assert.equal(result.observation.phase, "stopped");
        const t=result.stopTiming;
        assert.equal(t.gameStoppedTick,44);assert.equal(t.gameStoppedAt,result.observation.observedAt);
        assert.ok(t.publishedAt >= t.enteredAt && t.returnedMs >= t.publishedMs &&
          t.publishedMs >= t.observationVerifiedMs && t.observationVerifiedMs >= t.sandboxVerifiedMs);
      }),
    (async () => {
      assert.deepEqual(await awaitFile("stop.json"), { sessionId, roundId });
      observation({ phase: "stopped", seq: 24, tick: 44, nextActionSeq: 2, observedAt: Date.now() });
    })(),
  ]);
  assert.equal(existsSync(join(outside, "playtest-live", "lease.json")), false);
  console.log("playtest-live actual CLI + MCP fixture: ok (no game/input)");
} finally {
  if (connected) await client.close();
  // tmp is the canonical path returned for this invocation's exclusive mkdtemp.
  rmSync(tmp, { recursive: true, force: true });
}
