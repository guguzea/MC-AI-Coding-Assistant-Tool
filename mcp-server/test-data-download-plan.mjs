import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { planDataDownload } from "./dist/docs-platform/data-download-plan.js";

const root = mkdtempSync(join(tmpdir(), "data-download-plan-"));
const put = (name, contents) => {
  const path = join(root, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
};
const prior = globalThis.fetch;
globalThis.fetch = () => { throw new Error("Planner must not fetch"); };
try {
  const forge = "forge_1.20.1/forge-docs/1.20.1/";
  const page = "# Blocks\n";
  put(forge + "index-l0.json", JSON.stringify([{ id: "1.20.1/blocks", version: "1.20.1" }]));
  const opts = { platform: "forge", version: "1.20.1", intent: "docs", dataRoot: root };
  assert.equal(planDataDownload(opts).capabilities[0].state, "missing");
  put(forge + "processed/blocks.md", page);
  const pass = planDataDownload(opts);
  assert.equal(pass.ok, true);
  assert.equal(pass.coverage.listedFiles, 2);
  assert.equal(pass.coverage.filesWithKnownLocalBytes, 2);
  assert.equal(pass.networkUsed, false);
  assert.equal(pass.downloaded, false);
  const row = pass.artifacts.find(item => item.path.endsWith("blocks.md"));
  assert.equal(row.localBytes, Buffer.byteLength(page));
  assert.equal(row.localSha256, createHash("sha256").update(page).digest("hex"));
  assert.equal(row.remoteBytes, null);
  assert.equal(row.remoteSha256, null);
  assert.equal(planDataDownload({ ...opts, version: "1.20.2" }).ok, false);

  const bedrock = "bedrock_stable/bedrock-scriptapi/stable/";
  put(bedrock + "index-l0.json", JSON.stringify([{ id: "stable/scriptapi/Test", version: "stable" }]));
  put(bedrock + "processed/scriptapi/Test.md", "# Test\n");
  const script = { platform: "bedrock", version: "stable", intent: "api", dataRoot: root };
  assert.equal(planDataDownload(script).ok, false);
  put(bedrock + "scriptapi-typed.json", '{"pkg":"@minecraft/server","version":"2.9.0"}');
  const ready = planDataDownload(script);
  assert.equal(ready.ok, true);
  assert.equal(ready.coverage.listedFiles, 3);
  assert.equal(planDataDownload({ ...script, intent: "mappings" }).capabilities[0].state, "not_applicable");
  assert.equal(planDataDownload({ ...script, intent: "mappings" }).ok, false);
  assert.equal(planDataDownload({ ...script, version: "1.21.1" }).code, "BEDROCK_CHANNEL_REQUIRED");
  put(bedrock + "index-l0.json", JSON.stringify([{ id: "stable/../outside", version: "stable" }]));
  assert.equal(planDataDownload(script).capabilities[0].state, "unverified");
  console.log("test-data-download-plan: ok");
} finally {
  globalThis.fetch = prior;
  rmSync(root, { recursive: true, force: true });
}
