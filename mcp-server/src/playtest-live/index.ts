import { randomBytes } from "node:crypto";
import { constants, closeSync, fstatSync, linkSync, lstatSync, openSync, readSync, realpathSync, renameSync, unlinkSync, watch, writeFileSync } from "node:fs";
import { isAbsolute, join, parse, relative, sep } from "node:path";
import { performance } from "node:perf_hooks";
import { resolvePlaytestAuthRoot } from "../utils/auto-mode.js";

export const LIVE_SCHEMA = "mc-skill/playtest-live@1";
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const ACTION_ID = /^[A-Za-z0-9_-]{1,80}$/;
const LIMIT_BYTES = 8192;
const MAX_OBSERVATION_GAP = 8;
type Action = "watch" | "act" | "stop";
export type PlaytestLiveInput = {
  action: Action; sandboxDir: string; sessionId: string; roundId?: string; confirmed?: boolean;
  afterSeq?: number; timeoutMs?: number; id?: string; actionSeq?: number; observedSeq?: number;
  key?: "forward" | "back" | "left" | "right"; ticks?: number;
};
type Receipt = { id: string; actionSeq: number; status: "observed" | "failed" | "cancelled"; code?: string; [key: string]: unknown };
type Observation = {
  schema: typeof LIVE_SCHEMA; sessionId: string; roundId: string; seq: number; tick: number;
  phase: "waiting" | "ready" | "busy" | "stopped"; nextActionSeq: number; receipt?: Receipt;
  [key: string]: unknown;
};
class LiveError extends Error { constructor(readonly code: string, message: string) { super(message); } }
const error = (code: string, message: string): never => { throw new LiveError(code, message); };
const fileMissing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === "ENOENT";
const integer = (n: unknown, lo = 0) => typeof n === "number" && Number.isSafeInteger(n) && n >= lo;
const object = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x);
function inside(root: string, full: string): boolean {
  const r = relative(root, full);
  return !!r && r !== ".." && !r.startsWith(".." + sep) && !isAbsolute(r);
}
function canonicalControlDir(sandbox: string): string {
  const auth = resolvePlaytestAuthRoot();
  if (!auth.ok) return error(auth.code, auth.message);
  if (!isAbsolute(sandbox) || /^[/\\]{2}/.test(sandbox) || rootLike(sandbox) || /[\u0000-\u001f]/.test(sandbox)) {
    return error("LIVE_SANDBOX_REQUIRED", "Use the absolute, explicitly authorized local disposable game directory.");
  }
  const st = lstatSync(sandbox);
  const real = realpathSync.native(sandbox);
  if (!st.isDirectory() || st.isSymbolicLink() || !inside(auth.root, real)) return error("LIVE_PATH_OUTSIDE", "The sandbox must be a dedicated project subdirectory inside the Playtest authorization root.");
  const r = relative(auth.root, real).split(sep);
  let at = auth.root;
  for (const part of r) {
    at = join(at, part);
    const item = lstatSync(at);
    if (!item.isDirectory() || item.isSymbolicLink()) return error("LIVE_PATH_OUTSIDE", "The sandbox must not traverse links.");
  }
  const child = join(real, "playtest-live");
  const childSt = lstatSync(child);
  if (!childSt.isDirectory() || childSt.isSymbolicLink() || realpathSync.native(child) !== child) {
    return error("LIVE_PATH_OUTSIDE", "The client control directory must be non-linked and inside the selected sandbox.");
  }
  return child;
}
const rootLike = (path: string) => parse(path).root === path || (process.platform === "win32" && !/^[a-zA-Z]:[/\\]/.test(path));

function readObservation(dir: string, q: PlaytestLiveInput): Observation | undefined {
  const p = join(dir, "observation.json");
  let fd: number | undefined;
  try {
    const st = lstatSync(p);
    if (st.isSymbolicLink() || !st.isFile() || st.nlink !== 1 || st.size < 1 || st.size > LIMIT_BYTES || !inside(dir, realpathSync.native(p))) {
      return error("LIVE_OBSERVATION_INVALID", "The game observation is not an authorized regular JSON file.");
    }
    fd = openSync(p, constants.O_RDONLY | (process.platform === "win32" ? 0 : (constants.O_NOFOLLOW ?? 0)));
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || opened.ino !== st.ino || opened.dev !== st.dev || opened.size !== st.size) return undefined;
    const bytes = Buffer.alloc(st.size);
    let offset = 0;
    while (offset < bytes.length) {
      const n = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!n) return undefined;
      offset += n;
    }
    const x: unknown = JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(bytes));
    if (!object(x) || x.schema !== LIVE_SCHEMA || typeof x.sessionId !== "string" || !UUID.test(x.sessionId)
      || typeof x.roundId !== "string" || !UUID.test(x.roundId) || !integer(x.seq, 1) || !integer(x.tick)
      || !integer(x.nextActionSeq, 1) || !["waiting", "ready", "busy", "stopped"].includes(String(x.phase))) {
      return error("LIVE_OBSERVATION_INVALID", "The game observation schema is invalid.");
    }
    if (x.sessionId !== q.sessionId || (q.roundId && x.roundId !== q.roundId)) {
      return error("LIVE_SESSION_MISMATCH", "The observation belongs to a different session or round.");
    }
    if (x.receipt !== undefined && x.receipt !== null && (!object(x.receipt) ||
      typeof x.receipt.id !== "string" || !ACTION_ID.test(x.receipt.id) || !integer(x.receipt.actionSeq, 1)
      || !["observed", "failed", "cancelled"].includes(String(x.receipt.status)))) {
      return error("LIVE_OBSERVATION_INVALID", "The latest action receipt is malformed.");
    }
    return x as Observation;
  } catch (e) {
    if (e instanceof LiveError) throw e;
    if (fileMissing(e)) return undefined;
    return error("LIVE_OBSERVATION_INVALID", "Unable to read the current game observation safely.");
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function publish(dir: string, file: "lease.json" | "request.json" | "stop.json", payload: object, exclusive = false) {
  const path = join(dir, file);
  const tmp = join(dir, ".mc-skill-live-" + randomBytes(12).toString("hex") + ".tmp");
  try {
    if (realpathSync.native(dir) !== dir || lstatSync(dir).isSymbolicLink()) return error("LIVE_PATH_OUTSIDE", "The game control directory changed.");
    writeFileSync(tmp, JSON.stringify(payload) + "\n", { flag: "wx", encoding: "utf8", mode: 0o600 });
    if (exclusive) linkSync(tmp, path); // publish one complete request; no other writer's action can be replaced
    else renameSync(tmp, path);
  } catch (e) {
    if (e instanceof LiveError) throw e;
    if ((e as NodeJS.ErrnoException)?.code === "EEXIST" && exclusive) return error("LIVE_CONFLICT", "One action is already queued. Watch for its receipt before issuing another.");
    return error("LIVE_MAILBOX_WRITE_FAILED", "Could not safely publish to the private game mailbox; no retry was performed.");
  } finally {
    try { unlinkSync(tmp); } catch { /* Atomic rename removes the temporary name. */ }
  }
}
let localLeaseSequence = 0;
function renew(dir: string, now: Observation): void {
  // Distinct across calls and CLI processes; the client only measures time since a new nonce.
  const seq = Math.max(Date.now() * 1024 + (process.pid % 1024), localLeaseSequence + 1);
  localLeaseSequence = seq;
  publish(dir, "lease.json", {sessionId: now.sessionId, roundId: now.roundId, seq});
}
let activeWaits = 0;
async function wait(dir: string, q: PlaytestLiveInput, decide: (o: Observation) => boolean, timeout: number): Promise<Observation | undefined> {
  if (activeWaits >= 8) return error("LIVE_WATCH_LIMIT", "Too many simultaneous observation waits; reuse an existing watch.");
  activeWaits++;
  try { return await waitUnchecked(dir, q, decide, timeout); }
  finally { activeWaits--; }
}
async function waitUnchecked(dir: string, q: PlaytestLiveInput, decide: (o: Observation) => boolean, timeout: number): Promise<Observation | undefined> {
  const deadline = performance.now() + timeout;
  while (true) {
    const now = readObservation(dir, q);
    if (now && decide(now)) return now;
    const left = deadline - performance.now();
    if (left <= 0) return undefined;
    // Watch on the directory, whose key survives atomic replacement of observation.json.
    await new Promise<void>(resolve => {
      let watcher: ReturnType<typeof watch> | undefined;
      const done = () => { clearTimeout(timer); watcher?.close(); resolve(); };
      const timer = setTimeout(done, Math.min(90, left));
      try { watcher = watch(dir, (_, name) => { if (!name || name.toString() === "observation.json") done(); }); watcher.on("error", done); }
      catch { /* timer fallback */ }
    });
  }
}

const resp = (code: string, message: string, extra: object = {}) => ({ok: false, code, message, ...extra});
export async function playtestLive(q: PlaytestLiveInput) {
  try {
    if (!UUID.test(q.sessionId) || (q.roundId && !UUID.test(q.roundId))) return resp("LIVE_SESSION_REQUIRED", "Use the explicit, generated session UUID and, for actions, the observed round UUID.");
    if (q.action !== "stop" && q.confirmed !== true) return resp("LIVE_CONFIRMATION_REQUIRED", "The user must authorize the dedicated local sandbox; confirmed is required when arming or acting.");
    if (q.action !== "watch" && !q.roundId) return resp("LIVE_ROUND_REQUIRED", "Watch first, then bind the action to exactly the reported roundId.");
    const dir = canonicalControlDir(q.sandboxDir);
    const current = readObservation(dir, q);
    if (!current) return resp("LIVE_CLIENT_NOT_READY", "The isolated client has not published a matching observation.");
    const timeout = Math.max(20, Math.min(2000, q.timeoutMs ?? 1200));
    if (q.action === "stop") {
      if (current.phase !== "stopped") publish(dir, "stop.json", {sessionId: current.sessionId, roundId: current.roundId});
      const stopped = await wait(dir, q, o => o.phase === "stopped", timeout);
      return stopped ? {ok: true, code: "LIVE_STOPPED", observation: stopped}
        : resp("LIVE_STOP_NOT_OBSERVED", "Stop was requested but has not been observed. Do not issue more actions; use the test window's Escape key if needed.");
    }
    if (q.action === "watch") {
      if (current.phase !== "stopped") renew(dir, current);
      const result = q.afterSeq === undefined || current.seq > q.afterSeq ? current : await wait(dir, q, x => x.seq > q.afterSeq!, timeout);
      return {ok: true, code: result ? "LIVE_OBSERVATION" : "LIVE_NO_NEW_OBSERVATION", observation: result ?? null, runtimeVerification: "observation_only"};
    }
    if (!q.id || !ACTION_ID.test(q.id) || !integer(q.actionSeq, 1) || !integer(q.observedSeq, 1)
      || !q.key || !["forward", "back", "left", "right"].includes(q.key) || !integer(q.ticks, 1) || q.ticks! > 12) {
      return resp("LIVE_ACTION_INVALID", "Specify id, actionSeq, observedSeq, a directional key, and 1–12 ticks.");
    }
    const final = (o: Observation) => {
      if (!o.receipt || o.receipt.id !== q.id || o.receipt.actionSeq !== q.actionSeq) return undefined;
      return {ok: o.receipt.status === "observed", code: o.receipt.code ?? "LIVE_" + o.receipt.status.toUpperCase(),
        receipt: o.receipt, observation: o, runtimeVerification: o.receipt.status,
      };
    };
    const prior = final(current);
    if (prior) return {...prior, duplicate: true};
    if (current.phase !== "ready") return resp(current.phase === "busy" ? "LIVE_CONFLICT" : "LIVE_NOT_ARMED", "Watch for a ready, focused sandbox before acting.", {observation: current});
    if (q.actionSeq !== current.nextActionSeq) return resp("LIVE_ACTION_SEQUENCE", "Action sequence was already used or is not next; do not resend the movement.", {observation: current});
    if (q.observedSeq! > current.seq || current.seq - q.observedSeq! > MAX_OBSERVATION_GAP) return resp("LIVE_STALE_OBSERVATION", "Re-read the current observation before choosing a new action.", {observation: current});
    renew(dir, current);
    publish(dir, "request.json", {sessionId: current.sessionId, roundId: current.roundId, id: q.id,
      actionSeq: q.actionSeq, observedSeq: q.observedSeq, key: q.key, ticks: q.ticks}, true);
    const result = await wait(dir, q, o => !!final(o) || o.phase === "stopped", timeout);
    return (result && final(result)) ?? resp("LIVE_ACTION_NOT_OBSERVED", "The action may have been delivered; it was not verified. Watch this round or request stop, do not resend it.", {id: q.id, actionSeq: q.actionSeq, runtimeVerification: "unverified"});
  } catch (e) {
    return e instanceof LiveError ? resp(e.code, e.message)
      : fileMissing(e) ? resp("LIVE_CLIENT_NOT_READY", "The explicit sandbox/control directory is not present.")
      : resp("LIVE_IO_ERROR", "Could not reach the explicit local Playtest session.");
  }
}
