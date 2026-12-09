# PR #47 review remediation spec

**Status:** fixture verification in progress; two pinned-kit residuals retained  **Owner:** curtismu7

## Goal
Resolve the 13 correctness, truthfulness and Console usability findings at `2cb9344` in lab-owned integration code. Match Poppy's supported Console wiring without modifying any vendored file.

## Acceptance criteria (each one a runnable check)
1. Root wrapper no longer collides with `.shell`; floating Put back is visible/clickable in Chromium. Retain the static 24.layout checker gap as a disclosed result.
2. Console uses Poppy-compatible supported graph inputs/aspect sizing; desktop nodes are legible and contained. Measured residual: pinned phone-fit text is about 6.02px before and 7.70px after preset/reload, so the 375px part is **`BLOCKED: kit`** rather than accepted.
3. Exactly the six lab actors (person, external agent, issuer, concierge, payouts specialist, door) reach the graph; no request pseudo-actor.
4. Reload restores the sent prompt and concise reply alongside the run evidence; a normal Reset does not revive stale turns.
5. Guest-payment refusal shows its stopped outcome and completed steps in Console, agreeing with Step through and never reporting five completed hops.
6. Reduce the lab-owned Console introduction/banner footprint; measure remaining kit panel constraints before naming any residual `BLOCKED: kit`.
7. Details Evidence receives this lab's actor names/brand and no generic shell acronym.
8. Token Details display safe redacted claims and expiry where the run carried JWTs, never raw credentials.
9. Choosing an advertised prompt in Details fills and sends once; edited text still requires deliberate Send.
10. Real door 5xx trace/details retain an unclear downstream result, with no live tenant calls. Measured residual: pinned `ConsoleFlow.jsx` announces both `error` and `deny` as “Refused”; that screen-reader wording is **`BLOCKED: kit`** and must not be relabelled as fixed.
11. Console and Activity use one consistent meaning for executed versus not-run steps, including refusal presets.
12. Re-vendor the complete current Story kit byte for byte and regenerate its pin. Historical specs describe their own dates accurately and current Console status is explicit.
13. Offline pin verification fails closed rather than fetching the network. One `<main>` target exists, skip-link focus is valid, Sticky header does not cover Step content, Console Step is functional or not advertised, and Real tests cover hiding the three Mock-only refusal presets.

## Unhappy paths
- Overlapping/failing Reset or delayed completion must not restore cleared turns.
- Refusal, held action, door error and no-step paths retain exact truthful outcomes.
- No canonical sibling checkout exists: pin checks are offline.
- Restored and long conversations remain bounded and redacted.
- Synchronous double prompt activation cannot issue duplicate runs.

## Out of scope
Vendored edits/workarounds, shared-kit PRs, live tenant/gateway calls, deployment, merge, force-push, port 7720, new credentials or unrelated cleanup. No Claude reviewer.

## Protected / must not break
Offline Mock, raw-token educational boundaries versus redacted public evidence, seven-hop forms, fixed action allow-list, conversation/run reset semantics, Real upstream call parity, Host guard, gateway/run provenance, all vendored pins and PR draft state.

## Verification plan
Write regression tests first and record their expected failures, then implement lab-owned fixes. Run full server/web/filter suites and production build checked against the complete review list; use isolated Mock and fully in-process Real stubs on disposable ports in a fresh production Chromium profile. Capture 1440x900 and 375x812 light/dark first screens, preset, reload, bait, Show details and visible floating Put back. Exact committed diff gets non-Claude source review; normal push waits on every CI job at that head, with no merge.
