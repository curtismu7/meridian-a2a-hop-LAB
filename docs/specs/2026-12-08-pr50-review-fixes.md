# PR 50 review fixes spec

**Status:** implemented; local tests, build, browser matrix and independent exact-patch review verified; publication pending  **Owner:** curtismu7

## Goal
Correct the Real and Mock experiment presentation and actor-token request parity identified by PR review, with stubbed Real tests only. Preserve measured outcomes and the normal seven-step run.

## Acceptance criteria (each one a runnable check)
1. A stubbed Real accepted `skip-concierge` response includes its decoded token claims without logging or exposing the raw experiment token; its next-door identity comes from those same claims. The web pane displays them rather than a decoding-failure message.
2. The `no-actor-token` Expected label describes token acceptance without calling the issuer a mock simulation in Real. Stubbed Real acceptance still supplies truthful claims evidence and does not enter the captured chain.
3. Both Mock and stubbed Real `skip-concierge` exchange requests omit `actor_token` and `actor_token_type`; ordinary specialist exchanges retain the normal actor inputs.
4. Before external tokens are minted, both Mock and stubbed Real explicit third-party actor experiments return `variantOutcome: unknown`, `missing_external_tokens`, and a mint-first outcome. They make no issuer exchange and do not display an expected refusal.
5. `other-specialist-tool` uses `claim check` consistently in button guidance, response, UI heading, and observability; the unchanged 403 `tool_not_allowed` is attributed only to the local simulated lab check. `wrong-door` stays a claim check.

## Unhappy paths (each needs a check too)
- Undecodable/missing accepted claims stay explicitly indeterminate and never inherit a previous actor.
- Accepted experiment tokens remain outside the captured seven-step chain; no raw experiment token is recorded in result panes or observability.
- Missing external tokens cannot consume a pending explicit unknown-issuer experiment.
- Unsupported actor/request overrides stay rejected by Real; no tenant or gateway URL is contacted by tests.

## Out of scope
Tenant/gateway calls, a live replay of Real, changed measured status/error outcomes, arbitrary Real overrides, unrelated Reset races, console-view/PR 47, deployment or merge.

## Protected / must not break
The ordinary Mock seven-step run, server-built Real requests and request redaction, one-shot experiment behavior, explicit simulated attribution, claims-only experiment panes, port 7720 and live configuration.

## Verification plan
Add focused regressions to `server/test/real-refusals.test.js`, `server/test/flow.test.js`, `server/test/run-observability.test.js`, and `web/src/Hop.test.jsx`; capture failing-before output before the source fixes. Run the full test/build/UI/diff gate and a disposable loopback Chromium proof without touching port 7720. Obtain an independent non-Claude exact-diff review, explicitly stage only intended files, update the draft PR, and verify every CI job against its new head SHA. Never merge or deploy.

Evidence: eight focused server regressions failed before the source corrections; the claims-pane contract was also mutation-tested red. The final full gate passed 230 server, 202 web and three forbidden-filter tests, plus production build, UI-standard and diff checks. Thirteen Mock Chromium checks and eight stubbed-Real Chromium checks passed across desktop/light and phone/dark, including the ordinary seven-step Mock run. The independent exact-patch review returned no actionable findings; it was source-only and did not rerun verification. Air remained unavailable, so tests ran sequentially through the documented local fallback.
