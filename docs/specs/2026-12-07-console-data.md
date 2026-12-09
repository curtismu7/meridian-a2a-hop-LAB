# Console data preparation spec

**Status:** draft   **Owner:** curtismu7

## Goal
Prepare the existing seven-step run record for the future shared ConsoleViews component without changing today's walkthrough or adding lab-owned Console UI. Return the actual hops, supported prompt categories, redacted token evidence and trace for the current workspace and mode.

## Acceptance criteria (each one a runnable check)
1. The adapter returns seven hops from the existing flow data, in flow order, with only states the run record supports.
2. Prompt categories contain only the existing router intents and executable refusal cases; no free-text capability is invented.
3. Tokens come from the current run, are identified by hop and role, and redact bearer material, secrets and credentials. Claims are typed and length-bounded (`act` exposes only string `sub`/`client_id`; `aud` contains only strings; `iss` keeps origin/path only); `nonce`, `sid`, `jti`, `azp`, nested values and unknown claims are omitted. Empty runs return an honest empty token state.
4. Trace entries come from the same run steps/refusal/gateway evidence as the current Details data, projected through per-hop allow-lists and fixed lab-owned messages. No upstream response body, free-form text, URL, Authorization header, pi.flow/flow object or gateway evidence prose crosses this boundary. Local claim pre-checks, token guards, failed door connections and local-backend answers have distinct labels; the latter three cannot be presented as gateway replies. Real door outcomes use the same `doorReplyOutcome` as `observeStep`, so unreadable/non-200 replies and unreachable doors are `unclear`, not completed/refused by a second mapping. No unseen hop is reported as used.
5. Mock and Real use the same adapter. Real tests use only in-process/fake upstream responses and contain assertions that fail if run/step mapping is removed.
6. Today's page and existing API response fields remain compatible; Console data and fixed-preset actions are additive. **Real-only behavior changes:** a repeated completed sign-in sets `stale_run` for existing descendants until the external-agent step replaces that generation and drops the held payouts token; the following exchange chain must then be replayed. Mock keeps its working external inputs across repeated sign-ins and never enters a stale state. Each successful exchange still appends its raw Details capture as before; Console shows the newest capture snapshot per token role.
7. New regressions pass against the final implementation and fail when their relevant behavior is removed. An unmodified pre-adapter checkout cannot run the adapter suite because those modules do not exist; verify red behavior by targeted mutation, not by deleting the implementation dependencies.
8. A public action accepts only a supported preset ID and performs its fixed prerequisite sequence. Caller overrides cannot alter the action. The mode is captured once for the entire action, so a concurrent toggle cannot move remaining steps to another engine. Real reaches `awaiting-sign-in` rather than inventing credentials.
9. Journals are bounded independently per source/workspace and have explicit run IDs. Overflow starts a new, explicitly truncated run and drops old descendant evidence; only a still-valid completed person phase is retained, and another group's history is unaffected.
10. A failed sign-in does not discard valid completed-sign-in evidence. Renewing Real external credentials invalidates their descendants even when the person remains signed in. A completed Real sign-in rotates the journal generation through the same run-log boundary as Mock. A repeated Mock sign-in preserves its still-valid external inputs, so explicit third-party and payouts exchanges continue to work.

## Unhappy paths (each needs a check too)
- No run yet / partially completed run / refused run: return only actual evidence and an empty or partial state, never an old run.
- Mode switch: records are selected by source and workspace; Mock is never shown as Real. Workspace tags filter journal entries only; they do NOT isolate the pre-existing singleton execution engine, downstream token captures or reset. Follow-on work must either serialize a shared run across workspaces or split that engine; this change makes no independent-workspace claim.
- Missing tokens, opaque tokens and malformed captured values: redact or omit safely; never throw a raw credential into a response.
- Unknown or injected prompt text: not a supported preset and cannot create a new flow intent.
- Gateway refusal and upstream failures: retain the actual refusal/error state without claiming a successful downstream hop.
- Long or hostile captured values: bounded/structured output, no executable content and no secret leakage.

## Out of scope
ConsoleViews wiring, any new UI or CSS, vendored component changes, changes to the seven-step Details page, consumer removal, live Real calls, gateway policy checks, tenant/door/key changes, merging or deployment.

## Protected / must not break
The complete seven-step editable walkthrough, Real pi.flow sign-in form, refusal chips, diagram, captured-token/delegation displays, run observability, Mock/Real toggle and the owner's running Real service on port 7720. Do not broaden this task to split the pre-existing singleton flow engine by workspace; the new journal is workspace-tagged only. This is a known constraint: one workspace's dependent calls may rely on upstream credentials from the shared execution, and reset affects all workspaces.

## Product decision
The lab executes structured hops, not arbitrary free-text prompts. Presets will therefore be router-intent and existing-refusal actions only. No new natural-language interpreter will be invented. If ConsoleViews requires free text, that remains BLOCKED for the published-kit wiring step.

## Verification plan
Write failing adapter/API tests first; verify behavior-specific red checks with targeted mutations, then implement and rerun. Run the full server/web suites, doctor, build, pins and repository guards sequentially on the Air, or disclose local fallback after `air-test` exit 3. Build and boot the isolated Mock image on port 7721 without an env file, verify `/api/health` and `/api/info`, and browser-check the unchanged Details page plus the new data endpoint. Obtain independent exact-diff review. No merge or deployment.

Historical at this spec's 2026-12-07 baseline: the superseding Console-first spec used the explicitly supplied kit commit `20dae6b7d67455fe6cbf229377ad83c54c1f1b59`, whose #1162 publication was closed. That blocker is now superseded. PR #47's current adapter uses published AI-DEMO-Standalone `8241392c8c0f0657167cf495f2872c9dbca4a7e9`, verified by exact local Git objects with no `curl` fallback. Current acceptance status, the measured phone-fit and door-5xx announcement residuals, and remaining verification are in `2026-12-09-pr47-review-remediation.md`.
