/** Read-only checks for processed document corpora, not Forge-style raw dumps. */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

// Published baseline in src/docs-platform/platforms.ts and the tracked corpus.
// Discovery audits extra versions as well, so adding a version never hides it.
export const EXPECTED_EXTRA_ROOTS = Object.freeze({
  bedrock: ["bedrock_stable"],
  paper: ["paper_stable"],
  "paper-api": ["paper-api_stable", ...["1.12.2", "1.16.5", "1.20.1", "1.21.1", "1.21.4"].map(v => "paper-api_" + v)],
  spigot: ["spigot_stable", ...["1.12.2", "1.16.5", "1.19.4", "1.20.1", "1.20.6", "1.21.1", "1.21.4", "1.21.8"].map(v => "spigot_" + v)],
  modloader: ["modloader_1.2.5", "modloader_1.5.2", "modloader_1.6.4"],
});

const FACE_BY_PLATFORM = {
  bedrock: ["bedrock-docs", "bedrock-scriptapi"],
  paper: ["paper-docs"],
  "paper-api": ["paper-javadoc"],
  spigot: ["spigot-javadoc"],
  modloader: ["modloader-docs"],
};
export const EXTRA_PLATFORMS = Object.keys(FACE_BY_PLATFORM);

export function parseExtraCorpusRoot(name) {
  const m = /^(bedrock|paper-api|paper|spigot|modloader)_(stable|\d+(?:\.\d+){1,3})$/.exec(name);
  if (!m || (m[1] === "modloader" && m[2] === "stable")) return null;
  return { platform: m[1], version: m[2], name, scope: m[2] === "stable" ? "channel" : "version" };
}

function object(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
function nonblank(v) { return typeof v === "string" && !!v.trim(); }
function sha256(v) { return createHash("sha256").update(v).digest("hex"); }

function stats(file) {
  try { return fs.lstatSync(file); }
  catch (err) { if (err.code === "ENOENT") return null; throw err; }
}
function utf8(file) {
  if (!stats(file)?.isFile()) throw new Error("missing or not a regular file");
  return new TextDecoder("utf-8", { fatal: true }).decode(fs.readFileSync(file));
}
function readJson(file, check, issues) {
  try { return JSON.parse(utf8(file)); }
  catch (err) { issues(check, file, "readable UTF-8 JSON", err.message); return undefined; }
}
function markdown(root, issues) {
  const files = new Map();
  const walk = (dir) => {
    if (!stats(dir)?.isDirectory()) throw new Error("missing or not a real directory");
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.md$/i.test(e.name)) {
        if (!e.isFile()) issues("X-page-file", p, "regular Markdown file", "not a regular file");
        else files.set(path.relative(root, p).split(path.sep).join("/"), p);
      }
    }
  };
  try { walk(root); }
  catch (err) { issues("X-processed-directory", root, "readable processed/ directory", err.message); }
  return files;
}
function safeStem(id, version) {
  const prefix = version + "/";
  if (!nonblank(id) || !id.startsWith(prefix)) return null;
  const parts = id.slice(prefix.length).split("/");
  return parts.every(p => /^[\w.$~-]+$/.test(p) && p !== "." && p !== "..") ? parts.join("/") : null;
}
function sourceUrl(value) {
  if (!nonblank(value)) return null;
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !u.username && !u.password ? u : null;
  } catch { return null; }
}
function frontmatter(body, key) {
  if (!/^---\r?\n/.test(body)) return undefined;
  const end = body.split(/\r?\n---(?:\r?\n|$)/, 1)[0];
  const m = end.match(new RegExp("^" + key + ":\\s*(.+?)\\s*$", "m"));
  return m?.[1].replace(/^["']|["']$/g, "");
}

function manifestFor(face, index, root, version, issues) {
  if (face === "bedrock-docs") {
    const file = path.join(root, "fingerprints.json");
    const records = readJson(file, "X-bedrock-fingerprints", issues);
    if (records === undefined) return {};
    if (!object(records)) { issues("X-bedrock-fingerprints", file, "URL-keyed object", typeof records); return {}; }
    const urls = new Set(index.map(row => row?.url).filter(nonblank));
    for (const url of urls) if (!object(records[url])) issues("X-bedrock-fingerprint-ref", file, "fingerprint for " + url, "missing or invalid");
    for (const url of Object.keys(records)) if (!urls.has(url)) issues("X-bedrock-fingerprint-ref", file, "indexed URL", url);
    return {};
  }
  if (face === "bedrock-scriptapi") {
    const file = path.join(root, "scriptapi-typed.json");
    const obj = readJson(file, "X-scriptapi-manifest", issues);
    if (!object(obj)) {
      if (obj !== undefined) issues("X-scriptapi-manifest", file, "manifest object", typeof obj);
      return {};
    }
    if (obj.pkg !== "@minecraft/server" || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(obj.version ?? "") ||
        !/^[0-9a-f]{64}$/.test(obj.sha256 ?? "") || !obj.sourceUrl?.includes(obj.pkg + "@" + obj.version + "/")) {
      issues("X-scriptapi-provenance", file, "package, pinned version, source URL and SHA-256", "missing or inconsistent");
    }
    const declared = new Set();
    if (!Array.isArray(obj.decls) || !obj.decls.length) {
      issues("X-scriptapi-declarations", file, "non-empty declarations", "missing or empty");
    } else {
      for (const decl of obj.decls) {
        if (!nonblank(decl?.name) || declared.has(decl.name)) {
          issues("X-scriptapi-declarations", file, "unique declaration name", decl?.name ?? "missing");
        } else declared.add(decl.name);
      }
    }
    const indexed = new Set();
    const declarations = new Map((Array.isArray(obj.decls) ? obj.decls : []).map(d => [d?.name, d]));
    for (const row of index) {
      const name = typeof row?.label === "string" ? /^([^ ]+) \([^)]+\) /.exec(row.label)?.[1] : undefined;
      const slug = safeStem(row?.id, version);
      const usableSlug = slug === "scriptapi/" + name ||
        (slug?.startsWith("scriptapi/" + name + "~") && /^[a-f0-9]{6}$/.test(slug.slice(-6)) &&
          slug.length === "scriptapi/".length + name.length + 7 &&
          [...declared].some(other => other !== name && other.toLowerCase() === name.toLowerCase()));
      const decl = declarations.get(name);
      if (!name || !decl || indexed.has(name) || !usableSlug ||
          !row.label.startsWith(name + " (" + decl.kind + ") ")) {
        issues("X-scriptapi-declaration-ref", file, "L0 row matches a unique declaration name/kind (including recorded case-safe slugs)", String(row?.id));
      } else indexed.add(name);
    }
    for (const key of declared) if (!indexed.has(key)) issues("X-scriptapi-declaration-ref", file, "L0 row for " + key, "missing");
    return { typed: obj };
  }
  if (face === "paper-docs") {
    const file = path.resolve(root, "../..", "meta.json");
    const obj = readJson(file, "X-paper-tutorial-manifest", issues);
    const pages = new Map();
    if (!object(obj) || obj.platform !== "paper" || !sourceUrl(obj.source) || !Array.isArray(obj.pages) ||
        obj.pages.length !== index.length || obj.counts?.pages !== index.length ||
        (obj.counts?.l0Entries !== undefined && obj.counts.l0Entries !== index.length)) {
      issues("X-paper-tutorial-manifest", file, "Paper source and " + index.length + " manifest pages", "missing or inconsistent");
    } else {
      for (const p of obj.pages) {
        if (typeof p?.rel !== "string" || !/^(?:[\w.-]+\/)*[\w.-]+\.mdx?$/.test(p.rel) ||
            p.rel.split("/").some(part => part === "." || part === "..") ||
            typeof p.slug !== "string" || !nonblank(p.title) || pages.has(p.rel)) {
          issues("X-paper-tutorial-manifest", file, "unique repository page path, slug and title", String(p?.rel));
        } else pages.set(p.rel, p);
      }
    }
    const symbolsPath = path.resolve(root, "../..", "symbols.json");
    const symbols = readJson(symbolsPath, "X-paper-symbol-index", issues);
    if (!object(symbols)) {
      if (symbols !== undefined) issues("X-paper-symbol-index", symbolsPath, "symbol-to-source-path object", typeof symbols);
    } else {
      if (obj?.counts?.uniqueSymbols !== Object.keys(symbols).length) {
        issues("X-paper-symbol-index", symbolsPath, "manifest symbol count", String(Object.keys(symbols).length));
      }
      for (const [symbol, refs] of Object.entries(symbols)) {
        if (!Array.isArray(refs) || refs.length === 0) { issues("X-paper-symbol-index", symbolsPath, "non-empty references for " + symbol, "missing"); continue; }
        for (const ref of refs) {
          if (!pages.has(ref)) issues("X-paper-symbol-ref", symbolsPath, "manifest source page for " + symbol, String(ref));
        }
      }
    }
    return { paperPages: pages, visitedPaperPages: new Set(), repositoryOnlyPages: 0 };
  }
  if (face.endsWith("-javadoc")) {
    const report = path.join(root, "_orphan-report.json");
    const orphan = readJson(report, "X-signature-orphan-report", issues);
    if (orphan !== undefined && (!object(orphan) || orphan.version !== version)) {
      issues("X-signature-version", report, version, String(orphan?.version));
    }
    const meta = path.join(root, "meta.json");
    if (version === "stable" && !stats(meta)) return { orphan };
    const o = readJson(meta, "X-signature-manifest", issues);
    if (o !== undefined && (!object(o) || o.version !== version || !nonblank(o.asOfVersion) ||
        (version !== "stable" && o.asOfVersion !== version && !o.asOfVersion.startsWith(version + "-")))) {
      issues("X-signature-version", meta, "matching version and upstream artifact tag", String(o?.version) + " / " + o?.asOfVersion);
    }
    if (face === "spigot-javadoc" && version !== "stable" && object(o) &&
        (!sourceUrl(o.jarUrl) || !/\.jar$/.test(o.jarUrl) || !/^[0-9a-f]{32}$/.test(o.jarMd5 ?? "") ||
        !Number.isSafeInteger(o.jarBytes) || o.jarBytes <= 0)) {
      issues("X-spigot-artifact-provenance", meta, "versioned jar URL, MD5 provenance and byte count", "missing or invalid");
    }
    return { signature: o, orphan };
  }
  return {};
}

function checkProvenance(face, version, row, body, p, manifest, issues) {
  const u = sourceUrl(row.url);
  if (face === "bedrock-docs" || face === "bedrock-scriptapi") {
    // Git's checkout may convert LF to CRLF; hash the canonical source bytes as the producer did.
    if (!/^[a-f0-9]{64}$/.test(row.sha256 ?? "") || sha256(body.replace(/\r\n/g, "\n")) !== row.sha256) {
      issues("X-bedrock-page-sha256", p, "indexed SHA-256 matches canonical UTF-8 Markdown", String(row.sha256));
    }
    if (face === "bedrock-docs" && (!u || u.hostname !== "learn.microsoft.com" || !body.includes("> 来源：" + row.url))) {
      issues("X-bedrock-guide-source", p, "Learn URL equals the page source header", String(row.url));
    }
    const typed = manifest.typed;
    if (face === "bedrock-scriptapi" && object(typed) &&
        (!u || u.hostname !== "www.npmjs.com" || !u.pathname.endsWith("/v/" + typed.version) ||
        !body.includes(typed.pkg + "@" + typed.version) || !body.includes("> 来源：" + typed.sourceUrl))) {
      issues("X-scriptapi-page-pin", p, "index and Markdown reference the pinned declaration package", String(row.url));
    }
  } else if (face === "paper-docs") {
    const source = frontmatter(body, "source");
    const rel = /^papermc\/docs@[\w.-]+:src\/content\/docs\/paper\/dev\/(.+)$/.exec(source ?? "")?.[1];
    const entry = manifest.paperPages?.get(rel);
    const slug = frontmatter(body, "slug");
    const repoOnly = row.url === "" && entry?.slug === "" && slug === "";
    if (!entry || manifest.visitedPaperPages.has(rel) || slug !== entry.slug ||
        frontmatter(body, "sourceUrl") !== row.url ||
        (!repoOnly && (!u || u.hostname !== "docs.papermc.io" || u.pathname.replace(/\/$/, "") !== "/" + entry.slug))) {
      issues("X-paper-guide-source", p, "matching repository source plus canonical URL when a slug exists", source ?? String(row.url));
    } else {
      manifest.visitedPaperPages.add(rel);
      if (repoOnly) manifest.repositoryOnlyPages++;
    }
  } else if (face === "paper-javadoc" || face === "spigot-javadoc") {
    const paper = face === "paper-javadoc";
    const legacySpigot = !paper && version !== "stable";
    const expectedType = legacySpigot ? "javap" : "javadoc";
    if (!u || frontmatter(body, "sourceType") !== expectedType || frontmatter(body, "source") !== row.url ||
        (paper && (u.hostname !== "jd.papermc.io" || (version !== "stable" && !u.pathname.startsWith("/paper/" + version + "/")))) ||
        (!paper && !legacySpigot && u.hostname !== "hub.spigotmc.org") ||
        (legacySpigot && manifest.signature?.jarUrl !== row.url)) {
      issues("X-signature-page-source", p, expectedType + " with matching version/source evidence", String(row.url));
    }
  } else if (face === "modloader-docs" &&
      (!nonblank(row.url) || !row.url.startsWith("modloader/" + version + "/knowledge/") ||
       !new RegExp("^# [^\\n]*\\b" + version.replaceAll(".", "\\.") + "\\b", "m").test(body))) {
    issues("X-modloader-provenance", p, "matching legacy MC version and local knowledge source", String(row.url));
  }
}

export function auditExtraCorpus(dataRoot, idx) {
  const issues = [];
  const err = (check, at, expected, actual) => issues.push({ check, level: "ERROR", path: at, expected, actual });
  const coverage = [];
  const faces = FACE_BY_PLATFORM[idx.platform];
  const selected = idx.subdir ? faces.filter(face => face === idx.subdir) : faces;
  if (!selected.length) err("X-corpus-scope", path.join(dataRoot, idx.name), faces.join(" | "), idx.subdir);
  for (const face of selected) {
    const root = path.join(dataRoot, idx.name, face, idx.version);
    const before = issues.length;
    let indexed = 0, files = 0, readable = 0, repositoryOnlyPages;
    try {
      if (!stats(path.dirname(root))?.isDirectory() || !stats(root)?.isDirectory()) {
        err("X-corpus-directory", root, "declared corpus/version directory", "missing or not a real directory");
      } else {
        const indexPath = path.join(root, "index-l0.json");
        const index = readJson(indexPath, "X-l0-read", err);
        const processed = markdown(path.join(root, "processed"), err);
        files = processed.size;
        if (!Array.isArray(index) || index.length === 0) err("X-l0-empty", indexPath, "non-empty array of indexed pages", "missing, invalid or empty");
        else {
          indexed = index.length;
          const manifest = manifestFor(face, index, root, idx.version, err);
          const seen = new Set();
          for (const row of index) {
            const stem = safeStem(row?.id, idx.version);
            if (!stem || row.version !== idx.version || !nonblank(row.label)) {
              err("X-l0-row", indexPath, idx.version + "/<page>, version and label", String(row?.id));
              continue;
            }
            const name = stem + ".md";
            if (seen.has(name)) { err("X-l0-duplicate", indexPath, "unique page id", row.id); continue; }
            seen.add(name);
            const file = processed.get(name);
            if (!file) { err("X-l0-page-ref", indexPath, "processed/" + name, "missing"); continue; }
            try {
              const body = utf8(file);
              if (!body.trim()) { err("X-page-empty", file, "non-empty Markdown", "empty"); continue; }
              readable++;
              checkProvenance(face, idx.version, row, body, file, manifest, err);
            } catch (e) { err("X-page-read", file, "readable UTF-8 Markdown", e.message); }
          }
          for (const [name, file] of processed) if (!seen.has(name)) err("X-page-l0-ref", file, "L0 entry for processed/" + name, "missing");
          if (manifest.paperPages) {
            for (const rel of manifest.paperPages.keys()) if (!manifest.visitedPaperPages.has(rel)) err("X-paper-guide-ref", indexPath, "manifest page " + rel, "no matching processed page");
            repositoryOnlyPages = manifest.repositoryOnlyPages;
          }
          if (Number.isInteger(manifest.orphan?.processedTotal) && manifest.orphan.processedTotal !== files) {
            err("X-signature-count", path.join(root, "_orphan-report.json"), String(files), String(manifest.orphan.processedTotal));
          }
        }
      }
    } catch (e) {
      err("X-corpus-read", root, "readable corpus", e.message);
    }
    coverage.push({
      face, version: idx.version, status: issues.length === before ? "checked" : "failed",
      indexed, processed: files, readable,
      ...(repositoryOnlyPages === undefined ? {} : { repositoryOnlyPages }),
      notApplicable: ["Forge raw/processed and Java mapping gates"],
    });
  }
  return { issues, coverage };
}
