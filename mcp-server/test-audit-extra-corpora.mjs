import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const audit = fileURLToPath(new URL("./scripts/audit-data-consistency.mjs", import.meta.url));
const hash = text => createHash("sha256").update(text).digest("hex");
function put(p, value) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, typeof value === "string" ? value : JSON.stringify(value));
}
function run(root, ...flags) {
  // Verify the real user entry point and precedence of --data-root over the environment.
  const r = spawnSync(process.execPath, [audit, ...flags], {
    encoding: "utf8", timeout: 30_000, windowsHide: true,
    env: { ...process.env, MC_SKILL_DATA: root },
  });
  assert.equal(r.error, undefined);
  assert.notEqual(r.stdout, "", r.stderr);
  return { rc: r.status, json: JSON.parse(r.stdout) };
}
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "mc-skill-corpora-audit-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function face(root, dir, name, version, pages) {
  const p = join(root, dir, name, version);
  const index = pages.map(({ name: key, text, ...row }) => {
    put(join(p, "processed", ...key.split("/")) + ".md", text);
    return { id: version + "/" + key, version, ...row };
  });
  put(join(p, "index-l0.json"), index);
  return p;
}
const checks = report => new Set(report.json.issues.map(x => x.check));

test("Bedrock audits the two independent families and verifies declared names, hashes and pointers", t => {
  const root = fixture(t);
  const guideUrl = "https://learn.microsoft.com/en-us/minecraft/creator/documents/behaviorpack";
  const guideText = "> 来源：" + guideUrl + "\n\n# Pack\n";
  const g = face(root, "bedrock_stable", "bedrock-docs", "stable", [
    { name: "pack", label: "Pack", url: guideUrl, text: guideText, sha256: hash(guideText) },
  ]);
  put(join(g, "fingerprints.json"), { [guideUrl]: { documentId: "fixture" } });
  const pkg = "@minecraft/server", pin = "2.9.0";
  const dts = "https://unpkg.com/" + pkg + "@" + pin + "/index.d.ts";
  const row = (name, slug) => {
    const text = "> 来源：" + dts + "\n> " + pkg + "@" + pin + "\n\n# " + name + "\n";
    return { name: "scriptapi/" + slug, label: name + " (const) — " + pkg + "@" + pin, url: "https://www.npmjs.com/package/" + pkg + "/v/" + pin, text, sha256: hash(text) };
  };
  const s = face(root, "bedrock_stable", "bedrock-scriptapi", "stable", [row("System", "System"), row("system", "system~1a327e")]);
  const meta = {
    pkg, version: pin, sourceUrl: dts, sha256: hash("synthetic declaration reference"),
    decls: [{ name: "System", kind: "const" }, { name: "system", kind: "const" }],
  };
  put(join(s, "scriptapi-typed.json"), meta);
  const clean = run(root, "--platform=bedrock");
  assert.equal(clean.rc, 0, JSON.stringify(clean.json.issues));
  assert.deepEqual(clean.json.coverage[0].corpora.map(c => [c.face, c.indexed, c.readable]), [
    ["bedrock-docs", 1, 1], ["bedrock-scriptapi", 2, 2],
  ]);
  const selected = run(root, "--platform=bedrock", "--version=bedrock_stable/bedrock-scriptapi");
  assert.equal(selected.rc, 0);
  assert.deepEqual(selected.json.coverage[0].corpora.map(c => c.face), ["bedrock-scriptapi"]);

  put(join(s, "scriptapi-typed.json"), { ...meta, decls: [{ name: "Wrong", kind: "const" }] });
  put(join(g, "processed", "pack.md"), guideText + "changed");
  put(join(g, "fingerprints.json"), {});
  const broken = run(root, "--platform=bedrock");
  assert.equal(broken.rc, 1);
  for (const key of ["X-scriptapi-declaration-ref", "X-bedrock-page-sha256", "X-bedrock-fingerprint-ref"]) {
    assert.ok(checks(broken).has(key), key);
  }
  const partial = run(root);
  assert.equal(partial.rc, 1);
  assert.equal(partial.json.coverage.find(x => x.platform === "paper-api").status, "missing");
});

test("Paper tutorial source paths, symbol references and unlinked index pages have their own semantics", t => {
  const root = fixture(t);
  const page = (name, rel, slug) => {
    const url = slug ? "https://docs.papermc.io/" + slug + "/" : "";
    return { name, label: name, url, text: [
      "---", "source: papermc/docs@main:src/content/docs/paper/dev/" + rel,
      "slug: " + JSON.stringify(slug), "sourceUrl: " + JSON.stringify(url), "---", "# " + name, "",
    ].join("\n") };
  };
  face(root, "paper_stable", "paper-docs", "stable", [page("index", "index.mdx", ""), page("guide", "guide.md", "paper/dev/guide")]);
  put(join(root, "paper_stable", "meta.json"), {
    platform: "paper", source: "https://github.com/papermc/docs",
    counts: { pages: 2, l0Entries: 2, uniqueSymbols: 1 },
    pages: [{ rel: "index.mdx", title: "index", slug: "" }, { rel: "guide.md", title: "guide", slug: "paper/dev/guide" }],
  });
  const sym = join(root, "paper_stable", "symbols.json");
  put(sym, { "org.bukkit.World": ["guide.md"] });
  const good = run(root, "--platform=paper");
  assert.equal(good.rc, 0, JSON.stringify(good.json.issues));
  assert.equal(good.json.coverage[0].corpora[0].repositoryOnlyPages, 1);

  put(sym, { "org.bukkit.World": ["missing.mdx"] });
  const bad = run(root, "--platform=paper");
  assert.equal(bad.rc, 1);
  assert.ok(checks(bad).has("X-paper-symbol-ref"));
});

test("Paper Javadoc and historical Spigot javap cannot be substituted for each other", t => {
  const root = fixture(t);
  const version = "1.20.1";
  const javaDoc = "https://jd.papermc.io/paper/" + version + "/org/bukkit/World.html";
  const jar = "https://repo.papermc.io/repository/maven-public/org/spigotmc/spigot-api/" + version + "-R0.1-SNAPSHOT/spigot-api.jar";
  const doc = (url, kind) => ({ name: "org_bukkit_World", label: "org.bukkit.World", url, text: "---\nsource: " + url + "\nsourceType: " + kind + "\n---\n# World\n" });
  const p = face(root, "paper-api_" + version, "paper-javadoc", version, [doc(javaDoc, "javadoc")]);
  const s = face(root, "spigot_" + version, "spigot-javadoc", version, [doc(jar, "javap")]);
  for (const dir of [p, s]) put(join(dir, "_orphan-report.json"), { version, processedTotal: 1 });
  put(join(p, "meta.json"), { version, asOfVersion: version + "-R0.1-SNAPSHOT" });
  put(join(s, "meta.json"), { version, asOfVersion: version + "-R0.1-SNAPSHOT", jarUrl: jar, jarBytes: 99, jarMd5: "a".repeat(32) });
  for (const platform of ["paper-api", "spigot"]) {
    const r = run(root, "--platform=" + platform, "--version=" + version);
    assert.equal(r.rc, 0, JSON.stringify(r.json.issues));
  }
  put(join(s, "processed", "org_bukkit_World.md"), doc(jar, "javadoc").text);
  put(join(p, "processed", "orphan.md"), "# orphan\n");
  const b1 = run(root, "--platform=spigot", "--version=" + version);
  assert.equal(b1.rc, 1);
  assert.ok(checks(b1).has("X-signature-page-source"));
  const b2 = run(root, "--platform=paper-api", "--version=" + version);
  assert.equal(b2.rc, 1);
  assert.ok(checks(b2).has("X-page-l0-ref"));
});

test("ModLoader processed-only acceptance rejects fake version provenance, bad links and empty L0", t => {
  const root = fixture(t);
  const v = "1.6.4";
  const dest = face(root, "modloader_" + v, "modloader-docs", v, [
    { name: "safe-api", label: "safe-api", url: "modloader/" + v + "/knowledge/common/safe-api.md", text: "# " + v + " Safe API\n" },
  ]);
  const good = run(root, "--platform=modloader", "--version=" + v);
  assert.equal(good.rc, 0);
  assert.equal(good.json.coverage[0].corpora[0].indexed, 1);
  put(join(dest, "processed", "safe-api.md"), "# 1.5.2 safe API\n");
  const wrong = run(root, "--platform=modloader", "--version=" + v);
  assert.equal(wrong.rc, 1);
  assert.ok(checks(wrong).has("X-modloader-provenance"));
  put(join(dest, "index-l0.json"), [{ id: v + "/../bad", version: v, label: "path not a page" }]);
  const bad = run(root, "--platform=modloader", "--version=" + v);
  assert.equal(bad.rc, 1);
  assert.ok(checks(bad).has("X-l0-row"));
  put(join(dest, "index-l0.json"), []);
  const empty = run(root, "--platform=modloader", "--version=" + v);
  assert.equal(empty.rc, 1);
  assert.ok(checks(empty).has("X-l0-empty"));
  const missing = run(root, "--platform=modloader");
  assert.equal(missing.rc, 1);
  assert.deepEqual(missing.json.coverage[0].missingRoots, ["modloader_1.2.5", "modloader_1.5.2"]);
});
