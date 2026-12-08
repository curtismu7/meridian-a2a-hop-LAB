# Agent + Decision Console spec

**Status:** agreed direction, implementation pending   **Owner:** curtismu7   **Tier:** 2

## Goal
Open the fixed-preset concierge on the published shared Agent + Decision Console. Keep the complete Agent + Evidence Details view on the same mounted conversation, and the complete seven-step walkthrough one click away. Owner direction 2026-12-08 (`meridian-decision.md`) supersedes the earlier no-Console preparation instruction; the branch Agent + Decision contract wins for the opening view.

## Acceptance criteria (runnable checks)
1. `/` opens the shared `ConsoleViews` Agent + Decision workspace. `?details=1` opens Agent + Evidence. The shared header's **Console view** and **Show details** controls preserve the mounted agent, draft, turns, reveal and selected hop without a run POST.
2. The opening workspace uses one shared `AgentColumn`, the same `decision` object as `EvidenceColumn`, and no invented PERMIT. Empty runs have no decision. The reply waits for the full reveal. Console support disclosures expose only revealed hops and redacted token evidence.
3. One **All prompts** select fills the controlled composer without a POST; Send executes exactly a fixed preset, with collapsed Console prompt shortcuts using the same handler. Edited/unknown text explains the refusal and posts nothing. A working turn blocks duplicate sends; Start over resets engine and local generation.
4. Details is the shared `AgentColumn` plus `EvidenceColumn`, with Sequence, Movie reel, Topology, Tokens and Flow; each step exposes its actual decision, call and redacted token claims. Raw walkthrough tokens and pi.flow state never enter this projection.
5. The seven-step walkthrough is unchanged and reachable by **Step through**; **Agent + Decision** returns to the mounted Console. Its editable forms, refusal chips, diagram, raw captured-token/delegation displays, Real sign-in and run observability behave as before. No consumer site/Classic view is invented for it.
6. Replies distinguish routing, tool results, refusals, local pre-check/guard/backend, unreachable door and unclear replies. A no-specialist route, successful local route or unreadable door is not called an authorization PERMIT.
7. Before Real sign-in the server's 202 exposes `SignInForm`. Credentials use only `/api/flow/sign-in-submit`; success refreshes evidence and asks for another Send, never replaying the original turn. The Real execution tests are fully stubbed; development runs make no live tenant calls.
8. Shared packages and all their required dependencies are byte-for-byte copies of AI-DEMO-Standalone `20dae6b7d67455fe6cbf229377ad83c54c1f1b59` (draft PR #1162). Pins verify those bytes. The PR names the commit and carries **re-pin after #1162 merges**. No shared implementation or test is edited.
9. Recording integration replays only exact reviewed recordings; otherwise Mock uses made-up data. Real capture is memory-only and explicit; Start over clears it. **Known published-boundary limitation:** with Real hosts supplied for pre-capture, fixed catalog prose is refused by the published scrubber's second layer. Export fails closed with 422; neither pinned prose nor the scrubber is bypassed.
10. Fresh `npm ci && npm test` without a pre-existing build; production build, doctor, pin/standard checks, Docker Mock boot and e2e pass. Chromium at 1600/375 in light/dark covers Console, Details and walkthrough; screenshots are read. PR #47 remains draft and unmerged and carries the row-by-row standard audit, check output, head and screenshot paths.

## Unhappy paths
- Outdated load, run or capture replies cannot cross Reset or a mode generation.
- Pending/failed Real sign-in never auto-submits, auto-retries or exposes credentials.
- Empty/malformed/unrelated journal entries create no new evidence or assumed outcome.
- Unknown/foreign presets, duplicate Send and HTTP failures preserve truthful bounded replies.
- No reviewed recording or a stale recording leaves made-up Mock evidence.
- No Classic site means shared auto Story cannot be supplied honestly: **BLOCKED: Story — `ConsoleViews` enables it only through its `classic.story` contract; Meridian has no Classic consumer site.** No substitute local Story or fabricated consumer flow is added.

## Standards conflict (explicit)
Current AI-DEMO-Standalone `origin/main` `docs/UI-STANDARD-START-HERE.md` says Agent + Evidence is the opening page and forbids a Console. The newer owner direction explicitly selects branch commit `20dae6b7` and its `2026-12-08-agent-decision-console.md`, which wins for this work. The opening-layout audit row is therefore **NOT MET against main / intentional owner-directed exception**, not silently marked complete.

## Out of scope
A lab-owned Console implementation, Classic/consumer site, fourth column, natural-language interpreter, live Real calls, tenant/door/key changes, new deployment, dependency beyond the published kit requirements, merging, or changing kit/Poppy branches or worktrees.

## Protected / must not break
All walkthrough behavior; fixed-preset authorization; redaction; door-outcome semantics; engine queue and generation cancellation; repeated Real sign-in stale-run/external-agent descendant invalidation; Mock/Real toggle; loopback binding; port 7720; existing gateway-trace pin.

## Verification plan
Add Console/Details navigation and decision regressions before wiring. Re-vendor by exact Git object content and compare every source blob. Run standards checks against this worktree and report blockers. Build a separate candidate image and boot Mock on an isolated free port; never use 7720. Save diffs, reports and screenshots outside the repo. Obtain fresh independent review of the exact staged diff after verification. Commit and push only as authorized, without force-push; leave PR #47 draft and unmerged.
