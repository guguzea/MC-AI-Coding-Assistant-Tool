import { createHash } from "node:crypto";
import { isGuiTransferSupported } from "../generators/playtest-gui-transfer.js";
import { PLAYTEST_CAPABILITY_PROFILES, PLAYTEST_DRIVER_MODES, PLAYTEST_VERIFIED_TIER } from "../generators/playtest-driver.js";

const SCHEMA = "mc-skill/playtest-steps@1";
const LEGACY_ACTIONS = new Set([
  "wait", "touch", "waitfile", "mark", "look", "fly", "move", "cmd", "goto", "scan", "assert",
  "waitfor", "shot", "break", "gui", "use", "clickchat", "newworld", "stop", "intent", "waitintent", "land",
]);
const MAX_SOURCE_LINES = 1024, MAX_LINE_BYTES = 4096, MAX_TOTAL_BYTES = 128 * 1024;
const TRANSFER_KEYS = ["slot", "item", "slotDelta", "inventoryDelta", "timeout"];
type InputTarget = { platform: string; version: string; driverMode?: string; capabilityProfile?: string };
type Target = Required<InputTarget>;
type LegacyStep = {
  id: string; action: string;
  args: { text: string };
  expect: { kind: "legacy_driver" | "screen_open_click_close" };
  timeout: { kind: "legacy_driver_and_round_budget" };
};
type TransferStep = {
  id: string; action: "gui_transfer";
  args: { slot: number; item: string };
  expect: { kind: "inventory_transfer"; slotDelta: number; inventoryDelta: number };
  timeout: { kind: "ticks"; ticks: number };
};
export type PlaytestStep = LegacyStep | TransferStep;
type Issue = { code: string; message: string; stepId?: string; sourceLine?: number };
export type PlaytestStepContract = {
  schema: typeof SCHEMA; ok: boolean; status: "ready" | "invalid" | "unsupported";
  target: Target; steps: PlaytestStep[]; executablePlan: string[];
  issues: Issue[]; planSha256?: string; runtimeVerification: "not_run";
};

function targetOf(input: InputTarget): Target {
  return {
    platform: input.platform.trim().toLowerCase(), version: input.version.trim(),
    driverMode: input.driverMode ?? "external_bridge", capabilityProfile: input.capabilityProfile ?? "strict_survival",
  };
}
function stepId(i: number): string { return "step-" + String(i).padStart(3, "0"); }
function planDigest(target: Target, steps: PlaytestStep[], plan: string[]): string {
  return createHash("sha256").update(JSON.stringify([SCHEMA, target, steps, plan])).digest("hex");
}
function supportsInterpreter(t: Target): boolean {
  return t.driverMode !== "external_bridge" && PLAYTEST_VERIFIED_TIER.some(x => x.platform === t.platform && x.version === t.version);
}
function transferArgs(s: string): Omit<TransferStep, "id" | "action"> | undefined {
  const options = new Map<string, string>();
  for (const token of s.split(/\s+/)) {
    const at = token.indexOf("=");
    if (at <= 0) return undefined;
    const key = token.slice(0, at), value = token.slice(at + 1);
    if (!TRANSFER_KEYS.includes(key) || options.has(key) || !value) return undefined;
    options.set(key, value);
  }
  const int = (key: string, min: number, max: number, fallback?: number) => {
    const raw = options.get(key);
    if (raw === undefined) return fallback;
    if (!/^-?\d{1,6}$/.test(raw)) return undefined;
    const n = Number(raw);
    return n >= min && n <= max ? n : undefined;
  };
  const slot = int("slot", 0, 255), slotDelta = int("slotDelta", -4096, -1);
  const inventoryDelta = int("inventoryDelta", 1, 4096), ticks = int("timeout", 1, 1200, 80);
  const item = options.get("item");
  if (slot === undefined || slotDelta === undefined || inventoryDelta === undefined || ticks === undefined
    || !item || item.length > 256 || !/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(item)) return undefined;
  return { args: { slot, item }, expect: { kind: "inventory_transfer", slotDelta, inventoryDelta }, timeout: { kind: "ticks", ticks } };
}
function lowerLegacy(s: LegacyStep): string {
  return s.args.text.length ? s.action + " " + s.args.text : s.action;
}
function lowerTransfer(s: TransferStep): string {
  return "gui_transfer slot=" + s.args.slot + " item=" + s.args.item + " slotDelta=" + s.expect.slotDelta
    + " inventoryDelta=" + s.expect.inventoryDelta + " timeout=" + s.timeout.ticks;
}

/** Lower existing line-based plans once. Legacy options and their execution semantics stay in the Java interpreter. */
export function compilePlaytestSteps(lines: readonly string[], input: InputTarget): PlaytestStepContract {
  const target = targetOf(input);
  const steps: PlaytestStep[] = [], issues: Issue[] = [], executablePlan: string[] = [];
  const finish = (status: PlaytestStepContract["status"]): PlaytestStepContract => ({
    schema: SCHEMA, ok: status === "ready", status, target, steps,
    executablePlan: status === "ready" ? executablePlan : [], issues, runtimeVerification: "not_run",
    ...(status === "ready" ? { planSha256: planDigest(target, steps, executablePlan) } : {}),
  });
  if (lines.length > MAX_SOURCE_LINES) {
    issues.push({ code: "PLAN_LIMIT", message: "Plan exceeds 1,024 input lines." });
    return finish("invalid");
  }
  if (!(PLAYTEST_DRIVER_MODES as readonly string[]).includes(target.driverMode)
    || !(PLAYTEST_CAPABILITY_PROFILES as readonly string[]).includes(target.capabilityProfile)) {
    issues.push({ code: "INVALID_TARGET", message: "Unknown playtest driver mode or capability profile." });
    return finish("invalid");
  }
  let total = 0, ord = 0, unsupported = false, invalid = false;
  for (const [i, raw] of lines.entries()) {
    if (typeof raw !== "string") { issues.push({ code: "INVALID_LINE", sourceLine: i + 1, message: "Expected one text command per line." }); invalid = true; continue; }
    const bytes = Buffer.byteLength(raw);
    total += bytes;
    if (bytes > MAX_LINE_BYTES || total > MAX_TOTAL_BYTES) {
      issues.push({ code: "PLAN_LIMIT", sourceLine: i + 1, message: "Plan exceeds per-line or total input limit." });
      return finish("invalid");
    }
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const id = stepId(++ord), sourceLine = i + 1;
    if (/[\r\n\0]/.test(raw)) {
      issues.push({ code: "INVALID_LINE", stepId: id, sourceLine, message: "Expected exactly one text command per line." }); invalid = true; continue;
    }
    const split = line.search(/\s/);
    const action = split < 0 ? line : line.slice(0, split), text = split < 0 ? "" : line.slice(split + 1).trim();
    if (action === "gui_transfer") {
      const parsed = transferArgs(text);
      if (!parsed) {
        issues.push({ code: "GUI_TRANSFER_ARGS", stepId: id, sourceLine, message: "Use gui_transfer slot=<0–255> item=<id> slotDelta=<negative> inventoryDelta=<positive> [timeout=<ticks>]." }); invalid = true; continue;
      }
      const step: TransferStep = { id, action, ...parsed };
      steps.push(step);
      executablePlan.push(lowerTransfer(step));
      if (!isGuiTransferSupported(target.platform, target.version, target.driverMode)) {
        issues.push({ code: "GUI_TRANSFER_UNSUPPORTED", stepId: id, sourceLine, message: "GUI transfer is unavailable for " + target.platform + " " + target.version + " / " + target.driverMode + ". Use an exact supported temporary client target; see guiCoverageOnly." });
        unsupported = true;
      }
    } else if (LEGACY_ACTIONS.has(action)) {
      const step: LegacyStep = {
        id, action, args: { text }, expect: { kind: action === "gui" ? "screen_open_click_close" : "legacy_driver" },
        timeout: { kind: "legacy_driver_and_round_budget" },
      };
      steps.push(step);
      executablePlan.push(lowerLegacy(step));
    } else {
      issues.push({ code: "ACTION_UNKNOWN", stepId: id, sourceLine, message: "Unknown playtest action: " + action.slice(0, 100) }); invalid = true;
    }
  }
  if (ord === 0) {
    issues.push({ code: "PLAN_EMPTY", message: "The plan must contain at least one executable step." });
    invalid = true;
  }
  if (!supportsInterpreter(target)) {
    issues.push({ code: "INTERPRETER_UNSUPPORTED", message: "The selected mode/version has no verified temporary Java plan interpreter; no executable plan was emitted." });
    unsupported = true;
  }
  return finish(invalid ? "invalid" : unsupported ? "unsupported" : "ready");
}

const plain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

/** Validate the very same artifact passed through lowering to the real generator, without running any steps. */
export function verifyPlaytestStepContract(value: unknown): { ok: boolean; code: string; message: string; stepIds: string[] } {
  const fail = (code: string, message: string) => ({ ok: false, code, message, stepIds: [] });
  if (!plain(value) || value.schema !== SCHEMA || value.status !== "ready" || value.ok !== true || value.runtimeVerification !== "not_run"
    || !plain(value.target) || !Array.isArray(value.executablePlan) || !Array.isArray(value.steps)
    || value.executablePlan.length > MAX_SOURCE_LINES || value.steps.length > MAX_SOURCE_LINES) {
    return fail("STEP_CONTRACT_INVALID", "Expected a ready mc-skill/playtest-steps@1 artifact.");
  }
  const t = value.target;
  if (typeof t.platform !== "string" || typeof t.version !== "string"
    || typeof t.driverMode !== "string" || typeof t.capabilityProfile !== "string"
    || !value.executablePlan.every(x => typeof x === "string")) {
    return fail("STEP_CONTRACT_INVALID", "Expected explicit target fields and executable plan lines.");
  }
  const canonical = compilePlaytestSteps(value.executablePlan, {
    platform: t.platform, version: t.version, driverMode: t.driverMode, capabilityProfile: t.capabilityProfile,
  });
  if (!canonical.ok || canonical.planSha256 !== value.planSha256
    || JSON.stringify(canonical.steps) !== JSON.stringify(value.steps)
    || JSON.stringify(canonical.executablePlan) !== JSON.stringify(value.executablePlan)) {
    return fail("STEP_CONTRACT_MISMATCH", "Contract target, lowered lines, identifiers or assertions do not match.");
  }
  return { ok: true, code: "STEP_CONTRACT_READY", message: "Generation contract verified; runtime was not executed.", stepIds: canonical.steps.map(s => s.id) };
}
