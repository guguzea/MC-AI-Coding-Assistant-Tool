/**
 * 游玩自测证据读取器（playtest evidence inspector）。
 *
 * 与 `runtime-inspect` 分离的理由：后者契约是「只 tail latest.log / crash-report + 固定相对目录 + 禁全盘」；
 * 本工具是**多件聚合**（exit-code / state.json / [QA] 段 / calls.jsonl / 截图）+ **授权 realpath 校验**，
 * 属两种信任面，不复用同一份禁令。日志面通过委派 `inspectRuntime()` 复用读数。
 *
 * 授权（三通道，见根 AGENTS.md「人在环例外：游玩自测」）：
 *   MC_SKILL_PLAYTEST_ALLOW=1 + MC_SKILL_PLAYTEST_ROOT=<绝对路径>；目标 realpath 必须落在根内。
 * 三态纪律：每件证据显式判 present | absent | unreadable —— 缺件/读不动**不得**塌成「没有失败」。
 */
import { existsSync, readFileSync, readdirSync, statSync } from "fs";
import { isAbsolute, join, resolve } from "path";
import { inspectRuntime } from "../runtime-inspect/index.js";
import { isInsideReal, nativeReal } from "../utils/project-sandbox.js";
import { resolvePlaytestAuthRoot } from "../utils/auto-mode.js";
import { collectGuiTransferEvidence, GUI_TRANSFER_EVIDENCE_LIMIT } from "./gui-transfer.js";

export type EvidenceState = "present" | "absent" | "unreadable";
export type PlaytestVerdict = "pass" | "fail" | "inconclusive";

type CmdReceiptKind = "ok" | "unobserved" | "false_condition" | "failed";

function classifyCmdReceiptLine(line: string): CmdReceiptKind {
  const tagIdx = line.indexOf("[QA] cmd-receipt");
  const jsonStart = tagIdx >= 0 ? line.indexOf("{", tagIdx) : line.indexOf("{");
  if (jsonStart >= 0) {
    const jsonEnd = line.lastIndexOf("}");
    const slice = jsonEnd >= jsonStart ? line.slice(jsonStart, jsonEnd + 1) : line.slice(jsonStart);
    try {
      const o = JSON.parse(slice) as Record<string, unknown>;
      if (o && typeof o === "object" && !Array.isArray(o)) {
        if (o.errorType === "unobserved" || o.observed === false) return "unobserved";
        if (o.success === true) return "ok";
        // execute if 等条件查询返回 0 时，驱动产出 success:false 且 errorType:null —— 不是异常或语法错误。
        if ("errorType" in o && o.errorType === null) return "false_condition";
        return "failed";
      }
    } catch {
      /* 若末尾夹带杂散字符则退回正则兜底 */
    }
  }
  if (/"errorType"\s*:\s*"unobserved"/.test(line) || /"observed"\s*:\s*false/.test(line)) return "unobserved";
  if (/"success"\s*:\s*true/.test(line)) return "ok";
  if (/"success"\s*:\s*false/.test(line) && /"errorType"\s*:\s*null/.test(line)) return "false_condition";
  return "failed";
}

/**
 * 末轮的一条**意图级失败**（rounds.jsonl 末行 intentLog[] 里 ok=false 的条目）。
 *
 * 为什么必须单独建模：邮箱形态（intent.json 驱动）下**后置条件失败不改会话状态**——
 * 驱动把它记进 intentLog 并继续守候下一条意图（见 playtest-driver 的 failIntent / completeIntent）。
 * 于是「顶层 ok=true」只表示**收尾意图 stop 成功**，不代表中途失败的动作被翻案：
 * 实测 fabric-26.1.1 一次 walk_to 超时（goto_timeout）+ stop ⇒ 顶层 ok=true、exit-code=0、
 * qa.log 只有 [QA] DONE 无 [QA] ERROR ⇒ 只看顶层 ok 的判读器会**判绿**（假绿通道）。
 * 顶层 ok 与 intent 级 ok 是两套信号，判读器必须都看。
 */
export interface IntentFailure {
  /** 意图名（如 walk_to / observe） */
  intent: string;
  /** 失败种类：primitive 失败记在 failure，后置条件失败记在 postcondition */
  kind: string;
  detail: string;
  /** 是否被**同名**意图的后续成功恢复（邮箱形态的「选错→换意图→成功」链） */
  recovered: boolean;
}

interface RoundsSummary {
  artifact: Record<string, unknown>;
  state: EvidenceState;
  lastRound: number | null;
  lastRoundId?: string;
  lastOk: boolean | null;
  lastSteps: number | null;
  lastDone: number | null;
  failedRounds: number;
  count: number;
  /** 末轮 intentLog 里 ok=false 的条目（意图级失败） */
  intentFailures?: IntentFailure[];
  /** 其中未被同名后续成功恢复的条数（= 真·未达成） */
  unrecoveredIntentFailures?: number;
}

/**
 * 从末轮对象里解析 intentLog 的意图级失败。
 * 恢复判定：**同名**意图在失败之后又出现 ok=true 的条目 ⇒ 该失败已被后续动作翻案（记 recovered）。
 */
function readIntentFailures(lastObj: Record<string, unknown>): IntentFailure[] {
  const raw = lastObj.intentLog;
  if (!Array.isArray(raw)) return [];
  const entries = raw.filter((e) => e && typeof e === "object") as Record<string, unknown>[];
  const fails: IntentFailure[] = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.ok !== false) continue;
    const name = typeof e.intent === "string" ? e.intent : "?";
    const kind =
      typeof e.failure === "string" && e.failure
        ? e.failure
        : typeof e.postcondition === "string" && e.postcondition
          ? e.postcondition
          : "";
    const detail = typeof e.detail === "string" ? e.detail : "";
    let recovered = false;
    for (let j = i + 1; j < entries.length; j++) {
      const later = entries[j];
      if (later.ok === true && typeof later.intent === "string" && later.intent === name) {
        recovered = true;
        break;
      }
    }
    fails.push({ intent: name, kind, detail, recovered });
  }
  return fails;
}

function readRoundsSummary(roundsPath: string): RoundsSummary {
  const r = readTextSafe(roundsPath);
  const normPath = roundsPath.replace(/\\/g, "/");
  if (r.state !== "present") {
    return {
      artifact: r.reason ? { state: r.state, path: normPath, reason: r.reason } : { state: r.state, path: normPath },
      state: r.state,
      lastRound: null,
      lastOk: null,
      lastSteps: null,
      lastDone: null,
      failedRounds: 0,
      count: 0,
    };
  }
  const lines = (r.text ?? "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length === 0) {
    return {
      artifact: { state: "present", path: normPath, count: 0, failedRounds: 0, lastRound: null, lastOk: null },
      state: "present",
      lastRound: null,
      lastOk: null,
      lastSteps: null,
      lastDone: null,
      failedRounds: 0,
      count: 0,
    };
  }

  let failedRounds = 0;
  for (const line of lines) {
    try {
      const obj = JSON.parse(line) as Record<string, unknown>;
      if (obj && typeof obj === "object" && obj.ok === false) failedRounds++;
    } catch {
      if (/"ok"\s*:\s*false/.test(line)) failedRounds++;
    }
  }

  const last = lines[lines.length - 1];
  let lastObj: Record<string, unknown>;
  try {
    const parsed = JSON.parse(last);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        artifact: {
          state: "unreadable",
          path: normPath,
          count: lines.length,
          failedRounds,
          reason: "rounds.jsonl 末行不是 JSON 对象",
        },
        state: "unreadable",
        lastRound: null,
        lastOk: null,
        lastSteps: null,
        lastDone: null,
        failedRounds,
        count: lines.length,
      };
    }
    lastObj = parsed as Record<string, unknown>;
  } catch (e) {
    return {
      artifact: {
        state: "unreadable",
        path: normPath,
        count: lines.length,
        failedRounds,
        reason: (e as Error).message,
      },
      state: "unreadable",
      lastRound: null,
      lastOk: null,
      lastSteps: null,
      lastDone: null,
      failedRounds,
      count: lines.length,
    };
  }

  const lastRoundId = typeof lastObj.roundId === "string" ? lastObj.roundId : undefined;
  const lastRound = typeof lastObj.round === "number" ? lastObj.round : null;
  const lastOk = typeof lastObj.ok === "boolean" ? lastObj.ok : null;
  const lastSteps = typeof lastObj.steps === "number" ? lastObj.steps : null;
  const lastDone = typeof lastObj.done === "number" ? lastObj.done : null;
  const lastDetail = typeof lastObj.detail === "string" ? lastObj.detail : null;
  const intentFailures = readIntentFailures(lastObj);
  const unrecoveredIntentFailures = intentFailures.filter((f) => !f.recovered).length;

  return {
    artifact: {
      state: "present",
      path: normPath,
      count: lines.length,
      failedRounds,
      lastRound,
      lastRoundId,
      lastOk,
      ...(lastSteps !== null ? { lastSteps } : {}),
      ...(lastDone !== null ? { lastDone } : {}),
      ...(lastDetail !== null ? { lastDetail } : {}),
      ...(Object.hasOwn(lastObj, "guiTransferStepIds") ? { guiTransferStepIds: lastObj.guiTransferStepIds } : {}),
      ...(intentFailures.length > 0 ? { intentFailures } : {}),
      unrecoveredIntentFailures,
    },
    state: "present",
    lastRound,
    lastRoundId,
    lastOk,
    lastSteps,
    lastDone,
    failedRounds,
    count: lines.length,
    intentFailures,
    unrecoveredIntentFailures,
  };
}

export interface PlaytestEvidenceQuery {
  evidenceDir?: string;
  projectPath?: string;
  authorization?: "sandbox" | "dev_instance";
  runId?: string;
  maxEntries?: number;
  version?: string;
  logsDir?: string;
  crashReportsDir?: string;
  /** 截图根目录（默认 `<evidenceDir>/screenshots`）。桥模式下游戏截图落在 `<gameDir>/screenshots`，须显式传这里。 */
  screenshotsDir?: string;
}

const DEFAULT_MAX_ENTRIES = 50;
const HARD_MAX_ENTRIES = 500;
const SCREENSHOT_MAX = 200;

function capEntries(n?: number): number {
  const v = n ?? DEFAULT_MAX_ENTRIES;
  if (!Number.isFinite(v) || v < 1) return DEFAULT_MAX_ENTRIES;
  return Math.min(Math.floor(v), HARD_MAX_ENTRIES);
}

function parseExitCode(raw: string): number | null {
  const text = raw.trim();
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : null;
}

function evidenceObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function parseRoundStatus(text: string): { roundId: string; phase: "running" | "complete"; exitCode?: number } | null {
  try {
    const status = evidenceObject(JSON.parse(text));
    if (!status || typeof status.roundId !== "string" || !status.roundId) return null;
    if (status.phase === "running") return { roundId: status.roundId, phase: "running" };
    if (status.phase === "complete" && (status.exitCode === 0 || status.exitCode === 1)) {
      return { roundId: status.roundId, phase: "complete", exitCode: status.exitCode };
    }
  } catch {
    // Malformed/incomplete status never proves completion.
  }
  return null;
}

function readTextSafe(p: string): { state: EvidenceState; text?: string; reason?: string } {
  if (!existsSync(p)) return { state: "absent" };
  try {
    if (!statSync(p).isFile()) return { state: "unreadable", reason: "不是文件" };
    return { state: "present", text: readFileSync(p, "utf8") };
  } catch (e) {
    return { state: "unreadable", reason: (e as Error).message };
  }
}

function authorize(query: PlaytestEvidenceQuery):
  | { ok: true; root: string; dir: string }
  | { ok: false; code: string; message: string } {
  const authRoot = resolvePlaytestAuthRoot();
  if (!authRoot.ok) return authRoot;
  const root = authRoot.root;

  const base = query.evidenceDir?.trim()
    ? resolve(query.evidenceDir)
    : join(resolve(query.projectPath?.trim() || root), "playtest-evidence");
  const dir = query.runId?.trim() ? join(base, query.runId.trim()) : base;

  if (!existsSync(dir)) return { ok: false, code: "EVIDENCE_NOT_FOUND", message: `证据目录不存在：${dir}` };
  let real: string;
  try {
    real = nativeReal(dir);
  } catch (e) {
    return { ok: false, code: "EVIDENCE_NOT_FOUND", message: `无法解析证据目录真实路径：${(e as Error).message}` };
  }
  if (!isInsideReal(real, root)) {
    return {
      ok: false,
      code: "PATH_OUTSIDE_ALLOWLIST",
      message: `证据目录不在授权根内：${real}（root=${root}）。授权根是硬边界。`,
    };
  }
  return { ok: true, root, dir: real };
}

function collectScreenshots(shotDir: string, deadline: number): { count: number; newest: string[]; truncated: boolean } {
  if (!existsSync(shotDir)) return { count: 0, newest: [], truncated: false };
  const found: { path: string; mtime: number }[] = [];
  const walk = (d: string, depth: number) => {
    if (depth > 4 || Date.now() > deadline) return;
    let names: string[] = [];
    try {
      names = readdirSync(d);
    } catch {
      return;
    }
    for (const n of names) {
      if (found.length >= SCREENSHOT_MAX) return;
      const p = join(d, n);
      try {
        const st = statSync(p);
        if (st.isDirectory()) walk(p, depth + 1);
        else if (st.isFile() && st.size > 0 && /\.png$/i.test(n)) found.push({ path: p.replace(/\\/g, "/"), mtime: st.mtimeMs });
      } catch {
        /* skip */
      }
    }
  };
  walk(shotDir, 0);
  found.sort((a, b) => b.mtime - a.mtime);
  const rel = (p: string) => p.slice(shotDir.replace(/\\/g, "/").length + 1);
  return { count: found.length, newest: found.slice(0, 5).map((f) => rel(f.path)), truncated: found.length >= SCREENSHOT_MAX };
}

export function inspectPlaytestEvidence(query: PlaytestEvidenceQuery): Record<string, unknown> {
  const auth = authorize(query);
  if (!auth.ok) return { ok: false, code: auth.code, message: auth.message };
  const maxEntries = capEntries(query.maxEntries);
  const deadline = Date.now() + 5000;
  const dir = auth.dir;
  const warnings: string[] = [];
  // Read on both sides of the snapshot: a new round can start while the files are being read.
  const roundStatusPath = join(dir, "round-status.json");
  const roundStatusBefore = readTextSafe(roundStatusPath);
  const roundStatus = roundStatusBefore.state === "present" ? parseRoundStatus(roundStatusBefore.text ?? "") : null;

  // exit-code.txt：GameTest 语义 = 退出码即「必需失败的测试数」；0 = 全绿。
  const exitRaw = readTextSafe(join(dir, "exit-code.txt"));
  let exitCode: Record<string, unknown> = { state: exitRaw.state };
  if (exitRaw.state === "present") {
    const n = parseExitCode(exitRaw.text ?? "");
    if (n === null) exitCode = { state: "unreadable", reason: `非数字：${(exitRaw.text ?? "").trim().slice(0, 40)}` };
    else exitCode = { state: "present", value: n, failures: n, note: "GameTest 退出码语义：= 必需失败的测试数（0 = 全绿）" };
  } else if (exitRaw.reason) exitCode = { state: exitRaw.state, reason: exitRaw.reason };

  // state.json
  const stateRaw = readTextSafe(join(dir, "state.json"));
  let stateJson: Record<string, unknown> = { state: stateRaw.state };
  // A1（2026-11-04）· 命令回执（driver 的 cmd 步）：把「命令发出去了」与「效果发生了」分开报。
  // 三态纪律照旧：absent（本轮没有 cmd 步）≠ 通过；unobserved 必须**明说未观测**，不得读成通过。
  let commandReceipt: Record<string, unknown> = {
    state: "absent",
    reason: "state.json 里没有 lastCommand（本轮没有 cmd 步，或该档 driver 未产出该字段）",
  };
  if (stateRaw.state === "present") {
    try {
      const parsed = evidenceObject(JSON.parse(stateRaw.text ?? ""));
      if (!parsed) throw new TypeError("state.json 须为 JSON 对象");
      stateJson = { state: "present", keys: Object.keys(parsed).sort(), data: parsed };
      const lc = parsed.lastCommand;
      if (lc && typeof lc === "object") {
        const o = lc as Record<string, unknown>;
        const et = typeof o.errorType === "string" ? o.errorType : null;
        const observed = o.observed === true;
        const okFlag = o.success === true;
        const result = typeof o.result === "number" ? o.result : null;
        commandReceipt = {
          state: "present",
          command: typeof o.command === "string" ? o.command : null,
          success: okFlag,
          result,
          error: typeof o.error === "string" ? o.error : null,
          errorType: et,
          executedAs: typeof o.executedAs === "string" ? o.executedAs : null,
          observed,
          messageCount: Array.isArray(o.messages) ? (o.messages as unknown[]).length : null,
          note: typeof o.note === "string" ? o.note : null,
          verdict: !observed
            ? "unobserved：命令**已投递但未观测**（errorType=" + (et ?? "unobserved") + "）—— 不得读成通过；判绿必须另有独立观测"
            : et !== null && et !== "unobserved"
              ? "命令跑了但**没成功**（errorType=" + et + "，与「未观测」可区分）"
              : okFlag
                ? "命令真成功（result=" + String(result) + "）"
                : "命令跑了但回报 success=false（result=" + String(result) + "）—— 与 parse 失败可区分",
        };
      } else if ("lastCommand" in parsed) {
        commandReceipt = {
          state: "present",
          value: lc ?? null,
          verdict: "本轮没有 cmd 步（lastCommand=null）",
        };
      }
    } catch (e) {
      stateJson = { state: "unreadable", reason: (e as Error).message };
    }
  } else if (stateRaw.reason) stateJson = { state: stateRaw.state, reason: stateRaw.reason };

  // [QA] 段：证据目录内任意 .log 尾部
  const qa: Record<string, unknown> = { state: "absent" };
  let hasRoundMarker = false;
  let hasVerifyAction = false;
  let hasIndependentObservation = false;
  let qaRound: number | null = null;
  let qaRoundId: string | null = null;
  const guiTransferLines: string[] = [];
  let guiTransferLinesCapped = false;
  const markerWitnesses: { path: string; roundId: string }[] = [];
  try {
    const logs = readdirSync(dir).filter((n) => /\.log$/i.test(n));
    // [QA] 段读**哪一份**：优先 canonical `qa.log`（driver 契约：qa.log 只含本轮、轮首截断）；
    // 缺 qa.log 才退回「目录内 mtime 最新的一份 .log」。
    // **只读这一份** —— 旧实现把目录内最多 5 份 .log 聚合统计 ⇒ 归档的历史轮次日志
    // （例：`qa-round3-moved-FAIL.log`）会把当前已绿轮次判成 fail（假红）。
    // 归档原文仍在目录里；历史失败轮仍由 rounds.jsonl 的 failedRounds 进 warnings ⇒ 不丢信息。
    let qaFile: string | null = logs.find((n) => n.toLowerCase() === "qa.log") ?? null;
    if (!qaFile && logs.length > 0) {
      let best = logs[0];
      let bestMtime = -1;
      for (const n of logs) {
        try {
          const m = statSync(join(dir, n)).mtimeMs;
          if (m > bestMtime) {
            bestMtime = m;
            best = n;
          }
        } catch {
          /* 读不到 mtime ⇒ 保留当前最优 */
        }
      }
      qaFile = best;
    }
    let done = 0;
    let error = 0;
    const hits: string[] = [];
    // A1：命令回执行（driver 的 cmdStep 落 `[QA] cmd-receipt {…}`）—— 逐条按 errorType 分档。
    let cmdReceipts = 0;
    let cmdUnobserved = 0;
    let cmdFailed = 0;
    let cmdReturnedFalse = 0;
    let cmdOk = 0;
    let readableLogs = 0;
    const unreadableLogs: string[] = [];
    let firstUnreadableReason: string | undefined;
    for (const n of qaFile ? [qaFile] : []) {
      const r = readTextSafe(join(dir, n));
      if (r.state !== "present") {
        if (r.state === "unreadable") {
          unreadableLogs.push(n);
          firstUnreadableReason ??= r.reason;
        }
        continue;
      }
      readableLogs++;
      for (const raw of (r.text ?? "").split(/\r?\n/)) {
        const markerOffset = raw.indexOf("[QA]");
        if (markerOffset < 0) continue;
        // Keep optional framework log prefixes, but do not interpret message
        // text containing a second "[QA]" as another result or assertion.
        const line = raw.slice(markerOffset);
        if (line.startsWith("[QA] gui_transfer ")) {
          if (guiTransferLines.length < GUI_TRANSFER_EVIDENCE_LIMIT) guiTransferLines.push(line.slice(0, 320));
          else guiTransferLinesCapped = true;
        }
        if (line.startsWith("[QA] WAITFILE_WITNESS ")) {
          try {
            const witness = evidenceObject(JSON.parse(line.slice("[QA] WAITFILE_WITNESS ".length)));
            if (typeof witness?.path === "string" && typeof witness.roundId === "string") {
              markerWitnesses.push({ path: witness.path, roundId: witness.roundId });
            }
          } catch { /* An unreadable witness cannot prove synchronization. */ }
        }
        const qaRoundMatch = line.match(/^\[QA\] (?:ROUND (\d+)\s+START|(?:DONE ::|ERROR:?) \[round (\d+)\])/);
        if (qaRoundMatch) qaRound = Number(qaRoundMatch[1] ?? qaRoundMatch[2]);
        const qaRoundIdMatch = line.match(/^\[QA\] RESULT ([a-f0-9-]+)\s*$/);
        if (qaRoundIdMatch) qaRoundId = qaRoundIdMatch[1];
        if (
          /^\[QA\] (?:assert .+ -> PASS\b|waitfor .+ -> OK\b|intent (?!stop\b).+ -> PASS\b|break after=|gui class=)/.test(line)
        ) hasIndependentObservation = true;
        if (
          line.includes("[QA] ROUND ") ||
          line.includes("[QA] plan loaded") ||
          line.includes("[QA] driver registered") ||
          line.includes("[QA] mark")
        ) {
          hasRoundMarker = true;
        }
        if (
          line.includes("[QA] assert ") ||
          line.includes("[QA] waitfor ") ||
          line.includes("[QA] cmd-receipt") ||
          line.includes("[QA] cmd ") ||
          line.includes("[QA] intent ") ||
          line.includes("[QA] break ") ||
          line.includes("[QA] gui ") ||
          line.includes("[QA] scan:") ||
          line.includes("[QA] use:") ||
          line.includes("[QA] shot ") ||
          line.includes("[QA] touch ") ||
          line.includes("[QA] waitfile ")
        ) {
          hasVerifyAction = true;
        }
        if (/^\[QA\] DONE\b/.test(line)) done++;
        if (/^\[QA\] ERROR\b/.test(line)) {
          error++;
          if (hits.length < 5) hits.push(line.trim().slice(0, 160));
        }
        if (line.includes("[QA] cmd-receipt")) {
          cmdReceipts++;
          const kind = classifyCmdReceiptLine(line);
          if (kind === "unobserved") cmdUnobserved++;
          else if (kind === "ok") cmdOk++;
          else if (kind === "false_condition") cmdReturnedFalse++;
          else cmdFailed++;
        }
      }
    }
    if (logs.length === 0) {
      qa.state = "absent";
    } else if (readableLogs === 0 && unreadableLogs.length > 0) {
      qa.state = "unreadable";
      qa.reason = firstUnreadableReason ?? `日志文件不可读：${unreadableLogs.join(", ")}`;
    } else {
      qa.state = "present";
      Object.assign(qa, { file: qaFile, logs: logs.slice(0, 5), done, error, errorLines: hits, markerWitnesses });
      if (cmdReceipts > 0) {
        Object.assign(qa, {
          cmdReceipts,
          cmdUnobserved,
          cmdFailed,
          cmdOk,
          ...(cmdReturnedFalse > 0 ? { cmdReturnedFalse } : {}),
        });
      }
      if (unreadableLogs.length > 0) {
        warnings.push(`部分 .log 文件不可读：${unreadableLogs.join(", ")}`);
      }
    }
  } catch (e) {
    qa.state = "unreadable";
    qa.reason = (e as Error).message;
  }

  // rounds.jsonl（长驻会话多轮摘要；缺件时按 absent 处理，单轮旧夹具可无此文件）
  const roundsSummary = readRoundsSummary(join(dir, "rounds.jsonl"));

  // calls.jsonl（桥模式调用轨迹）
  const callsPath = join(dir, "calls.jsonl");
  let calls: Record<string, unknown> = { state: "absent", path: callsPath.replace(/\\/g, "/") };
  if (existsSync(callsPath)) {
    const r = readTextSafe(callsPath);
    if (r.state !== "present") calls = { state: r.state, reason: r.reason };
    else {
      const lines = (r.text ?? "").split(/\r?\n/).filter((line) => line.trim());
      let malformed = 0;
      let timeouts = 0;
      let failures = 0;
      let unobserved = 0;
      let observed = 0;
      let capped = false;
      for (const line of lines) {
        let entry: Record<string, unknown> | null;
        try {
          entry = evidenceObject(JSON.parse(line));
        } catch {
          entry = null;
        }
        if (entry?.note === "CALLS_CAPPED") { capped = true; continue; }
        if (!entry || typeof entry.action !== "string" || !entry.action.trim()) {
          malformed++;
          continue;
        }
        if (entry.code === "PLAYTEST_TIMEOUT" || entry.matched === false ||
          (typeof entry.message === "string" && /^Timeout after \d+ms$/.test(entry.message))) {
          timeouts++;
          continue;
        }
        if (entry.status === "failure" || (entry.observed === true && typeof entry.errorType === "string" && entry.errorType !== "unobserved")) {
          failures++;
          continue;
        }
        if (entry.observed === false || entry.errorType === "unobserved") {
          unobserved++;
          continue;
        }
        if (entry.action === "await" && entry.matched === true && typeof entry.condition === "string") {
          // /status ready proves bridge availability, not any game assertion.
          if (entry.condition !== "ready") observed++;
          continue;
        }
        const data = evidenceObject(entry.data);
        if (entry.status === "success" || (entry.status === undefined && entry.observed === true)) {
          if (entry.observed === true ||
            (entry.action.startsWith("query_") && data && Object.keys(data).length > 0 && !data._truncated && !data._unserializable)) observed++;
        } else {
          malformed++;
        }
      }
      calls = {
        state: "present",
        lines: lines.length,
        shown: Math.min(lines.length, maxEntries),
        timeouts,
        failures,
        malformed,
        unobserved,
        observed,
        capped,
        last: lines.slice(-3).map((l) => l.slice(0, 200)),
      };
    }
  }

  // 截图根：默认 <evidenceDir>/screenshots；桥模式下真实截图在 <gameDir>/screenshots ⇒ 允许显式指定（仍须在授权根内）。
  let shotsRoot = join(dir, "screenshots");
  if (query.screenshotsDir?.trim()) {
    const cand = resolve(query.screenshotsDir.trim());
    if (existsSync(cand) && isInsideReal(nativeReal(cand), auth.root)) shotsRoot = cand;
    else warnings.push(`screenshotsDir 不可用（不存在或不在授权根内），已回退 <evidenceDir>/screenshots：${cand}`);
  }
  const shots = collectScreenshots(shotsRoot, deadline);
  if (shots.truncated) warnings.push(`截图超过 ${SCREENSHOT_MAX} 件，仅统计前 ${SCREENSHOT_MAX} 件`);

  // 日志面委派（可选）
  let runtime: unknown;
  if (query.logsDir || query.crashReportsDir) {
    try {
      runtime = inspectRuntime({
        logsDir: query.logsDir,
        crashReportsDir: query.crashReportsDir,
        maxLines: 120,
        version: query.version,
      });
    } catch (e) {
      runtime = { ok: false, message: (e as Error).message };
    }
  }

  const roundStatusAfter = readTextSafe(roundStatusPath);
  const stableRoundStatus = roundStatusBefore.state === roundStatusAfter.state && roundStatusBefore.text === roundStatusAfter.text;
  const stateData = evidenceObject(stateJson.data);
  const statusProtocol = roundStatusBefore.state !== "absent" || roundStatusAfter.state !== "absent" || typeof stateData?.roundId === "string";

  const failures = typeof (exitCode as { failures?: unknown }).failures === "number" ? (exitCode as { failures: number }).failures : null;
  const qaError = typeof qa.error === "number" ? qa.error : null;
  const guiRoundBound = stableRoundStatus && roundStatus?.phase === "complete"
    && roundStatus.roundId === stateData?.roundId && roundStatus.roundId === roundsSummary.lastRoundId
    && roundStatus.roundId === qaRoundId && qa.file === "qa.log" && roundStatus.exitCode === failures
    && roundsSummary.lastOk === (roundStatus.exitCode === 0);
  const guiTransfers = collectGuiTransferEvidence({
    lines: guiTransferLines, capped: guiTransferLinesCapped, declaredIds: roundsSummary.artifact.guiTransferStepIds,
    completeRoundId: guiRoundBound ? roundStatus!.roundId : undefined, exitCode: failures,
    terminalDetail: roundsSummary.artifact.lastDetail, qaError,
    firstQaError: Array.isArray(qa.errorLines) ? qa.errorLines[0] : undefined,
  });
  if (guiTransfers.records.some(event => event.status === "passed")) {
    hasIndependentObservation = true;
    hasVerifyAction = true;
  }

  // 综合判读（fail-closed）：任一明确失败信号 ⇒ "fail"；无失败信号但证据不足 ⇒ "inconclusive"；全部成立 ⇒ "pass"。
  const failReasons: string[] = [];
  if (exitCode.state === "unreadable") failReasons.push(`exit-code.txt 不可读：${String(exitCode.reason ?? "unreadable")}`);
  if (stateJson.state === "unreadable") failReasons.push(`state.json 不可读：${String(stateJson.reason ?? "unreadable")}`);
  if (qa.state === "unreadable") failReasons.push(`qa.log 不可读：${String(qa.reason ?? "unreadable")}`);
  if (calls.state === "unreadable") failReasons.push(`calls.jsonl 不可读：${String(calls.reason ?? "unreadable")}`);
  if (roundsSummary.state === "unreadable") {
    failReasons.push(`rounds.jsonl 不可读：${String(roundsSummary.artifact.reason ?? "unreadable")}`);
  }
  if (exitCode.state === "present" && failures !== 0 && !guiTransfers.terminalUnverified) {
    failReasons.push(`exit-code=${String(failures)}（非 0）`);
  }
  if (qa.state === "present" && qaError !== null && qaError > 0 && !guiTransfers.terminalUnverified) {
    failReasons.push(`qa.log 含 ${qaError} 条 [QA] ERROR`);
  }
  if (typeof qa.cmdFailed === "number" && qa.cmdFailed > 0) {
    failReasons.push(`qa.log 含 ${qa.cmdFailed} 条真实命令失败（parse/runtime/safety）`);
  } else if (
    commandReceipt.state === "present" &&
    commandReceipt.observed === true &&
    typeof commandReceipt.errorType === "string" &&
    commandReceipt.errorType !== "unobserved"
  ) {
    failReasons.push(`state.json lastCommand 命令失败（errorType=${commandReceipt.errorType}）`);
  }
  if (roundsSummary.state === "present" && roundsSummary.lastOk === false && !guiTransfers.terminalUnverified) {
    failReasons.push(`rounds.jsonl 末轮 ok=false（round ${roundsSummary.lastRound ?? "?"}）`);
  }
  // 意图级失败：邮箱形态下后置条件失败只记 intentLog、顶层 ok 仍可为 true ⇒ 顶层 ok 不覆盖意图级失败。
  // 口径（对齐台账坑位 146 / 153）：**该轮只要有 intent 失败，该轮就不可判绿** —— 已被同名后续
  // 意图「翻案」的失败也照样判红（只能重开一轮全绿）；区别只在于失败清单里标出来，便于定位重跑面。
  const intentFails = roundsSummary.intentFailures ?? [];
  const unrecoveredFails = intentFails.filter((f) => !f.recovered);
  if (intentFails.length > 0) {
    failReasons.push(
      `rounds.jsonl 末轮 intentLog 有 ${intentFails.length} 条意图失败（` +
        `其中 ${unrecoveredFails.length} 条未被同名后续成功恢复` +
        (intentFails.length > unrecoveredFails.length ? "，其余已被翻案但本轮仍不可判绿" : "") +
        "）：" +
        intentFails.map((f) => `${f.intent}:${f.kind || "?"}${f.recovered ? "(已翻案)" : ""}`).join("、") +
        "——顶层 ok=true 只表示收尾意图通过，不覆盖意图级失败",
    );
  }
  if (calls.state === "present" && typeof calls.timeouts === "number" && calls.timeouts > 0) {
    failReasons.push(`calls.jsonl 含 ${calls.timeouts} 次超时（PLAYTEST_TIMEOUT）`);
  }

  if (typeof calls.failures === "number" && calls.failures > 0) {
    failReasons.push(`calls.jsonl 含 ${calls.failures} 条失败桥调用`);
  }
  if (stateData?.ok === false) failReasons.push("state.json 明确记录 ok=false");

  const inconclusiveReasons: string[] = [];
  if (guiTransfers.issue) inconclusiveReasons.push(guiTransfers.issue);
  for (const row of guiTransfers.records) {
    if (row.status === "failed") failReasons.push("GUI transfer " + row.stepId + ": " + row.code);
  }
  const bridgeSubstantiveValid =
    !statusProtocol && calls.state === "present" &&
    typeof calls.observed === "number" && calls.observed > 0 &&
    calls.malformed === 0 && calls.failures === 0 && calls.unobserved === 0 &&
    calls.timeouts === 0 && calls.capped === false;
  if (statusProtocol) {
    if (!stableRoundStatus || roundStatus?.phase !== "complete") {
      // These files can still belong to a previous round. Don't report them as
      // the outcome of the currently running (or unpublishable) round.
      failReasons.length = 0;
      inconclusiveReasons.push("当前轮尚未原子提交（round-status.json 未完成/不可读，或读取期间换轮）");
    } else if (
      roundStatus.roundId !== stateData?.roundId || roundStatus.roundId !== roundsSummary.lastRoundId ||
      roundStatus.roundId !== qaRoundId || qa.file !== "qa.log" || roundStatus.exitCode !== failures ||
      roundsSummary.lastOk !== (roundStatus.exitCode === 0)
    ) {
      inconclusiveReasons.push("round-status.json 与 state.json / rounds.jsonl / qa.log / exit-code.txt 不是同一完成轮");
    }
  } else if (roundsSummary.lastRound !== null) {
    const plan = evidenceObject(stateData?.plan);
    if (
      (qaRound !== null && qaRound !== roundsSummary.lastRound) ||
      (typeof stateData?.round === "number" && stateData.round !== roundsSummary.lastRound) ||
      (typeof plan?.steps === "number" && roundsSummary.lastSteps !== null && plan.steps !== roundsSummary.lastSteps) ||
      (typeof plan?.done === "number" && roundsSummary.lastDone !== null && plan.done !== roundsSummary.lastDone)
    ) {
      inconclusiveReasons.push("旧格式证据的 state.json / qa.log 与 rounds.jsonl 末轮不一致");
    }
  }
  if (typeof calls.malformed === "number" && calls.malformed > 0) {
    inconclusiveReasons.push(`calls.jsonl 含 ${calls.malformed} 条损坏或非回执记录`);
  }
  if (calls.capped === true) inconclusiveReasons.push("calls.jsonl 已封顶，后续调用未记录");
  if (
    ((typeof qa.cmdUnobserved === "number" && qa.cmdUnobserved > 0) || commandReceipt.observed === false) &&
    !hasIndependentObservation
  ) {
    inconclusiveReasons.push("驱动器命令已投递但未观测，且无独立断言/观测");
  }

  if (exitCode.state !== "present") {
    inconclusiveReasons.push(`exit-code.txt=${String(exitCode.state)}（缺件不得判绿）`);
  }
  if (stateJson.state !== "present") {
    inconclusiveReasons.push(`state.json=${String(stateJson.state)}（缺件不得判绿）`);
  }
  if (qa.state !== "present") {
    if (!bridgeSubstantiveValid) {
      inconclusiveReasons.push(`qa.log(.log)=${String(qa.state)}（无 [QA] DONE 且非有效桥轨迹）`);
    }
  } else if ((typeof qa.done !== "number" || qa.done === 0) && !bridgeSubstantiveValid) {
    inconclusiveReasons.push("qa.log 无 [QA] DONE（未收工或未完成，不得仅因 error=0 判绿）");
  }
  if (calls.state === "present" && typeof calls.unobserved === "number" && calls.unobserved > 0) {
    inconclusiveReasons.push(`calls.jsonl 含 ${calls.unobserved} 条未观测调用（observed=false，不得塌成 pass）`);
  }
  if (roundsSummary.state === "present") {
    if (roundsSummary.lastOk === null) {
      inconclusiveReasons.push("rounds.jsonl 存在但解析不出末轮 ok=true");
    }
    if (roundsSummary.lastSteps === 0) {
      inconclusiveReasons.push("rounds.jsonl 末轮 steps=0（空跑，不得判绿）");
    }
    if (roundsSummary.failedRounds > 0 && roundsSummary.lastOk === true && roundsSummary.lastDone === 0) {
      inconclusiveReasons.push(`rounds.jsonl 历史有 ${roundsSummary.failedRounds} 轮失败且末轮 done=0（未完成有效步骤）`);
    }
    if (
      roundsSummary.failedRounds > 0 &&
      roundsSummary.lastOk === true &&
      hasRoundMarker &&
      !hasVerifyAction &&
      shots.count === 0 &&
      calls.state !== "present"
    ) {
      inconclusiveReasons.push(
        `rounds.jsonl 历史有 ${roundsSummary.failedRounds} 轮失败且末轮日志未见任何核验动作（疑似无断言轮，不得覆盖前序失败判绿）`,
      );
    }
  }
  const planObj =
    stateJson.state === "present" && stateJson.data && typeof stateJson.data === "object"
      ? (stateJson.data as Record<string, unknown>).plan
      : null;
  if (planObj && typeof planObj === "object" && (planObj as Record<string, unknown>).steps === 0) {
    inconclusiveReasons.push("state.json plan.steps=0（空跑，不得判绿）");
  }

  let verdict: PlaytestVerdict;
  let verdictReasons: string[];
  if (failReasons.length > 0) {
    verdict = "fail";
    verdictReasons = failReasons;
  } else if (inconclusiveReasons.length > 0) {
    verdict = "inconclusive";
    verdictReasons = inconclusiveReasons;
  } else {
    verdict = "pass";
    verdictReasons = [
      "exit-code=0",
      "state.json=present",
      qa.state === "present" && typeof qa.done === "number" && qa.done > 0
        ? `qa.log 含 ${qa.done} 条 [QA] DONE（无 [QA] ERROR）`
        : `calls.jsonl 有 ${String(calls.observed)} 条成功观测（无失败、无超时、无未观测）`,
      ...(roundsSummary.state === "present" ? [`rounds.jsonl 末轮 ok=true（round ${roundsSummary.lastRound ?? "?"}）`] : []),
    ];
    if (roundsSummary.failedRounds > 0) {
      warnings.push(`rounds.jsonl 历史中有 ${roundsSummary.failedRounds} 轮失败，当前仅末轮 ok=true`);
    }
  }

  return {
    ok: true,
    verdict,
    verdictReasons,
    root: auth.root,
    evidenceDir: dir,
    artifacts: {
      exitCode,
      roundStatus: {
        state: roundStatusBefore.state === "present" && !roundStatus ? "unreadable" : roundStatusBefore.state,
        stable: stableRoundStatus, ...(roundStatus ?? {}),
      },
      stateJson,
      qa,
      calls,
      ...(guiTransfers.state !== "absent" ? { guiTransfers } : {}),
      rounds: roundsSummary.artifact,
      // A1：命令回执（driver 的 cmd 步）——「命令发出去了」与「效果发生了」在这里分开报。
      commandReceipt,
      screenshots: { state: shots.count > 0 ? "present" : "absent", count: shots.count, newest: shots.newest },
    },
    failures: {
      fromExitCode: failures,
      fromQa: qaError,
      fromCallsTimeouts: typeof calls.timeouts === "number" ? calls.timeouts : null,
      // A1：命令**跑了但没成功**的条数（parse/runtime/safety；**不含** unobserved 与 errorType=null 的假条件返回）
      fromCommandReceipts: typeof qa.cmdFailed === "number" ? qa.cmdFailed : null,
      // A1：桥侧「发出去了但未观测」条数（calls.jsonl 的 observed:false）—— **不得**读成 0/通过
      fromUnobservedCommands: typeof calls.unobserved === "number" ? calls.unobserved : null,
      note: "五个口径分别给出，不合并；null = 该件 absent/unreadable —— 不得读成 0。综合判绿结论见 verdict / verdictReasons。",
    },
    runtime,
    warnings,
    nextSteps: [
      "exitCode.absent/unreadable ⇒ 先确认 GameTest 或桥调用确实跑过（不是「没有失败」）",
      "calls.timeouts > 0 ⇒ 有 await/execute 超时（PLAYTEST_TIMEOUT），逐条看 calls.last",
      "桥模式判读用两遍法；跨查询非原子 ⇒ 只认条件成立",
      "commandReceipt.state=present 且 observed=false / errorType=unobserved ⇒ **命令投递了但没观测到效果**：" +
        "要么该档未取证回执通道（driver 的 cmd 步结构壳），要么该实例没有集成服务端（多人）；" +
        "**判绿必须另有独立观测**（assert / waitfor / await query_*）",
      "commandReceipt.errorType=parse|runtime ⇒ 命令**跑了但没成功**（与 unobserved 是两回事）：parse 看 messages 与 error 原文",
    ],
  };
}
