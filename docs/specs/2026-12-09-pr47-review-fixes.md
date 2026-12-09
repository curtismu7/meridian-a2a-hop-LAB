# PR #47 Console review fixes spec

**Status:** draft   **Owner:** curtismu7

## Goal
Keep restored Console and Details evidence on the latest execution, make one click gesture produce one run, and correct the four lab-owned display/scan omissions in the PR review.

## Acceptance criteria (each one a runnable check)
1. A Mock refusal preset followed by a normal prompt, then Console reload, restores only the normal prompt's execution and its sign-in and third-party captured-token slots, never the earlier refusal.
2. A rapid double preset activation after restoration creates exactly one request and one user turn, including while the first request is unresolved.
3. Restored activity shows a labelled restoration note, not an empty user bubble.
4. The original `main` brand scan and its lab-owned exclusions are restored. The lone added exemption is the vendored cross-lab `VIDEO-ROLLOUT.md`, which names other repositories; it is disclosed in the PR.
5. Opening Details for a restored ordinary run selects the last executed hop, not a not-run hop.
6. The Step-through diagram uses its canvas at readable scale at desktop and mobile widths.
7. The wrong-door experiment's projected request identifies `meridian-payments`.
8. Every behavior change has a test demonstrated to fail before its fix and pass afterward; the complete test/build/pin/audit/E2E gate and real browser flows pass.

## Unhappy paths
- No restored run: leave normal empty/starter behavior and selection alone.
- In-flight/late replies: retain generation cancellation; double activation must not release the lock early.
- Real awaiting-input/restored experiments: retain accepted/unclear/refused truthfulness and their existing selection behavior.
- Restored refusal: select its actual refused hop, not a later not-run hop.
- Missing/invalid door: retain the fixed allow-list and redaction, never project caller-built fields.

## Out of scope
Vendored/shared-kit changes, published Console height, pre-existing shared in-memory restore across fresh browser profiles, merges, tenant calls, new credentials, and port 7720.

## Protected / must not break
Seven-hop synchronization, one-fault-per-button, held skip-concierge semantics, generation cancellation, raw-token response/journal/observability boundaries, Mock offline behavior, Real chain renewal, and Classic evidence retention.

## Verification plan
Focused red-green tests, server/web suites, forbidden-filter tests, build, UI/observability pins, audit, isolated E2E and Mock/stubbed-Real browser runs. Capture first screen at 1440 and 375, restored run, and Details screenshots. Independent non-Claude exact-diff review before a normal push; owner merge approval remains required.

## Small round: comment 7541822394
1. All secondary Step-through node text lines use `--on-box` against their dark box fills in both themes. Expanded Passport details retain their token-based status colors on their own surface. Screenshots at 1440 and 375 cover light and dark.
2. One fully stubbed Real browser session completes pi.flow sign-in, the six executable Step-through forms and their seventh delegation-chain view, and the six Real Console presets. Compare redacted upstream arguments with `origin/main`; record any difference truthfully, with no tenant call.
3. The restored-run notice uses the lab's styled status-notice pattern.
4. No shared-kit or other vendored edits; add focused tests and preserve the earlier acceptance criteria.
