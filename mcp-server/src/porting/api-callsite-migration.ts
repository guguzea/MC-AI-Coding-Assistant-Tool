import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { extname, isAbsolute, join, relative } from "node:path";
import { officialSummariesDir } from "../loader-api/keys.js";
import type { LoaderApiSummary, MethodInfo } from "../loader-api/types.js";

export interface ApiMigrationOptions {
  projectPath: string;
  sourcePlatform: string;
  sourceVersion: string;
  targetPlatform: string;
  targetVersion: string;
  sourceMapping?: string;
  targetMapping?: string;
  maxApiCallSites?: number;
}

const scopes = new Set(["forge", "neoforge", "fabric", "quilt", "liteloader", "rift", "modloader"]);
const edition = /^\d+(?:\.\d+){1,3}$/;
const fileCap = 200;
const byteCap = 256 * 1024;
const directoryCap = 1500;
const entryCap = 12000;
const checkType = (type: string) => type.trim().replace(/^java\.lang\.String$/, "String");
const loaderOwner = /^(?:net\.(?:minecraft|minecraftforge|neoforged|fabricmc|quiltmc)|org\.quiltmc|com\.mumfrey|org\.dimdev)\./;
const identifier = /^[A-Za-z_$][\w$]*$/;
const samePath = (a: string, b: string) => process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;

interface Token { value: string; offset: number }
function tokens(text: string): Token[] {
  // Recognize literals before comment markers so neither contributes fake calls.
  const lexical = /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|"""[\s\S]*?(?<!\\)(?:"""|$)|"(?:\\[\s\S]|[^"\\\r\n])*(?:"|(?=\r|\n|$))|'(?:\\[\s\S]|[^'\\\r\n])*(?:'|(?=\r|\n|$))|[A-Za-z_$][\w$]*|\d+(?:\.\d+)?[LlfFdD]?|[^\s]/g;
  return [...text.matchAll(lexical)].filter(m => !m[0].startsWith("//") && !m[0].startsWith("/*"))
    .map(m => ({ value: m[0], offset: m.index! }));
}

function literalType(tokens: string[]): string | null {
  if (tokens.length !== 1) return null;
  const [value] = tokens;
  if (/^"(?:\\.|[^"\\])*"$/.test(value)) return "String";
  if (value.startsWith("'") && value.endsWith("'")) return "char";
  if (value === "true" || value === "false") return "boolean";
  // Restrict the proof to unambiguous small decimal literals.
  if (/^(?:0|[1-9]\d{0,8})$/.test(value)) return "int";
  if (/^(?:0|[1-9]\d{0,8})[lL]$/.test(value)) return "long";
  return null;
}

function scanCalls(text: string) {
  const ts = tokens(text), s = ts.map(t => t.value);
  const imports = new Map<string, Set<string>>();
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== "import" || s[i + 1] === "static") continue;
    let j = i + 1;
    while (identifier.test(s[j] ?? "") && s[j + 1] === ".") j += 2;
    if (!identifier.test(s[j] ?? "") || s[j + 1] !== ";") continue;
    const name = s[j];
    const fqcn = s.slice(i + 1, j + 1).join("");
    const set = imports.get(name) ?? new Set<string>();
    set.add(fqcn);
    imports.set(name, set);
  }
  const ambiguous = new Set<string>();
  const unqualified = new Set<string>();
  for (let i = 0; i < s.length; i++) {
    // Any non-qualified occurrence could be a conflicting declaration or use.
    // Refuse to guess whether an imported name is shadowed in that scope.
    if (s[i + 1] !== ".") unqualified.add(s[i]);
    if (imports.has(s[i]) && s[i - 1] !== "." && s[i + 1] !== ".") ambiguous.add(s[i]);
  }

  const lines = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") lines.push(i + 1);
  function lineOf(offset: number) {
    let lo = 0, hi = lines.length;
    while (lo + 1 < hi) {
      const center = (lo + hi) >>> 1;
      if (lines[center] <= offset) lo = center; else hi = center;
    }
    return lo + 1;
  }
  const calls: Array<{ owner: string; method: string; line: number; arguments: Array<string | null>; ambiguousReceiver: boolean }> = [];
  for (let i = 0; i < s.length - 3; i++) {
    if (!identifier.test(s[i]) || s[i - 1] === "." || s[i - 1] === "new" || s[i + 1] !== ".") continue;
    let j = i + 2;
    while (identifier.test(s[j] ?? "") && s[j + 1] === ".") j += 2;
    if (!identifier.test(s[j] ?? "") || s[j + 1] !== "(") continue;
    const parts = s.slice(i, j - 1).join("");
    const candidates = imports.get(parts);
    const owner = candidates?.size === 1 ? [...candidates][0] : parts;
    if (!loaderOwner.test(owner)) continue;
    const args: string[][] = [];
    let current: string[] = [], end = j + 2, depth = 0;
    for (; end < s.length; end++) {
      const t = s[end];
      if (t === ")" && depth === 0) break;
      if (t === "," && depth === 0) { args.push(current); current = []; continue; }
      if (["(", "{", "["].includes(t)) depth++;
      if ([")", "}", "]"].includes(t)) depth--;
      if (depth < 0 || t === ";") break;
      current.push(t);
    }
    if (s[end] !== ")" || depth !== 0) continue;
    if (current.length || args.length) args.push(current);
    calls.push({ owner, method: s[j], line: lineOf(ts[i].offset), arguments: args.map(literalType),
      ambiguousReceiver: ambiguous.has(parts) || (parts.includes(".") && unqualified.has(s[i])) });
  }
  return calls;
}

function snapshots(platform: string, version: string) {
  const name = version + "-" + platform;
  return (platform === "fabric" ? [name + "-api", name] : [name]).flatMap(key => {
    try {
      const file = join(officialSummariesDir(), key + ".json");
      if (!lstatSync(file).isFile()) return [];
      const data = JSON.parse(readFileSync(file, "utf8")) as LoaderApiSummary;
      if ((data.version ?? data.minecraftVersion) !== version || typeof data.mapping !== "string" ||
          !Array.isArray(data.classes) || data.invalid || data.skippedExpansion) return [];
      return [{ key, data, evidence: { scope: "bundled-loader-summary", path: "mcp-server/data/loader-api-summaries/" + key + ".json",
        version, platform, mapping: data.mapping, mappingsVersion: data.mappingsVersion ?? null,
        sourceJarSha256: data.sourceJarSha256 ?? null } }];
    } catch { return []; }
  });
}

type Snapshot = ReturnType<typeof snapshots>[number];
function locate(items: Snapshot[], owner: string, mapping?: string) {
  const owners = items.flatMap(snapshot => (snapshot.data.classes ?? []).filter(c => c.fqcn === owner && !c.parseError)
    .map(c => ({ snapshot, c })));
  const hits = owners.filter(o => !mapping || o.snapshot.data.mapping === mapping);
  return hits.length === 1 ? hits[0] : null;
}

function matching(methods: MethodInfo[], name: string, args: Array<string | null>) {
  const named = methods.filter(m => m.name === name);
  if (args.some(a => !a) || named.some(m => m.parameters.some(p => !p.type || p.type === "?" || p.type.includes("...")))) return [];
  return named.filter(m => m.parameters.length === args.length &&
    m.parameters.every((p,i) => checkType(p.type) === args[i]));
}

export async function inspectApiMigration(input: ApiMigrationOptions) {
  const limitations = [
    "Only explicit imported or fully qualified Java static calls with zero arguments or supported literals are resolved.",
    "Instance calls, method references, Kotlin, inherited members, Java overload conversions and namespace translations are not resolved.",
    "This compares declarations present in bundled loader summaries, not compilation or runtime behavior. Absence is not evidence of removal.",
  ];
  const callSites: Array<Record<string, unknown>> = [];
  const counts = { retained: 0, changed: 0, unknown: 0, javaFiles: 0, skippedFiles: 0 };
  const result = (status: "complete" | "partial" | "invalid" | "unsupported", reason?: string) => ({
    status, reason, callSites, counts, limitations,
    source: { platform: input.sourcePlatform, version: input.sourceVersion, mapping: input.sourceMapping ?? null },
    target: { platform: input.targetPlatform, version: input.targetVersion, mapping: input.targetMapping ?? null },
  });
  if (!scopes.has(input.sourcePlatform) || !scopes.has(input.targetPlatform)) return result("unsupported", "JAVA_LOADER_REQUIRED");
  if (!edition.test(input.sourceVersion) || !edition.test(input.targetVersion) || !isAbsolute(input.projectPath)) {
    return result("invalid", "EXACT_VERSION_AND_ABSOLUTE_PROJECT_REQUIRED");
  }
  const cap = Math.min(200, Math.max(1, Math.floor(input.maxApiCallSites ?? 60)));
  if (!Number.isFinite(cap)) return result("invalid", "INVALID_CALL_SITE_LIMIT");
  try {
    if (!lstatSync(input.projectPath).isDirectory()) return result("invalid", "PROJECT_DIRECTORY_REQUIRED");
    const root = realpathSync(input.projectPath);
    const children: Array<{ path: string; depth: number }> = [{ path: root, depth: 0 }];
    const source = snapshots(input.sourcePlatform, input.sourceVersion);
    const target = snapshots(input.targetPlatform, input.targetVersion);
    const excluded = new Set([".git", ".gradle", ".idea", ".vscode", "node_modules", "build", "target", "out", "dist", "run", "runs", "generated"]);
    let truncated = false, directories = 0, entries = 0;
    while (children.length && !truncated) {
      if (++directories > directoryCap) { truncated = true; break; }
      const { path: dir, depth } = children.shift()!;
      if (depth > 16) { truncated = true; break; }
      try {
        if (!samePath(realpathSync(dir), dir) || !lstatSync(dir).isDirectory()) { counts.skippedFiles++; continue; }
        for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name))) {
          if (++entries > entryCap) { truncated = true; break; }
          const path = join(dir, entry.name);
          if (entry.isDirectory()) {
            if (!excluded.has(entry.name) && !entry.name.startsWith(".")) children.push({ path, depth: depth + 1 });
          } else if (entry.name.endsWith(".java") && extname(path) === ".java") {
            if (counts.javaFiles >= fileCap) { truncated = true; break; }
            counts.javaFiles++;
            const st = lstatSync(path);
            if (!entry.isFile() || !st.isFile() || st.size > byteCap || !samePath(realpathSync(path), path)) { counts.skippedFiles++; continue; }
            let text: string;
            try { text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path)); }
            catch { counts.skippedFiles++; continue; }
            // Java performs Unicode escapes before lexing; refuse to interpret a potentially misleading tokenization.
            if (/\\u+[0-9a-fA-F]{4}/.test(text)) { counts.skippedFiles++; continue; }
            for (const call of scanCalls(text)) {
              if (callSites.length >= cap) { truncated = true; break; }
              const a = locate(source, call.owner, input.sourceMapping);
              const b = locate(target, call.owner, input.targetMapping);
              const aa = a ? matching(a.c.methods, call.method, call.arguments) : [];
              const bb = b ? matching(b.c.methods, call.method, call.arguments) : [];
              const am = aa.length === 1 ? aa[0] : null;
              const bm = bb.length === 1 ? bb[0] : null;
              let status: "retained" | "changed" | "unknown" = "unknown", reason = "EXACT_OVERLOAD_NOT_PROVEN";
              if (call.ambiguousReceiver) reason = "RECEIVER_MAY_BE_SHADOWED";
              else if (!a || !b) reason = "EXACT_OWNER_OR_MAPPING_NOT_INDEXED";
              else if (a.snapshot.data.mapping !== b.snapshot.data.mapping) reason = "MAPPING_TRANSLATION_NOT_PROVEN";
              else if (!am?.modifiers.includes("static") || !am.modifiers.includes("public")) reason = "PUBLIC_STATIC_SOURCE_OVERLOAD_NOT_PROVEN";
              else if (bm && !a.c.apiStatusInternal && !b.c.apiStatusInternal) {
                status = checkType(am.returnType) === checkType(bm.returnType) &&
                  bm.modifiers.includes("public") && bm.modifiers.includes("static") ? "retained" : "changed";
                reason = status === "retained" ? "DECLARED_OVERLOAD_RETAINED" : "DECLARED_RETURN_TYPE_OR_ACCESS_CHANGED";
              }
              counts[status]++;
              callSites.push({ file: relative(root,path).replaceAll("\\","/"), line: call.line,
                owner: call.owner, method: call.method, argumentTypes: call.arguments, status, reason,
                sourceEvidence: a ? { ...a.snapshot.evidence, symbol: call.owner, signature: am?.signature ?? null } : null,
                targetEvidence: b ? { ...b.snapshot.evidence, symbol: call.owner, signature: bm?.signature ?? null } : null });
            }
          }
          if (truncated) break;
        }
      } catch { counts.skippedFiles++; }
    }
    if (truncated) limitations.push("Scan stopped at a directory, file, entry or call-site limit.");
    // This is expressly a scoped report, not proof about all Java calls in the project.
    return result(!truncated && !counts.skippedFiles && callSites.length && !counts.unknown ? "complete" : "partial",
      callSites.length ? undefined : "NO_SUPPORTED_CALL_SITES");
  } catch { return result("invalid", "PROJECT_DIRECTORY_UNAVAILABLE"); }
}
