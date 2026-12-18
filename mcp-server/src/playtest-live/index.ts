import { randomBytes } from "node:crypto";
import { constants, closeSync, fstatSync, linkSync, lstatSync, openSync, opendirSync, readSync, realpathSync, renameSync, unlinkSync, watch, writeFileSync } from "node:fs";
import { isAbsolute, join, parse, relative, sep } from "node:path";
import { performance } from "node:perf_hooks";
import { resolvePlaytestAuthRoot } from "../utils/auto-mode.js";

export const LIVE_SCHEMA = "mc-skill/playtest-live@1";
export const LIVE_FRAME_SCHEMA = "mc-skill/playtest-live-frame@1";
const FRAME_JPEG_MAX = 96 * 1024;
const FRAME_MAX = 4 * Math.ceil(FRAME_JPEG_MAX / 3) + 2048;
const FRAME_MS = 2000;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const ACTION_ID = /^[A-Za-z0-9_-]{1,80}$/;
const LIMIT_BYTES = 8192;
const MAX_OBSERVATION_GAP = 8;
const OBSERVATION_SNAPSHOT = /^observation[.]v2[.][0-9]{16}[.]([a-f0-9-]{36})[.]json$/;
type Action = "watch" | "act" | "stop" | "frame";
export type PlaytestLiveInput = {
  action: Action; sandboxDir: string; sessionId: string; roundId?: string; confirmed?: boolean;
  afterSeq?: number; afterFrameSeq?: number; timeoutMs?: number; id?: string; actionSeq?: number; observedSeq?: number;
  key?: "forward" | "back" | "left" | "right"; ticks?: number;
};
type Receipt = { id: string; actionSeq: number; status: "observed" | "failed" | "cancelled"; code?: string; [key: string]: unknown };
type Observation = {
  schema: typeof LIVE_SCHEMA; sessionId: string; roundId: string; seq: number; tick: number;
  phase: "waiting" | "ready" | "busy" | "stopped"; nextActionSeq: number; receipt?: Receipt; frameOptIn?: boolean;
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

function newestObservation(dir: string): {name: string; round?: string} {
  let current = "", round: string | undefined, count = 0, entries = 0;
  const handle = opendirSync(dir);
  try {
    for (let e; (e = handle.readSync()) !== null;) {
      if (++entries > 160) return error("LIVE_OBSERVATION_INVALID", "The live mailbox exceeded its bounded entry count.");
      const m = OBSERVATION_SNAPSHOT.exec(e.name);
      if (!m) continue;
      if (++count > 48 || !UUID.test(m[1])) return error("LIVE_OBSERVATION_INVALID", "Invalid or excessive game observation history.");
      if (e.name > current) { current = e.name; round = m[1]; }
    }
  } finally { handle.closeSync(); }
  return {name: current || "observation.json", round}; // Legacy generated clients remain readable.
}
function readObservation(dir: string, q: PlaytestLiveInput): Observation | undefined {
  let fd: number | undefined;
  try {
    const selected = newestObservation(dir);
    const p = join(dir, selected.name);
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
    if (selected.round && selected.round !== x.roundId) {
      return error("LIVE_OBSERVATION_INVALID", "The snapshot path and observation round disagree.");
    }
    if (x.sessionId !== q.sessionId || (q.roundId && x.roundId !== q.roundId)) {
      return error("LIVE_SESSION_MISMATCH", "The observation belongs to a different session or round.");
    }
    if (x.observationProtocol === "bounded-worker-v2") {
      if (!integer(x.observedAt, 1)) return error("LIVE_OBSERVATION_INVALID", "The worker observation lacks a valid sample time.");
      const age = Date.now() - (x.observedAt as number);
      if (x.phase !== "stopped" && q.action !== "stop" && (age < 0 || age >= 2000)) {
        if (scopeRevoked(dir,checkBox(dir),x as Observation)) return error(q.action==="frame" ? "LIVE_FRAME_REVOKED" : "LIVE_SCOPE_REVOKED","The local game scope has ended.");
        return error("LIVE_OBSERVATION_STALE", "The local client has not published a fresh sample.");
      }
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

function publish(dir: string, file: "lease.json" | "request.json" | "stop.json" | "frame-request.json" | `lease.v2.${string}.json`, payload: object, exclusive = false) {
  const path = join(dir, file);
  const tmp = join(dir, ".mc-skill-live-" + randomBytes(12).toString("hex") + ".tmp");
  try {
    if (realpathSync.native(dir) !== dir || lstatSync(dir).isSymbolicLink()) return error("LIVE_PATH_OUTSIDE", "The game control directory changed.");
    writeFileSync(tmp, JSON.stringify(payload) + "\n", { flag: "wx", encoding: "utf8", mode: 0o600 });
    if (exclusive) linkSync(tmp, path); // publish one complete request; no other writer's action can be replaced
    else renameSync(tmp, path);
  } catch (e) {
    if (e instanceof LiveError) throw e;
    const lease = file.startsWith("lease");
    if ((e as NodeJS.ErrnoException)?.code === "EEXIST" && exclusive) {
      if (lease) return error("LIVE_LEASE_CONFLICT", "The same lease nonce was already published; no action was submitted.");
      if (file === "frame-request.json") return error("LIVE_FRAME_BUSY", "A frame request is already queued. No existing request was replaced.");
      return error("LIVE_CONFLICT", "One action is already queued. Watch for its receipt before issuing another.");
    }
    const kind = lease ? "control lease" : file === "stop.json" ? "stop request" : file === "frame-request.json" ? "frame request" : "action request";
    return error("LIVE_MAILBOX_WRITE_FAILED", "Could not safely publish the local "+kind+"; no retry was performed.");
  } finally {
    try { unlinkSync(tmp); } catch { /* Atomic rename removes the temporary name. */ }
  }
}
let localLeaseSequence = 0;
function renew(dir: string, now: Observation): void {
  // Distinct across calls and CLI processes; the client only measures time since a new nonce.
  const seq = Math.max(Date.now() * 1024 + (process.pid % 1024), localLeaseSequence + 1);
  localLeaseSequence = seq;
  const body = {sessionId: now.sessionId, roundId: now.roundId, seq};
  if (now.leaseProtocol !== "immutable-v2") { publish(dir, "lease.json", body); return; }
  const backlog = opendirSync(dir);
  try {
    let count = 0, entries = 0;
    for (let e; (e = backlog.readSync()) !== null;) {
      if (++entries > 160 || (/^lease[.]v2[.].*[.]json$/.test(e.name) && ++count >= 64))
        return error("LIVE_LEASE_LIMIT", "The private lease mailbox has reached its limit; stop or start a fresh test directory.");
    }
  } finally { backlog.closeSync(); }
  if (!Number.isSafeInteger(seq) || seq <= 0) return error("LIVE_LEASE_LIMIT", "Invalid control lease sequence.");
  const version = String(seq).padStart(16, "0");
  publish(dir, `lease.v2.${version}.${now.roundId}.json`, body, true);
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
  let watcher: ReturnType<typeof watch> | undefined;
  let dirty = false;
  let wake: (() => void) | undefined;
  const signal = () => { dirty = true; wake?.(); };
  // One bounded watcher is registered before the first read. Signals are only hints;
  // they neither carry data nor bypass the identity, freshness or revocation checks.
  try {
    watcher = watch(dir, (_, name) => {
      const file = name?.toString();
      if (!file || file === "observation.json" || OBSERVATION_SNAPSHOT.test(file) ||
          (q.action === "frame" && (file === "frame.json" || file === "stop.json" || file === "revoked.v2."+q.roundId+".json"))) signal();
    });
    watcher.on("error", () => { watcher?.close(); watcher = undefined; signal(); });
  } catch { /* bounded timer fallback */ }
  try {
    while (true) {
      dirty = false;
      const now = readObservation(dir, q);
      if (now && decide(now)) return now;
      const left = deadline - performance.now();
      if (left <= 0) return undefined;
      await new Promise<void>(resolve => {
        const done = () => { clearTimeout(timer); wake = undefined; resolve(); };
        const timer = setTimeout(done, Math.min(90, left));
        wake = done;
        if (dirty) done();
      });
    }
  } finally { watcher?.close(); }
}

const resp = (code: string, message: string, extra: object = {}) => ({ok: false, code, message, ...extra});
type BoxIdentity = {ino: number; dev: number};
type LocalViewer = (bytes: Buffer, expiresAt: number, stillValid: () => boolean) => void;
function checkBox(dir: string, identity?: BoxIdentity): BoxIdentity {
  const s = lstatSync(dir);
  if (!s.isDirectory() || s.isSymbolicLink() || realpathSync.native(dir) !== dir ||
      (identity && (identity.ino !== s.ino || identity.dev !== s.dev))) {
    return error("LIVE_PATH_OUTSIDE", "The authorized frame mailbox changed.");
  }
  return s;
}
function readFrameMailbox(dir: string, box: BoxIdentity, file: "frame.json" | "stop.json" | `revoked.v2.${string}.json`, cap: number): unknown {
  let fd: number | undefined;
  try {
    checkBox(dir, box);
    const path = join(dir, file);
    const before = lstatSync(path);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size < 2 || before.size > cap ||
        realpathSync.native(path) !== path) {
      return error("LIVE_FRAME_INVALID", "The private frame mailbox did not contain a bounded regular file.");
    }
    fd = openSync(path, constants.O_RDONLY | (process.platform === "win32" ? 0 : (constants.O_NOFOLLOW ?? 0)));
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || opened.ino !== before.ino || opened.dev !== before.dev ||
        opened.size !== before.size) return undefined; // atomically replaced, never read from a substituted descriptor
    checkBox(dir, box);
    const bytes = Buffer.alloc(opened.size);
    let i = 0;
    while (i < bytes.length) {
      const n = readSync(fd, bytes, i, bytes.length - i, i);
      if (!n) return undefined;
      i += n;
    }
    checkBox(dir, box);
    const after = lstatSync(path);
    if (!after.isFile() || after.isSymbolicLink() || after.nlink !== 1 || after.ino !== opened.ino ||
        after.dev !== opened.dev || after.size !== opened.size || after.mtimeMs !== opened.mtimeMs) return undefined;
    return JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(bytes));
  } catch (e) {
    if (e instanceof LiveError) throw e;
    if (fileMissing(e)) return undefined;
    return error("LIVE_FRAME_INVALID", "The private frame mailbox could not be checked safely.");
  } finally { if (fd !== undefined) closeSync(fd); }
}
function jpegDimensions(image: Buffer): [number, number] | undefined {
  const n = image.length;
  if (n < 12 || image.readUInt16BE(0) !== 0xffd8 || image.readUInt16BE(n - 2) !== 0xffd9) return undefined;
  let i = 2;
  while (i + 4 <= n) {
    if (image[i++] !== 0xff) return undefined;
    while (i < n && image[i] === 0xff) i++;
    const marker = image[i++];
    if (i + 2 > n || marker === 0xda || marker === 0xd9) return undefined;
    const length = image.readUInt16BE(i);
    if (length < 2 || i + length > n) return undefined;
    if (marker === 0xc0 || marker === 0xc2) {
      if (length < 8 || image[i + 2] !== 8) return undefined;
      return [image.readUInt16BE(i + 5), image.readUInt16BE(i + 3)];
    }
    i += length;
  }
  return undefined;
}
type FrameMetadata = {
  sessionId: string; roundId: string; frameSeq: number; tick: number; observedSeq: number;
  capturedAt: number; width: number; height: number; mimeType: "image/jpeg";
};
function verifiedFrame(x: unknown, now: Observation, requestId: string, start: number, afterFrameSeq: number) {
  if (x === undefined) return undefined;
  if (!object(x)) return error("LIVE_FRAME_INVALID", "Expected a bounded private frame envelope.");
  // Leftover data or a late response to somebody else's request is not this call's frame.
  if (x.requestId !== requestId || x.sessionId !== now.sessionId || x.roundId !== now.roundId) return undefined;
  if (x.schema !== LIVE_FRAME_SCHEMA || !integer(x.frameSeq, 1) || !integer(x.tick) ||
      !integer(x.observedSeq, 1) || !integer(x.capturedAt, 1) || !integer(x.width, 1) ||
      !integer(x.height, 1) || x.mimeType !== "image/jpeg" || typeof x.dataBase64 !== "string") {
    return error("LIVE_FRAME_INVALID", "The matching frame's fields are invalid.");
  }
  const frameSeq = x.frameSeq as number, tick = x.tick as number, observedSeq = x.observedSeq as number;
  const capturedAt = x.capturedAt as number, width = x.width as number, height = x.height as number;
  const time = Date.now();
  if (frameSeq <= afterFrameSeq || tick > now.tick || now.tick - tick > 40 || observedSeq > now.seq ||
      capturedAt < start || capturedAt > time || time - capturedAt >= FRAME_MS || time - start >= FRAME_MS) return undefined;
  const b64 = x.dataBase64;
  if (width > 512 || height > 384 || b64.length > 4 * Math.ceil(FRAME_JPEG_MAX / 3) ||
      b64.length === 0 || b64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) {
    return error("LIVE_FRAME_INVALID", "The frame exceeds the image bounds or is not valid base64.");
  }
  const bytes = Buffer.from(b64, "base64");
  const dimensions = jpegDimensions(bytes);
  if (bytes.length > FRAME_JPEG_MAX || bytes.toString("base64") !== b64 ||
      !dimensions || dimensions[0] !== width || dimensions[1] !== height) {
    return error("LIVE_FRAME_INVALID", "The frame is not a matching bounded JPEG.");
  }
  const frame: FrameMetadata = {sessionId: now.sessionId, roundId: now.roundId, frameSeq, tick, observedSeq, capturedAt, width, height, mimeType: "image/jpeg"};
  return {frame, bytes};
}
function scopeRevoked(dir: string, box: BoxIdentity, current: Observation): boolean {
  const token = readFrameMailbox(dir, box, `revoked.v2.${current.roundId}.json`, LIMIT_BYTES);
  if (token === undefined) return false;
  if (!object(token) || token.roundId !== current.roundId || token.sessionId !== current.sessionId)
    return error("LIVE_OBSERVATION_INVALID", "The local revocation marker does not match this round.");
  return true;
}
function requireFrameScope(dir: string, box: BoxIdentity, current: Observation, initial: boolean) {
  checkBox(dir, box);
  const stop = readFrameMailbox(dir, box, "stop.json", LIMIT_BYTES);
  if (current.phase === "stopped" || scopeRevoked(dir, box, current) ||
      (object(stop) && stop.sessionId === current.sessionId && stop.roundId === current.roundId)) {
    return error("LIVE_FRAME_REVOKED", "This round was stopped. The frame request was not accepted.");
  }
  if (current.frameOptIn !== true || (current.phase !== "ready" && current.phase !== "busy")) {
    return error(initial ? "LIVE_FRAME_NOT_READY" : "LIVE_FRAME_REVOKED",
      "A focused, opted-in local client with a current lease is required. A frame never renews the lease.");
  }
}
async function getFrame(dir: string, q: PlaytestLiveInput, current: Observation, timeout: number,
                        showLocalFrame?: LocalViewer) {
  if (process.env.MC_SKILL_PLAYTEST_ALLOW !== "1") return resp("LIVE_FRAME_CONFIRMATION_REQUIRED", "Explicitly authorize the local Playtest root for framebuffer capture.");
  if (q.afterFrameSeq !== undefined && !integer(q.afterFrameSeq)) return resp("LIVE_FRAME_INVALID", "afterFrameSeq must be a non-negative frame sequence.");
  if (relative(q.sandboxDir, realpathSync.native(q.sandboxDir)) !== "" || join(realpathSync.native(q.sandboxDir), "playtest-live") !== dir) return resp("LIVE_PATH_OUTSIDE", "Use the canonical authorized game directory.");
  const box = checkBox(dir);
  requireFrameScope(dir, box, current, true);
  const requestId = randomBytes(12).toString("hex");
  const started = Date.now();
  checkBox(dir, box);
  publish(dir, "frame-request.json", {sessionId: current.sessionId, roundId: current.roundId, requestId, requestedAt: started}, true);
  let accepted: ReturnType<typeof verifiedFrame>;
  const after = q.afterFrameSeq ?? 0;
  const answer = await wait(dir, q, now => {
    requireFrameScope(dir, box, now, false);
    const rawFrame = readFrameMailbox(dir, box, "frame.json", FRAME_MAX);
    if (rawFrame === undefined) return false; // No bytes to verify against a second snapshot yet.
    // Re-read after checking bounded bytes to reject a round/focus/stop change that raced the read.
    const latest = readObservation(dir, q);
    if (!latest || latest.seq < now.seq) return false;
    requireFrameScope(dir, box, latest, false);
    accepted = verifiedFrame(rawFrame, latest, requestId, started, after);
    return !!accepted;
  }, Math.min(timeout, FRAME_MS));
  if (!answer || !accepted) return resp("LIVE_FRAME_NOT_OBSERVED", "No fresh matching frame arrived. A frame never counts as action or Playtest evidence.");
  // MCP and the normal CLI call without this callback: no pixels or path are returned.
  if (showLocalFrame) {
    const frameSeq = accepted.frame.frameSeq;
    const expiresAt = Math.min(started, accepted.frame.capturedAt) + FRAME_MS;
    showLocalFrame(accepted.bytes, expiresAt, () => {
      if (Date.now() >= expiresAt) return false;
      try {
        const now = readObservation(dir, q);
        if (!now) return false;
        requireFrameScope(dir, box, now, false);
        const value = readFrameMailbox(dir, box, "frame.json", FRAME_MAX);
        return object(value) && value.sessionId === q.sessionId && value.roundId === q.roundId &&
          value.requestId === requestId && value.frameSeq === frameSeq;
      } catch { return false; }
    });
  }
  return {ok: true, code: "LIVE_FRAME", frame: accepted.frame, runtimeVerification: "frame_only"};
}

export async function playtestLive(q: PlaytestLiveInput, showLocalFrame?: LocalViewer) {
  const measuringStop=q.action==="stop" && process.env.MC_SKILL_PLAYTEST_LIVE_STOP_DIAGNOSTICS==="1";
  const startStopMono=measuringStop ? performance.now() : 0;
  const stopEnteredAt=measuringStop ? Date.now() : 0;
  try {
    if (!UUID.test(q.sessionId) || (q.roundId && !UUID.test(q.roundId))) return resp("LIVE_SESSION_REQUIRED", "Use the explicit, generated session UUID and, for actions or a frame, the observed round UUID.");
    if (q.action !== "stop" && q.confirmed !== true) return resp("LIVE_CONFIRMATION_REQUIRED", "The user must authorize the dedicated local sandbox; confirmed is required to arm, act, or capture.");
    if (q.action !== "watch" && !q.roundId) return resp("LIVE_ROUND_REQUIRED", "Watch first, then bind this request to exactly the reported roundId.");
    const dir = canonicalControlDir(q.sandboxDir);
    const stopSandboxMs=measuringStop ? performance.now()-startStopMono : 0;
    const current = readObservation(dir, q);
    const stopObservationMs=measuringStop ? performance.now()-startStopMono : 0;
    if (!current) return resp("LIVE_CLIENT_NOT_READY", "The isolated client has not published a matching observation.");
    const timeout = Math.max(20, Math.min(2000, q.timeoutMs ?? 1200));
    if (q.action === "frame") return await getFrame(dir, q, current, timeout, showLocalFrame);
    if (q.action === "stop") {
      const delivered=current.phase!=="stopped";
      if (delivered) publish(dir, "stop.json", {sessionId: current.sessionId, roundId: current.roundId});
      const stopPublishedAt=measuringStop && delivered ? Date.now() : null;
      const stopPublicationMs=measuringStop && delivered ? Math.round(performance.now()-startStopMono) : null;
      const stopped = await wait(dir, q, o => o.phase === "stopped", timeout);
      const result=stopped ? {ok: true, code: "LIVE_STOPPED", observation: stopped}
        : resp("LIVE_STOP_NOT_OBSERVED", "Stop was requested but has not been observed. Do not issue more actions; use the test window's Escape key if needed.");
      if (!measuringStop) return result;
      return {...result,stopTiming:{
        enteredAt:stopEnteredAt, sandboxVerifiedMs:Math.round(stopSandboxMs),
        observationVerifiedMs:Math.round(stopObservationMs), publishedMs:stopPublicationMs,
        publishedAt:stopPublishedAt, returnedMs:Math.round(performance.now()-startStopMono),
        gameStoppedAt:integer(stopped?.observedAt,1) ? stopped!.observedAt as number : null,
        gameStoppedTick:stopped?.tick ?? null,
      }};
    }
    if (q.action === "watch") {
      if (current.phase !== "stopped" && scopeRevoked(dir, checkBox(dir), current))
        return resp("LIVE_SCOPE_REVOKED", "The local game scope has ended; no lease was renewed.");
      if (current.phase !== "stopped") renew(dir, current);
      const result = q.afterSeq === undefined || current.seq > q.afterSeq ? current : await wait(dir, q, x => x.seq > q.afterSeq!, timeout);
      return {ok: true, code: result ? "LIVE_OBSERVATION" : "LIVE_NO_NEW_OBSERVATION", observation: result ?? null, runtimeVerification: "observation_only"};
    }
    if (current.phase !== "stopped" && scopeRevoked(dir, checkBox(dir), current))
      return resp("LIVE_SCOPE_REVOKED", "The local game scope has ended; no action was submitted.");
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
