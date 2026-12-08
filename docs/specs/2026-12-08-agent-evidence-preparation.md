# Agent + Evidence opening page

**Status:** implementation in progress  **Owner:** curtismu7  **Tier:** 2

## Goal

Open the fixed-preset concierge on the current shared **Agent + Evidence** page. One docked `AgentColumn` sits left of one `EvidenceColumn`, with the mode/source line above and the lab explainer below. The complete seven-step walkthrough stays one click away. Owner direction 2026-12-08 supersedes this branch's earlier Console, Agent + Decision, consumer and draft-kit work.

## Acceptance criteria (runnable checks)

1. `/` mounts the shared `AgentRunLayout` with a docked `AgentColumn` and `EvidenceColumn`. The shared shell remains present. No Console, Agent + Decision panel, consumer site or view switch is added; `?details=1` is not a separate view.
2. `EvidenceColumn` has its default Sequence, Movie reel, Topology, Tokens and Flow, in that order, with no `views` prop. Sequence opens first. Selecting a step opens its call, key facts, redacted tokens and actual decision; no raw walkthrough token or pi.flow state enters Evidence.
3. One **All prompts** select fills the controlled composer without a POST. Send executes exactly a fixed preset. Edited/unknown text explains the refusal and posts nothing. A working turn blocks duplicate sends; Start over clears the engine and invalidates outstanding replies.
4. Replies distinguish routing, tool results, refusals, local pre-check/guard/backend, unreachable door and unclear replies. No gate card or automatic PERMIT is invented. An empty run has no decision.
5. The shared explainer below the two columns explains the fixed actions, RFC 8693 exchanges and Privilege doors. The header navigation labels are **Agent + Evidence** and **Step through**. Returning keeps the mounted conversation and evidence; it does not POST.
6. The seven-step walkthrough retains its editable forms, refusal chips, diagram, raw captured-token/delegation displays, Real sign-in and run observability. Merged Host-check PR #48 remains. Draft PR #49's `server/src/flow/realFlow.js` and `web/src/App.jsx` changes are excluded.
7. Before Real sign-in the server's 202 exposes `SignInForm`. Credentials use only `/api/flow/sign-in-submit`; success refreshes evidence and asks for another Send, never replaying the original turn. Real execution tests are fully stubbed; development runs make no live tenant calls.
8. Re-vendor the required current-main `agent-run`, `evidence`, `diagram-kit`, `hop-detail` and `top-menu` packages and exact dependencies. Every source is byte-for-byte and pinned; no vendored implementation or test is edited. Remove retired Console/consumer files, pins, tests and unused wiring.
9. `console-data` is removed from this PR: its journal is only the initial/reset/sign-in restoration feed for the retired candidate, while `/api/console/run` returns the fixed-preset result and redacted Evidence projection. No unused initial/reset/sign-in feed remains.
10. Fresh tests without a pre-existing build, production build, doctor, pin/standard/security checks, isolated Docker Mock boot and e2e pass. Chromium covers the opening page, all five views, step detail and the walkthrough at 1600/375 in light/dark. PR #47 remains draft/unmerged and carries a row-by-row standard audit, check output, final head and screenshot paths.

## Unhappy paths

- Outdated load, run or capture replies cannot cross Reset or a mode generation.
- Pending/failed Real sign-in never auto-submits, auto-retries or exposes credentials.
- Empty/malformed/unrelated journal entries create no new evidence or assumed outcome.
- Unknown/foreign presets, duplicate Send and HTTP failures preserve truthful bounded replies.
- No reviewed recording or a stale recording leaves made-up Mock evidence.
- **Story not met:** this direction removes the consumer `site.story` host that the shared Auto Story controller requires. No fabricated consumer site, substitute Story or separate agent is added. The seven-step walkthrough remains available, but it has no Auto Story navigation.

## Standards audit

`docs/UI-STANDARD-START-HERE.md` is met for the opening Agent + Evidence layout, all five views, no Console/consumer page, no prompt chips, docked agent and Dance mark, redacted evidence, header, palette/type and responsiveness. Story and the owner-only live Real check remain explicitly not met. The final PR supplies the full table and measured standard-check output.

## Out of scope

A lab-owned shared-kit implementation, consumer/Console page, fourth column, natural-language interpreter, live Real calls, tenant/door/key changes, deployment, merging, changing port 7720, or changing kit/Poppy branches/worktrees.

## Protected / must not break

All seven-step walkthrough behavior; fixed-preset authorization; redaction; door-outcome semantics; generation cancellation; Real sign-in descendant invalidation already on this branch; Mock/Real toggle; loopback/Host enforcement; reviewed-recording-only behavior; gateway-trace and other established pins.

## Verification plan

Test the opening contract and navigation before wiring. Re-vendor by exact Git objects and compare every source blob. Run the repository and meta checks against this worktree. Build a separate image and boot Mock on an isolated free port. Save reports/screenshots outside the repo. Use an independent non-Claude review of the exact final diff. Commit and push normally, never force-push, and leave PR #47 draft/unmerged.
