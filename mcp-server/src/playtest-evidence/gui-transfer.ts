/** Machine-readable GUI observations from canonical, round-bound driver log lines. */
type GuiCode = "passed" | "gui_transfer_timeout" | "gui_transfer_mismatch" | "gui_transfer_unverified" | "gui_transfer_bad_args";
type Delta = { slot: number; inventory: number };
type GuiEvent = {
  stepId: string; roundId: string; code: GuiCode; status: "passed" | "failed" | "unverified"; detail: string;
  expected?: Delta; actual?: Delta;
};
const STEP_ID = /^step-(?:\d{3}|\d{4})$/;
const EVENT = /^\[QA\] gui_transfer (passed|gui_transfer_timeout|gui_transfer_mismatch|gui_transfer_unverified|gui_transfer_bad_args) round=([a-f0-9-]{36}) (step-\d{3,4})(?: (.{0,220}))?$/;
const VALUES = /^expected slot=(-?\d{1,6}) inventory=(-?\d{1,6})(?: actual slot=(-?\d{1,6}) inventory=(-?\d{1,6}))?(?: |$)/;
export const GUI_TRANSFER_EVIDENCE_LIMIT = 1024;

function parse(line: string): GuiEvent | undefined {
  const match = EVENT.exec(line);
  if (!match) return undefined;
  const code = match[1] as GuiCode;
  const numbers = VALUES.exec(match[4] ?? "");
  const expected = numbers ? { slot: Number(numbers[1]), inventory: Number(numbers[2]) } : undefined;
  const actual = numbers?.[3] !== undefined ? { slot: Number(numbers[3]), inventory: Number(numbers[4]) } : undefined;
  // An event labelled "passed" is insufficient without the actual two numeric observations.
  if (code === "passed" && (!expected || !actual || expected.slot >= 0 || expected.inventory <= 0
    || actual.slot !== expected.slot || actual.inventory !== expected.inventory)) return undefined;
  if ((code === "gui_transfer_timeout" || code === "gui_transfer_mismatch") && (!expected || !actual)) return undefined;
  return {
    stepId: match[3]!, roundId: match[2]!, code, detail: match[4] ?? "",
    status: code === "passed" ? "passed" : code === "gui_transfer_unverified" ? "unverified" : "failed",
    ...(expected ? { expected } : {}), ...(actual ? { actual } : {}),
  };
}
type Query = {
  lines: string[]; capped: boolean; declaredIds: unknown; completeRoundId?: string;
  exitCode: number | null; terminalDetail: unknown; qaError: number | null; firstQaError: unknown;
};

export function collectGuiTransferEvidence(q: Query) {
  const required = Array.isArray(q.declaredIds) && q.declaredIds.length <= GUI_TRANSFER_EVIDENCE_LIMIT
    && q.declaredIds.every(x => typeof x === "string" && STEP_ID.test(x))
    && new Set(q.declaredIds).size === q.declaredIds.length
    ? q.declaredIds as string[] : undefined;
  if ((q.declaredIds === undefined || required?.length === 0) && q.lines.length === 0 && !q.capped) {
    return { state: "absent" as const, requiredIds: [], records: [], missingIds: [], issue: undefined, terminalUnverified: false };
  }
  const records: GuiEvent[] = [], seen = new Set<string>();
  let malformed = q.capped || !required || !q.completeRoundId;
  for (const line of q.lines) {
    const event = parse(line);
    if (!event || !required?.includes(event.stepId) || event.roundId !== q.completeRoundId || seen.has(event.stepId)) {
      malformed = true; continue;
    }
    seen.add(event.stepId); records.push(event);
  }
  const missingIds = (required ?? []).filter(id => !records.some(event => event.stepId === id && event.status === "passed"));
  const notObserved = records.filter(event => event.status === "unverified");
  const realFailed = records.some(event => event.status === "failed");
  // Only reinterpret the driver’s EXIT=1 as “not verified” when both canonical terminal
  // records identify the sole missing-observation event for this already-bound round.
  const token = notObserved.length === 1 ? " :: gui_transfer_unverified :: " + notObserved[0]!.stepId + " " : "";
  const terminalUnverified = !malformed && !!token && !realFailed && q.exitCode === 1 && q.qaError === 1
    && typeof q.terminalDetail === "string" && q.terminalDetail.includes(token)
    && typeof q.firstQaError === "string" && q.firstQaError.includes(token);
  const issue = malformed ? "GUI transfer evidence is malformed, mixed-round or not bound to an atomically completed round."
    : notObserved.length > 0 ? "A GUI transfer step had no reliable container/inventory observation."
    : q.exitCode === 0 && missingIds.length > 0 ? "Missing a passing, observed receipt for one or more required GUI transfer steps." : undefined;
  return {
    state: issue ? "unverified" as const : "present" as const, requiredIds: required ?? [], records, missingIds, issue, terminalUnverified,
  };
}
