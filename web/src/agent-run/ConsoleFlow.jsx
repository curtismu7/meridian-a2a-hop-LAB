// Reading progress for the same revealed run shown in TopologyView. It never invents a step or an alternate route.
export const runOutcome = (decision) => String(typeof decision === "string" ? decision : decision?.outcome ?? decision?.decision ?? decision?.status ?? "").toLowerCase();
export const explicitRunPass = (decision) => ["permit", "allow", "allowed", "ok", "pass", "passed", "complete", "completed", "success"].includes(runOutcome(decision));
export const explicitRunRefusal = (decision) => ["deny", "denied", "refused", "refusal", "error", "errored", "failed", "failure"].includes(runOutcome(decision));
export const explicitRunError = (decision) => ["error", "errored", "failed", "failure"].includes(runOutcome(decision));

export function outcomeRefusal(hops = [], decision = null) {
  if (explicitRunPass(decision)) return null;
  const finalCall = Number.isInteger(decision?.callStart) ? hops.filter((hop) => hop?.n >= decision.callStart) : hops;
  if (explicitRunError(decision)) return [...finalCall].reverse().find((hop) => ["error", "deny"].includes(hop?.verdict)) || null;
  if (decision && explicitRunRefusal(decision)) return finalCall.find((hop) => hop?.verdict === (explicitRunError(decision) ? "error" : "deny")) || null;
  if (decision?.callStart != null) return finalCall.find((hop) => ["deny", "error"].includes(hop?.verdict)) || null;
  return hops.find((hop) => ["deny", "error"].includes(hop?.verdict)) || null;
}

export function runProgress({ hops = [], shown = [], decision = null } = {}) {
  const explicitPass = explicitRunPass(decision);
  const seen = new Set(shown.filter(Boolean).map((hop) => hop.n));
  const latest = shown.at(-1)?.n;
  const steps = hops.filter((hop) => hop && hop.from !== hop.to && hop.verdict !== "skip");
  const position = Math.max(1, steps.findIndex((hop) => hop.n === latest) + 1);
  // A refusal can sit on a self-hop (a policy check), which is not a step of its own but still stops the run.
  const refusedHop = outcomeRefusal(hops.filter((hop) => hop && hop.verdict !== "skip" && seen.has(hop.n)), decision);
  const refusalPosition = refusedHop ? Math.max(1, steps.filter((hop) => hop.n <= refusedHop.n).length) : position;
  const nextHop = steps[latest == null ? 0 : Math.min(position, steps.length - 1)];
  const currentHop = refusedHop || (nextHop && !seen.has(nextHop.n) ? nextHop : steps[position - 1]);
  // An adapter's overall decision wins: a tester can deliberately record a refused call and still pass.
  // Adapters that do not supply one retain the original hop-derived fallback.
  const refused = !explicitPass && (explicitRunRefusal(decision) || Boolean(refusedHop));
  const held = !refused && !explicitPass && seen.has(currentHop?.n) && ["held", "obligation"].includes(currentHop?.verdict);
  const waitingLabel = currentHop?.verdict === "obligation" ? "Waiting for you" : "Waiting for approval";
  const complete = steps.every((hop) => seen.has(hop.n)) && !refused && !held;
  const state = refused ? "refused" : held ? "held" : complete ? "complete" : "running";
  const status = refused ? `Run stopped at step ${refusalPosition} of ${steps.length}` : complete ? `Run complete · ${steps.length} of ${steps.length} steps` : `Step ${position} of ${steps.length}`;
  const stateLabel = refused ? "Refused" : held ? waitingLabel : complete ? "Complete" : position < steps.length ? `Up next · step ${position + 1}` : "In progress";
  const accessible = `${status} · ${refused ? "Refused" : held ? waitingLabel : complete ? "Complete" : position < steps.length ? `Up next: ${steps[position]?.title || `step ${position + 1}`}` : "In progress"}`;
  return { state, status, stateLabel, accessible, operation: currentHop?.title || "", position, total: steps.length };
}
