/**
 * 多客户端联合判读器（playtest multi-client joint verdict）。
 *
 * 为什么单独一件：单客户端的 `inspect_playtest_evidence` 是**每目录各自三态**，
 * 而多会话场景的判绿条件是**联合**的 —— 任一客户端缺件/判红，整轮就是红；
 * 且必须能看出来「哪个客户端在哪一步掉的队」，所以除了逐客户端三态还要出**锚点**与**会合 marker**。
 *
 * 授权（三通道，见根 AGENTS.md「人在环例外：游玩自测」）：
 *   MC_SKILL_PLAYTEST_ALLOW=1 + MC_SKILL_PLAYTEST_ROOT=<绝对路径>；
 *   **每个客户端的证据目录 realpath 都必须落在根内**（任一越界 ⇒ 整体拒，不逐客户端放行）。
 *
 * 判绿口径（fail-closed，三条都要满足）：
 *   ① clients.length ≥ 1（不给客户端 = 没测，不判绿）；
 *   ② 每个客户端按单端判据通过，且 rounds.jsonl 末轮有轮号及 ok=true；
 *   ③ expectMarkers 要由某个本轮成功客户端写出；若等待端读过此 marker，其回执也须对上本轮写入。
 * 缺件一律读作 `absent` / `unreadable`，**不得**读成「没有失败」。
 *
 * 会合原语在 driver 侧：剧本里 `touch <共享目录绝对路径>/<name>` + `waitfile <同路径> max=<ticks>`。
 */
import { existsSync, readFileSync, readdirSync, statSync } from "fs";
import { dirname, isAbsolute, join, parse, resolve } from "path";
import { isInsideReal, nativeReal } from "../utils/project-sandbox.js";
import { resolvePlaytestAuthRoot } from "../utils/auto-mode.js";
import { inspectPlaytestEvidence } from "../playtest-evidence/index.js";

/**
 * 多个目录的公共祖先（先按盘符/根分组；跨盘/跨根返回 null）。
 * 用于「显式 clients 未给 evidenceRoot」时确定 `<root>/sync/` 的位置：
 * 只取 parents[0] 会在客户端分散于不同父目录时把 marker 找错根 ⇒ 假红（MARKERS_MISSING）。
 */
export function commonAncestorOfDirs(dirs: string[]): string | null {
  if (!dirs.length) return null;
  const resolved = dirs.map((d) => resolve(d));
  const roots = resolved.map((p) => parse(p).root);
  const norm = (s: string) => (process.platform === "win32" ? s.toLowerCase() : s);
  if (new Set(roots.map(norm)).size > 1) return null;
  const root = roots[0];
  const parts = resolved.map((p) => p.slice(root.length).split(/[\\/]+/).filter(Boolean));
  let acc = parts[0];
  for (const seg of parts.slice(1)) {
    let i = 0;
    while (i < acc.length && i < seg.length && norm(acc[i]) === norm(seg[i])) i++;
    acc = acc.slice(0, i);
  }
  return acc.length ? join(root, ...acc) : root;
}

export type EvidenceState = "present" | "absent" | "unreadable";

export interface PlaytestMultiClient {
  /** 客户端别名（如 clientA / clientB）；缺省用目录名。 */
  id?: string;
  /** 该客户端的证据目录（绝对路径；须在授权根内）。 */
  evidenceDir: string;
}

export interface PlaytestMultiQuery {
  /** 父目录：自动把它的**直接子目录**当客户端（与显式给 clients 二选一）。 */
  evidenceRoot?: string;
  clients?: PlaytestMultiClient[];
  /** 会合 marker 名（相对 `<evidenceRoot>/sync/`）；给了就逐个判 present|absent。 */
  expectMarkers?: string[];
  authorization?: "sandbox" | "dev_instance";
}

export interface PlaytestMultiClientVerdict {
  id: string;
  dir: string;
  files: { exitCode: EvidenceState; state: EvidenceState; qa: EvidenceState };
  exitCode: number | null;
  green: boolean;
  reasons: string[];
  markerWitnesses?: { path: string; roundId: string }[];
  /** 进场/出场锚（跨轮引用证据必须带它；带不出按未验证处理）。 */
  anchor: {
    stateAt: string | null;
    planMtimeMs: number | null;
    lastRound: number | null;
    lastRoundOk: boolean | null;
    lastRoundId: string | null;
  };
}

export interface PlaytestMultiResult {
  ok: boolean;
  code?: string;
  message?: string;
  clients?: PlaytestMultiClientVerdict[];
  /** 自动发现时**被跳过的**子目录（保留名 `sync`）。显式列出 ⇒ 跳过不是静默的。 */
  autoSkipped?: string[];
  markers?: { name: string; state: EvidenceState; path: string; verified: boolean; reason?: string }[];
  joint?: {
    allGreen: boolean;
    verdict: "pass" | "fail" | "inconclusive";
    greenCount: number;
    total: number;
    anchors: Record<string, PlaytestMultiClientVerdict["anchor"]>;
    mismatches: string[];
  };
}

const MAX_CLIENTS = 16;
/** 保留目录名：`<evidenceRoot>/sync/` 放会合 marker，**不是**客户端。 */
const RESERVED_SYNC_DIR = "sync";

function readTextSafe(p: string): { state: EvidenceState; text?: string; reason?: string } {
  if (!existsSync(p)) return { state: "absent" };
  try {
    if (!statSync(p).isFile()) return { state: "unreadable", reason: "不是文件" };
    return { state: "present", text: readFileSync(p, "utf8") };
  } catch (e) {
    return { state: "unreadable", reason: (e as Error).message };
  }
}

function authorize(q: PlaytestMultiQuery, dirs: string[]):
  | { ok: true; root: string }
  | { ok: false; code: string; message: string } {
  const authRoot = resolvePlaytestAuthRoot();
  if (!authRoot.ok) return authRoot;
  const root = authRoot.root;
  // 逐目录 realpath 校验；**任一越界整体拒**（不逐客户端放行 —— 否则「一半在根内」会静默变成"部分可信"）
  for (const d of dirs) {
    const real = existsSync(d) ? nativeReal(resolve(d)) : resolve(d);
    if (!isInsideReal(real, root)) {
      return { ok: false, code: "OUTSIDE_AUTHORIZED_ROOT", message: `证据目录不在授权根内：${d} ⇒ realpath ${real}，root ${root}` };
    }
  }
  return { ok: true, root };
}

function inspectClient(c: PlaytestMultiClient): PlaytestMultiClientVerdict {
  const dir = resolve(c.evidenceDir);
  const id = (c.id || dir.split(/[\\/]/).filter(Boolean).pop() || dir).trim();
  const result = inspectPlaytestEvidence({ evidenceDir: dir });
  const artifacts = (result.artifacts ?? {}) as Record<string, Record<string, unknown>>;
  const readState = (name: string): EvidenceState => {
    const state = artifacts[name]?.state;
    return state === "present" || state === "unreadable" ? state : "absent";
  };
  const files = { exitCode: readState("exitCode"), state: readState("stateJson"), qa: readState("qa") };
  const exitCode = typeof artifacts.exitCode?.value === "number" ? artifacts.exitCode.value : null;
  const lastRound = typeof artifacts.rounds?.lastRound === "number" ? artifacts.rounds.lastRound : null;
  const lastRoundOk = typeof artifacts.rounds?.lastOk === "boolean" ? artifacts.rounds.lastOk : null;
  const data = artifacts.stateJson?.data as Record<string, unknown> | undefined;
  const stateAt = typeof data?.at === "string" ? data.at : null;
  const roundId = artifacts.roundStatus?.roundId;
  const lastRoundId = result.verdict === "pass" && artifacts.roundStatus?.phase === "complete" && typeof roundId === "string" ? roundId : null;
  const rawWitnesses = artifacts.qa?.markerWitnesses;
  const markerWitnesses = Array.isArray(rawWitnesses) ? rawWitnesses as { path: string; roundId: string }[] : undefined;
  const reasons: string[] = result.verdict === "pass"
    ? []
    : Array.isArray(result.verdictReasons)
      ? result.verdictReasons.map(String)
      : [String(result.message ?? "证据无法读取")];
  if (lastRound === null || lastRoundOk !== true) reasons.push("rounds.jsonl 末轮缺少轮号/成功锚点");

  const planPath = join(dir, "plan.txt");
  let planMtimeMs: number | null = null;
  try {
    planMtimeMs = existsSync(planPath) ? statSync(planPath).mtimeMs : null;
  } catch {
    planMtimeMs = null;
  }

  return {
    id,
    dir,
    files,
    exitCode,
    green: reasons.length === 0,
    reasons,
    markerWitnesses,
    anchor: { stateAt, planMtimeMs, lastRound, lastRoundOk, lastRoundId },
  };
}

export function inspectPlaytestMulti(query: PlaytestMultiQuery): PlaytestMultiResult {
  // 收集客户端：显式 clients 优先；否则扫 evidenceRoot 的直接子目录
  let clients: PlaytestMultiClient[] = (query.clients ?? []).filter((c) => c && typeof c.evidenceDir === "string" && c.evidenceDir.trim());
  let evidenceRoot = (query.evidenceRoot || "").trim();
  const autoSkipped: string[] = [];

  if (!clients.length) {
    if (!evidenceRoot) {
      return { ok: false, code: "INVALID_INPUT", message: "须给 clients[]（显式列表）或 evidenceRoot（自动扫其直接子目录）。" };
    }
    if (!isAbsolute(evidenceRoot) || !existsSync(evidenceRoot)) {
      return { ok: false, code: "EVIDENCE_NOT_FOUND", message: `evidenceRoot 必须是存在的绝对路径：${evidenceRoot}` };
    }
    try {
      clients = readdirSync(evidenceRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .filter((d) => {
          // 保留名：sync 是会合 marker 的家，不是客户端。**跳过要留痕**（autoSkipped），不做静默丢弃。
          if (d.name.toLowerCase() === RESERVED_SYNC_DIR) {
            autoSkipped.push(d.name);
            return false;
          }
          return true;
        })
        .map((d) => ({ id: d.name, evidenceDir: join(evidenceRoot, d.name) }));
    } catch (e) {
      return { ok: false, code: "EVIDENCE_UNREADABLE", message: `evidenceRoot 读不动：${(e as Error).message}` };
    }
  }

  if (!clients.length) {
    return { ok: false, code: "NO_CLIENTS", message: "一个客户端都没解析出来 ⇒ 没测，不判绿。" };
  }
  if (clients.length > MAX_CLIENTS) {
    return { ok: false, code: "TOO_MANY_CLIENTS", message: `客户端数 ${clients.length} 超过硬顶 ${MAX_CLIENTS}。` };
  }
  for (const c of clients) {
    if (!isAbsolute(resolve(c.evidenceDir))) {
      return { ok: false, code: "INVALID_INPUT", message: `证据目录必须是绝对路径：${c.evidenceDir}` };
    }
  }
  if (!evidenceRoot) {
    // 未给 evidenceRoot 时，以「共用的父目录」作为 marker 根（显式 clients 的公共父）。
    // 单客户端 = 它的父目录（与旧行为一致）；多客户端跨父目录 = 真正的公共祖先。
    const common = commonAncestorOfDirs(clients.map((c) => dirname(resolve(c.evidenceDir))));
    if (!common) {
      return {
        ok: false,
        code: "INVALID_INPUT",
        message: "多个客户端的证据目录不在同一盘符/根下，无法确定 marker 根；请显式传 evidenceRoot。",
      };
    }
    evidenceRoot = common;
  }

  const auth = authorize(query, clients.map((c) => resolve(c.evidenceDir)));
  if (!auth.ok) return { ok: false, code: auth.code, message: auth.message };

  const verdicts = clients.map(inspectClient);
  const dup = verdicts.map((v) => v.id).filter((id, i, a) => a.indexOf(id) !== i);
  if (dup.length) {
    return { ok: false, code: "DUPLICATE_CLIENT_ID", message: `客户端 id 重复：${[...new Set(dup)].join(", ")}（id 是联合锚的键，必须唯一）` };
  }

  const currentRoundIds = new Set(verdicts.filter((v) => v.green && v.anchor.lastRoundId).map((v) => v.anchor.lastRoundId));
  const syncRoot = resolve(evidenceRoot, "sync");
  const pathKey = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
  const markers = (query.expectMarkers ?? []).map((name): NonNullable<PlaytestMultiResult["markers"]>[number] => {
    const p = resolve(syncRoot, name);
    const marker = { name, path: p, verified: false };
    try {
      if (!isInsideReal(p, syncRoot) || !isInsideReal(p, auth.root) ||
          (existsSync(p) && !isInsideReal(nativeReal(p), auth.root))) {
        return { ...marker, state: "unreadable" as const, reason: "marker 路径不在授权会合目录内" };
      }
    } catch {
      return { ...marker, state: "unreadable" as const, reason: "marker 真实路径不可读取" };
    }
    const r = readTextSafe(p);
    if (r.state !== "present") return { ...marker, state: r.state, reason: r.reason ?? "marker 缺失" };
    const owner = r.text?.match(/(?:^|\s)roundId=([a-f0-9-]{36})(?:\s|$)/)?.[1];
    if (!owner || !currentRoundIds.has(owner)) {
      return { ...marker, state: r.state, reason: owner ? "marker 属于旧轮或非本轮参与方" : "marker 没有本轮身份（旧格式不能证明会合）" };
    }
    for (const client of verdicts) {
      const witnesses = client.markerWitnesses?.filter((item) => pathKey(item.path) === pathKey(p)) ?? [];
      if (witnesses.some((item) => item.roundId !== owner)) {
        return { ...marker, state: r.state, reason: client.id + " 等待时没见到当前 marker，事后覆盖不算会合" };
      }
    }
    return { ...marker, state: r.state, verified: true };
  });

  const allGreen = verdicts.every((v) => v.green);
  const unverifiedMarkers = markers.filter((m) => !m.verified);
  const mismatches: string[] = [];
  verdicts.filter((v) => !v.green).forEach((v) => mismatches.push(`${v.id}: ${v.reasons.join("; ")}`));
  unverifiedMarkers.forEach((m) => mismatches.push(`会合 marker ${m.name}: ${m.reason ?? "未验证"}`));

  const ok = allGreen && unverifiedMarkers.length === 0;
  return {
    ok,
    clients: verdicts,
    ...(autoSkipped.length ? { autoSkipped } : {}),
    markers: markers.length ? markers : undefined,
    joint: {
      allGreen,
      verdict: ok ? "pass" : allGreen ? "inconclusive" : "fail",
      greenCount: verdicts.filter((v) => v.green).length,
      total: verdicts.length,
      anchors: Object.fromEntries(verdicts.map((v) => [v.id, v.anchor])),
      mismatches,
    },
    ...(ok
      ? {}
      : {
          code: !allGreen ? "CLIENT_NOT_GREEN" : unverifiedMarkers.some((m) => m.state === "absent") ? "MARKERS_MISSING" : "MARKERS_UNVERIFIED",
          message: `联合未通过：${mismatches.join(" | ") || "（无明细）"}`,
        }),
  };
}
