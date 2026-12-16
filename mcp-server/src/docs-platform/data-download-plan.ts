import { createHash } from "node:crypto";
import { closeSync, lstatSync, openSync, readSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { officialSummariesDir } from "../loader-api/keys.js";
import { detectModProject } from "../platform-pack/detect.js";
import { isResolvedInside, resolveDataDir } from "../utils/path.js";
import { ALL_DOC_PLATFORMS, PLATFORM_DOC_SUBDIR, type Platform } from "./platforms.js";

export interface DataDownloadPlanInput {
  projectPath?: string;
  platform?: string;
  version?: string;
  intent?: "docs" | "api" | "mappings" | "develop" | "playtest";
  dataRoot?: string;
}

type State = "available" | "missing" | "not_applicable" | "unverified";
const catalogue = "https://github.com/guguzea/MC-AI-Coding-Assistant-Tool";
const hashBudget = 32 * 1024 * 1024;

export function planDataDownload(input: DataDownloadPlanInput = {}) {
  const common = { planningOnly: true, downloaded: false, networkUsed: false, perFileRemoteAvailability: "unverified" };
  const fail = (code: string, message: string) => ({
    ...common, ok: false, complete: false, code, message, capabilities: [], artifacts: [],
  });
  const intent = input.intent ?? "develop";
  if (!["docs", "api", "mappings", "develop", "playtest"].includes(intent)) {
    return fail("INVALID_INTENT", "Choose docs, api, mappings, develop or playtest.");
  }
  let platform = input.platform?.trim().toLowerCase();
  let version = input.version?.trim();
  if (input.projectPath?.trim()) {
    const detected = detectModProject({ projectPath: input.projectPath });
    if (!detected.ok || !detected.platform || detected.multiLoader) return fail("PROJECT_TARGET_UNVERIFIED", "Project platform was not unambiguously detected; select an explicit platform and version without projectPath.");
    const detectedVersion = detected.minecraftVersion;
    if ((platform && platform !== detected.platform) || (detected.platform !== "bedrock" && version && detectedVersion && version !== detectedVersion)) {
      return fail("PROJECT_TARGET_CONFLICT", "The selection differs from the detected project target; plan for a different target explicitly without projectPath.");
    }
    platform ??= detected.platform;
    version ??= detected.platform === "bedrock" ? "stable" : detectedVersion ?? undefined;
  }
  if (!platform || !ALL_DOC_PLATFORMS.includes(platform as Platform) || !version || !/^(?:\d+(?:\.\d+){1,3}|stable)$/.test(version)) {
    return fail("TARGET_REQUIRED", "Supply a supported platform and an exact version, or stable for a channel-based corpus.");
  }
  if (platform === "bedrock" && version !== "stable") {
    return fail("BEDROCK_CHANNEL_REQUIRED", "Bedrock corpus is stable-channel data, not an exact engine-version snapshot. Use version=stable; this does not certify compatibility with your engine version.");
  }
  if (version === "stable" && !["bedrock", "paper", "paper-api", "spigot"].includes(platform)) {
    return fail("EXACT_VERSION_REQUIRED", "This Java loader requires an explicit MC version.");
  }
  const selected = { platform, version, intent, projectPath: input.projectPath, versionKind: version === "stable" ? "channel" : "exact" };
  const root = resolve(input.dataRoot ?? resolveDataDir());
  const artifacts = new Map<string, {
    path: string; scope: "data" | "bundled"; state: State; localBytes: number | null;
    localSha256: string | null; remoteBytes: null; remoteSha256: null; source: string; note?: string;
  }>();
  const capabilities: { name: string; required: boolean; state: State; paths: string[]; note?: string }[] = [];
  let bytesToHash = hashBudget;

  function localFile(base: string, rel: string, scope: "data" | "bundled" = "data") {
    const key = scope + ":" + rel;
    const old = artifacts.get(key);
    if (old) return old;
    const item: NonNullable<ReturnType<typeof artifacts.get>> = {
      path: rel, scope, state: "missing", localBytes: null, localSha256: null,
      remoteBytes: null, remoteSha256: null, source: catalogue,
    };
    artifacts.set(key, item);
    const candidate = resolve(base, rel);
    try {
      if (!isResolvedInside(base, candidate)) {
        item.state = "unverified"; item.note = "Path is outside the data root."; return item;
      }
      const stat = lstatSync(candidate);
      if (!stat.isFile() || !isResolvedInside(realpathSync(base), realpathSync(candidate)) || stat.size === 0) {
        item.state = "unverified"; item.note = "Not a nonempty regular file under the data root."; return item;
      }
      item.localBytes = stat.size;
      item.state = "available";
      if (stat.size <= bytesToHash) {
        const fd = openSync(candidate, "r");
        try {
          const hash = createHash("sha256");
          const buffer = Buffer.alloc(64 * 1024);
          let total = 0;
          for (let n; total <= stat.size && (n = readSync(fd, buffer, 0, buffer.length, null)) > 0;) {
            hash.update(buffer.subarray(0, n)); total += n;
          }
          if (total === stat.size) item.localSha256 = hash.digest("hex");
          else { item.state = "unverified"; item.localBytes = null; }
        } finally { closeSync(fd); }
        bytesToHash -= stat.size;
      } else item.note = "Local hash omitted: read budget. No remote checksum is asserted.";
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") item.state = "unverified";
    }
    return item;
  }
  function cap(name: string, paths: string[], state: State, note?: string, required = true) {
    capabilities.push({ name, paths, state, note, required });
  }
  function indexedCorpus(name: string, dir: string, companions: string[] = []) {
    const indexPath = dir + "/index-l0.json";
    const index = localFile(root, indexPath);
    const paths = [indexPath, ...companions];
    const items = companions.map(p => localFile(root, p));
    if (index.state !== "available") return cap(name, paths, index.state, "Page list requires the local index. Remote per-file availability is not proven.");
    try {
      if (index.localBytes === null || index.localBytes > 8 * 1024 * 1024) throw new Error("index too large");
      const rows: unknown = JSON.parse(readFileSync(resolve(root, indexPath), "utf8"));
      if (!Array.isArray(rows) || !rows.length || rows.length > 5000) throw new Error("Invalid or oversized page index");
      const seen = new Set<string>();
      for (const row of rows) {
        if (typeof row?.id !== "string" || !row.id.startsWith(version + "/") ||
          (row.version !== undefined && row.version !== version)) throw new Error("Version-mismatched index row");
        const stem = row.id.slice(version!.length + 1);
        if (!stem.split("/").every((s: string) => s !== "." && s !== ".." && /^[\w.$~-]+$/.test(s))) throw new Error("Invalid index path");
        const leaf = dir + "/processed/" + (platform === "bedrock" ? stem : stem.replaceAll("/", "_")) + ".md";
        if (seen.has(leaf)) throw new Error("Duplicate indexed page");
        seen.add(leaf);
      }
      for (const p of seen) { paths.push(p); items.push(localFile(root, p)); }
      const state = items.some(x => x.state === "missing") ? "missing" : items.some(x => x.state === "unverified") ? "unverified" : "available";
      cap(name, paths, state, "Local indexed Markdown and required companions; this does not validate page claims.");
    } catch { cap(name, paths, "unverified", "Cannot enumerate pages from the local index."); }
  }
  const base = platform + "_" + version;
  const docs = base + "/" + PLATFORM_DOC_SUBDIR[platform as Platform] + "/" + version;
  const server = ["paper", "paper-api", "spigot"].includes(platform);
  // Only request an optional mapping slice when its capability is asked for.
  const wants = (key: string) => intent === key || (intent === "develop" && key !== "mappings");
  if (wants("docs")) indexedCorpus("docs", docs);
  if (wants("api")) {
    if (platform === "bedrock") {
      const dir = "bedrock_stable/bedrock-scriptapi/stable";
      indexedCorpus("script-api", dir, [dir + "/scriptapi-typed.json"]);
    } else if (server) indexedCorpus("api", platform === "paper" ? "paper-api_" + version + "/paper-javadoc/" + version : docs);
    else {
      const name = version + "-" + platform + ".json";
      const file = localFile(officialSummariesDir(), name, "bundled");
      cap("loader-api-summary", [name], file.state, "Bundled loader signature summary, not vanilla or optional mod API coverage.");
      if (platform === "fabric") {
        const api = version + "-fabric-api.json";
        cap("fabric-api-summary", [api], localFile(officialSummariesDir(), api, "bundled").state,
          "Distinct Fabric API signature summary for mod authors; loader signatures alone do not cover it.");
      }
    }
  }
  if (intent === "develop" && platform === "bedrock") {
    cap("java-mappings", [], "not_applicable", "Bedrock Script API does not use Java mappings.", false);
  }
  if (wants("mappings")) {
    if (platform === "bedrock" || server) cap("java-mappings", [], "not_applicable", "This target does not use this Java mapping slice.", intent === "mappings");
    else {
      const name = base + "/mappings/yarn-mappings.sqlite";
      const file = localFile(root, name);
      cap("yarn-mapping-index", [name], file.state, "Exact-version Yarn SQLite slice only; no promise of other namespaces.");
    }
  }
  if (intent === "playtest") {
    indexedCorpus("docs", docs);
    cap("playtest-runtime", [], "unverified", "A data plan cannot establish a compatible game, loader runtime, or test evidence.");
  }
  const complete = capabilities.length > 0 && capabilities.every(c => !c.required || c.state === "available");
  const files = [...artifacts.values()];
  return {
    ...common, ok: complete, complete, selection: selected, dataRoot: root, capabilities, artifacts: files,
    coverage: {
      required: capabilities.filter(c => c.required).length,
      availableRequired: capabilities.filter(c => c.required && c.state === "available").length,
      listedFiles: files.length,
      filesWithKnownLocalBytes: files.filter(f => f.localBytes !== null).length,
      knownLocalBytes: files.reduce((sum, f) => sum + (f.localBytes ?? 0), 0),
      totalRemoteBytes: null,
    },
    note: "Offline inventory only. A repository source is not a confirmed file-download URL; local hashes are not upstream checksums. Nothing was downloaded or installed.",
  };
}
