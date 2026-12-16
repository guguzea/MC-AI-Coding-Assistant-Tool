import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { extname, isAbsolute, join, parse, relative, sep } from "node:path";
import { z } from "zod";
import { decodeJavaSaveNbt, SAVE_NBT_MAX_INPUT_BYTES, SaveNbtError, type SaveNbtTag } from "./save-nbt.js";

const ROOT_ENV = "MC_SKILL_SAVE_FIXTURE_ROOT";
const RULE_BYTES = 64 * 1024;
const RESOURCE_ID = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;
const id = z.string().max(256).regex(RESOURCE_ID);
const pathSpec = z.array(z.union([z.string().min(1).max(256), z.number().int().nonnegative().max(199_999)])).min(1).max(24);
const expectedSide = z.object({
  // The release label is caller metadata. The binary DataVersion is checked exactly.
  minecraftVersion: z.string().min(1).max(64).regex(/^[a-zA-Z0-9][a-zA-Z0-9._+-]*$/),
  dataVersion: z.number().int().positive().max(0x7fffffff),
}).strict();
const ruleSpec = z.object({
  schema: z.literal("mc-skill/save-compatibility@1"),
  kind: z.enum(["saved_data", "block_entity"]),
  source: expectedSide,
  target: expectedSide,
  rules: z.array(z.discriminatedUnion("op", [
    z.object({ op: z.literal("preserve"), oldPath: pathSpec, newPath: pathSpec.optional() }).strict(),
    z.object({ op: z.literal("id_rename"), oldPath: pathSpec, newPath: pathSpec.optional(), oldId: id, newId: id }).strict(),
  ])).min(1).max(64),
}).strict();

type PathSpec = z.infer<typeof pathSpec>;
type RuleStatus = "preserved" | "migrated" | "failed" | "unverified";
type Verdict = "passed" | "failed" | "missing_prerequisite" | "unverified";
class FixtureIssue extends Error {
  constructor(public verdict: Exclude<Verdict, "passed">, public code: string, message: string) { super(message); }
}
const digest = (x: Buffer) => createHash("sha256").update(x).digest("hex");
const no = (v: Exclude<Verdict, "passed">, c: string, m: string): never => { throw new FixtureIssue(v, c, m); };
const details = (e: unknown): string => e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300);
const absent = (e: unknown) => (e as NodeJS.ErrnoException)?.code === "ENOENT";
const inside = (root: string, full: string) => {
  const rel = relative(root, full);
  return !!rel && rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
};

function fixtureRoot(): string {
  const configured = process.env[ROOT_ENV];
  const fullyQualified = configured && isAbsolute(configured)
    && !/^[/\\]{2}/.test(configured)
    && (process.platform !== "win32" || /^[A-Za-z]:[/\\]/.test(configured));
  if (!fullyQualified) return no("missing_prerequisite", "FIXTURE_ROOT_REQUIRED", ROOT_ENV + " 必须是已授权的小样本副本目录的绝对路径");
  let root: string;
  try { root = realpathSync.native(configured); }
  catch { return no("missing_prerequisite", "FIXTURE_ROOT_NOT_FOUND", "无法打开已配置的样本目录"); }
  if (root === parse(root).root || !lstatSync(configured).isDirectory() || lstatSync(configured).isSymbolicLink()) {
    return no("missing_prerequisite", "FIXTURE_ROOT_INVALID", "样本根必须为实际目录，不能是盘符根或链接");
  }
  return root;
}

function relativeParts(name: string, extension: ".nbt" | ".json"): string[] {
  const parts = name.split(/[\\/]/);
  if (name.length > 512 || parts.length > 24 || parts.some(p => !p || p === "." || p === ".." || /[:\u0000-\u001f]|[. ]$/.test(p))
    || isAbsolute(name) || extname(parts.at(-1) ?? "").toLowerCase() !== extension) {
    return no("missing_prerequisite", "FIXTURE_PATH_INVALID", "只接受样本根内的相对 " + extension + " 文件名；不能使用绝对路径、..、流名称或链接");
  }
  return parts;
}

function readFixture(root: string, parts: string[], maxBytes: number): { bytes: Buffer; path: string; size: number; sha256: string } {
  const shown = parts.join("/");
  let full = root;
  let fd: number | undefined;
  try {
    for (let i = 0; i < parts.length; i++) {
      full = join(full, parts[i]!);
      const st = lstatSync(full);
      if (st.isSymbolicLink() || (i < parts.length - 1 ? !st.isDirectory() : !st.isFile())) {
        return no("missing_prerequisite", "FIXTURE_KIND_INVALID", shown + " 必须是根内普通文件，不能经过链接");
      }
    }
    const real = realpathSync.native(full);
    if (!inside(root, real)) return no("missing_prerequisite", "FIXTURE_PATH_OUTSIDE", shown + " 不在样本根内");
    const before = lstatSync(full);
    if (before.nlink !== 1 || before.size < 1 || before.size > maxBytes) {
      return no("unverified", "FIXTURE_SIZE_OR_LINK", shown + " 为空、超过大小限制或存在硬链接");
    }
    fd = openSync(full, constants.O_RDONLY | (process.platform === "win32" ? 0 : (constants.O_NOFOLLOW ?? 0)));
    const opened = fstatSync(fd);
    // Do not read until the opened inode agrees with the inspected ordinary file.
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== before.dev || opened.ino !== before.ino
      || opened.size !== before.size || opened.mtimeMs !== before.mtimeMs || !inside(root, realpathSync.native(full))) {
      return no("unverified", "FIXTURE_CHANGED", shown + " 在读取前变化，无法确认文件身份");
    }
    const bytes = Buffer.alloc(opened.size);
    let position = 0;
    while (position < bytes.length) {
      const n = readSync(fd, bytes, position, bytes.length - position, position);
      if (n === 0) return no("unverified", "FIXTURE_CHANGED", shown + " 在读取时被截断");
      position += n;
    }
    const after = fstatSync(fd);
    if (opened.size !== after.size || opened.mtimeMs !== after.mtimeMs || opened.ctimeMs !== after.ctimeMs) {
      return no("unverified", "FIXTURE_CHANGED", shown + " 在读取时发生变化");
    }
    return { bytes, path: shown, size: bytes.length, sha256: digest(bytes) };
  } catch (e) {
    if (e instanceof FixtureIssue) throw e;
    return unreadableFixture(e, shown);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
function unreadableFixture(e: unknown, name: string): never {
  return no("missing_prerequisite", absent(e) ? "FIXTURE_NOT_FOUND" : "FIXTURE_UNREADABLE", "无法读取显式样本：" + name);
}

function child(tag: SaveNbtTag | undefined, key: string | number): SaveNbtTag | undefined {
  if (tag?.type === "compound" && typeof key === "string" && Object.hasOwn(tag.value, key)) return tag.value[key];
  if (tag?.type === "list" && typeof key === "number") return tag.value[key];
  return undefined;
}
function at(tag: SaveNbtTag, path: PathSpec): SaveNbtTag | undefined {
  let cursor: SaveNbtTag | undefined = tag;
  for (const key of path) cursor = child(cursor, key);
  return cursor;
}
function same(a: SaveNbtTag, b: SaveNbtTag): boolean {
  if (a.type !== b.type) return false;
  if (a.type === "compound" && b.type === "compound") {
    const keys = Object.keys(a.value);
    return keys.length === Object.keys(b.value).length && keys.every(k => Object.hasOwn(b.value, k) && same(a.value[k]!, b.value[k]!));
  }
  if (a.type === "list" && b.type === "list") return a.elementType === b.elementType
    && a.value.length === b.value.length && a.value.every((x, i) => same(x, b.value[i]!));
  if (Array.isArray(a.value) && Array.isArray(b.value)) {
    const right: readonly unknown[] = b.value;
    return a.value.length === right.length && a.value.every((x, i) => Object.is(x, right[i]));
  }
  return Object.is(a.value, b.value);
}

type Input = { oldSaveSample?: string; newSaveSample?: string; saveRulesPath?: string; projectPath?: string; platform?: string };
type Check = {
  rule: number; op: "preserve" | "id_rename"; oldPath: PathSpec; newPath: PathSpec; status: RuleStatus; code: string;
  oldType?: SaveNbtTag["type"]; newType?: SaveNbtTag["type"];
};

export function inspectSaveCompatibility(input: Input) {
  const checks: Check[] = [];
  let evidence: unknown;
  const finish = (verdict: Verdict, code: string, message: string) => ({
    workflow: "save-compatibility" as const, verdict, valid: verdict === "passed", code, message, checks, evidence,
    scope: "java-nbt-fixture-comparison-only",
  });
  try {
    if (input.platform?.toLowerCase() === "bedrock") return finish("unverified", "UNSUPPORTED_FORMAT", "仅支持 Java 版小样本，Bedrock、区块和完整世界不适用");
    if (input.projectPath !== undefined) return finish("missing_prerequisite", "FIXTURE_ROOT_REQUIRED", "此模式不读取 projectPath；请设置专用 MC_SKILL_SAVE_FIXTURE_ROOT");
    if (!input.oldSaveSample || !input.newSaveSample || !input.saveRulesPath) {
      return finish("missing_prerequisite", "FIXTURE_INPUT_REQUIRED", "需要明确提供旧 .nbt、新 .nbt 和规则 .json 文件");
    }
    const oldParts = relativeParts(input.oldSaveSample, ".nbt");
    const newParts = relativeParts(input.newSaveSample, ".nbt");
    const rulesParts = relativeParts(input.saveRulesPath, ".json");
    if (oldParts.join("/").toLowerCase() === newParts.join("/").toLowerCase()) return finish("missing_prerequisite", "DISTINCT_FIXTURES_REQUIRED", "必须提供两个不同的样本文件");
    const root = fixtureRoot();
    const rulesFile = readFixture(root, rulesParts, RULE_BYTES);
    let json: unknown;
    try { json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(rulesFile.bytes)) as unknown; }
    catch { return finish("missing_prerequisite", "RULES_INVALID_JSON", "规则文件必须是有效 UTF-8 JSON"); }
    const parsed = ruleSpec.safeParse(json);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      return finish("missing_prerequisite", "RULES_INVALID", "需要合法的样本类型、源/目标 DataVersion 和至少一条规则：" + (first?.path.join(".") || "(root)") + " " + (first?.message ?? ""));
    }
    const spec = parsed.data;
    const outputPaths = new Set<string>();
    for (const r of spec.rules) {
      const newKey = JSON.stringify(r.newPath ?? r.oldPath);
      if (outputPaths.has(newKey) || (r.op === "id_rename" && r.oldId === r.newId)) {
        return finish("missing_prerequisite", "RULES_AMBIGUOUS", "目标规则路径不能重复；ID 重命名的旧/新 ID 必须不同");
      }
      outputPaths.add(newKey);
    }
    const oldFile = readFixture(root, oldParts, SAVE_NBT_MAX_INPUT_BYTES);
    const newFile = readFixture(root, newParts, SAVE_NBT_MAX_INPUT_BYTES);
    const unpack = (file: typeof oldFile, side: "old" | "new", expected: number) => {
      let sample: ReturnType<typeof decodeJavaSaveNbt>;
      try { sample = decodeJavaSaveNbt(file.bytes); }
      catch (e) {
        return no("unverified", e instanceof SaveNbtError ? e.code : "NBT_READ_ERROR", side + " 样本无法解析：" + details(e));
      }
      const marker = child(sample.root, "DataVersion");
      if (marker?.type !== "int") return no("unverified", "DATA_VERSION_MISSING", side + " 样本根没有 TAG_Int DataVersion");
      if (marker.value !== expected) return no("failed", "DATA_VERSION_MISMATCH", side + " 样本 DataVersion 为 " + marker.value + "，规则要求 " + expected);
      const payload = child(sample.root, "data");
      if (payload?.type !== "compound") return no("unverified", "FIXTURE_SHAPE_UNSUPPORTED", side + " 样本必须使用根 data compound；不读取整块/整世界文件");
      if (spec.kind === "block_entity") {
        const entity = child(payload, "id");
        if (entity?.type !== "string" || !RESOURCE_ID.test(entity.value)) return no("unverified", "FIXTURE_SHAPE_UNSUPPORTED", side + " 样本 data 必须包含方块实体的有效 id");
      }
      return {
        payload, compression: sample.compression,
        report: { path: file.path, bytes: file.size, sha256: file.sha256, dataVersion: marker.value, compression: sample.compression },
      };
    };
    const before = unpack(oldFile, "old", spec.source.dataVersion);
    const after = unpack(newFile, "new", spec.target.dataVersion);
    evidence = { kind: spec.kind, source: { ...spec.source, ...before.report }, target: { ...spec.target, ...after.report }, rules: { path: rulesFile.path, sha256: rulesFile.sha256 } };
    for (const [i, r] of spec.rules.entries()) {
      const newPath = r.newPath ?? r.oldPath;
      const oldTag = at(before.payload, r.oldPath);
      const newTag = at(after.payload, newPath);
      const base = { rule: i + 1, op: r.op, oldPath: r.oldPath, newPath, oldType: oldTag?.type, newType: newTag?.type };
      if (!oldTag) checks.push({ ...base, status: "unverified", code: "OLD_KEY_NOT_FOUND" });
      else if (r.op === "id_rename" && (oldTag.type !== "string" || oldTag.value !== r.oldId)) {
        checks.push({ ...base, status: "unverified", code: "OLD_ID_NOT_MATCHED" });
      } else if (!newTag) checks.push({ ...base, status: "failed", code: "NEW_KEY_MISSING" });
      else if (r.op === "id_rename") {
        checks.push(newTag.type === "string" && newTag.value === r.newId
          ? { ...base, status: "migrated", code: "ID_RENAMED_AS_DECLARED" }
          : { ...base, status: "failed", code: "NEW_ID_NOT_MATCHED" });
      } else if (same(oldTag, newTag)) {
        const moved = JSON.stringify(r.oldPath) !== JSON.stringify(newPath);
        checks.push({ ...base, status: moved ? "migrated" : "preserved", code: moved ? "KEY_MOVED_AS_DECLARED" : "VALUE_PRESERVED" });
      } else {
        checks.push({ ...base, status: "failed", code: oldTag.type === newTag.type ? "VALUE_CHANGED" : "TYPE_CHANGED" });
      }
    }
    if (checks.some(c => c.status === "failed")) return finish("failed", "COMPATIBILITY_FAILED", "新样本未满足至少一条字段、类型、值或 ID 约定");
    if (checks.some(c => c.status === "unverified")) return finish("unverified", "COMPATIBILITY_UNVERIFIED", "旧样本不能证明至少一条规则，不能判为通过");
    return finish("passed", "FIXTURE_RULES_PASSED", "两份样本满足所声明的全部规则；不代表其他字段或整个世界可迁移");
  } catch (e) {
    if (e instanceof FixtureIssue) return finish(e.verdict, e.code, e.message);
    return finish("unverified", "FIXTURE_READ_ERROR", "无法确认样本：" + details(e));
  }
}
