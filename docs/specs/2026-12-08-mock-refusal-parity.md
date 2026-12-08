# Mock refusal parity spec

**Status:** implemented and locally verified; publication/exact-head CI pending  **Owner:** curtismu7

## Goal
Make all six Mock refusal variants reproduce the coordinator's measured Real outcomes while remaining visibly simulated. The normal Mock seven-step run must not change.

## Acceptance criteria (each one a runnable check)
1. `unknown-iss`: its external-agent button arms a separate untrusted pair; the next ordinary third-party Send returns 400 `invalid_request`, `token issuer does not match any Trusted Issuer assigned to the application`. The pair is consumed once, a normal Mint disarms it, and normal trusted/captured tokens are unchanged.
2. `actor-token-type-access`: 400 `invalid_request`, `Provided token type must be urn:ietf:params:oauth:token-type:jwt`; no captured-token change.
3. `no-actor-token`: retains the accepted, no-`act` behavior in `2026-12-08-no-actor-story.md`.
4. `skip-concierge`: exchanges the person token without an actor and holds the resulting actor-less payouts token outside captured state. The next ordinary door Send returns the mock lab's own 401 `missing_act_sub` claim-check refusal, exactly once. A following ordinary Send uses the normal payouts token.
5. `other-specialist-tool` and `wrong-door`: keep the measured status/error outcomes, but the returned reason and outcome explicitly name the lab's mock claim check, not a real Privilege gateway reply.
6. Mock responses that name an issuer say `Mock issuer` or `mock PingOne simulation`, never that live PingOne replied. All door-variant result text names the component that actually decided. The existing page-wide simulation banner remains.
7. Every variant has a regression that fails on `dcbce18` and passes with the implementation. Existing normal-run assertions and captured-chain preservation remain green.
8. Fresh Mock browser verification exercises every button, including both one-shot sequences and the ordinary seven-step run. Stubbed Real evidence supplies the per-button comparison; no tenant or gateway calls.

## Unhappy paths (each needs a check too)
- Unknown-issuer arming, the next ordinary exchange, and an ordinary external mint are serialized so an in-flight arm cannot accidentally produce a trusted exchange. A completed later arm replaces an unused pair, and the rejected request displays the exact pair it held. Reset clears an unconsumed experiment; the normal mint and trusted captured chain remain intact.
- Named experiments are explicitly available only in the default workspace because this pre-existing app keeps one in-memory Mock `flow` for all workspaces. Another workspace receives 409 `experiment_workspace_unsupported` before any experiment state changes; its Reset does not clear held experiments. This is an explicit boundary for these experiment controls, not a claim of full per-workspace token isolation.
- Skip concierge without a person token is a local could-not-test result; an accepted token never replaces captured payouts state. Both modes omit `actor_token` and `actor_token_type` in the experiment request.
- Before any external pair is minted, both actor-token experiments return a local `Could not test` result (`missing_external_tokens`), never a false expected refusal.
- Reset, a new exchange, another refusal, or a door refusal consumes/disarms a held skip-concierge token.
- Refusal observability records simulated lab/mock decisions, not live product replies, and never logs a token.
- Malformed/undecodable accepted claims do not prove an absent actor or inherit a previous identity.

## Out of scope
Live behavior or copy, console-view/PR #47, submodule pins, tenant or gateway calls, deployment, merge, and unrelated UI work.

## Protected / must not break
The normal Mock seven-step flow and normal token chain; fully offline Mock; redaction; run observability; claim-only no-actor panes; current draft PR scope.

## Verification plan
Save focused failing-test evidence before implementation. Run the complete test/build/UI gate locally because the Air is unreachable. Use isolated ports 17720/17721 if needed, never 7720. Inspect browser screenshots, obtain independent exact-diff review, update the draft PR and wait for exact-head CI. Do not merge.

## Verification evidence

| Variant | Measured Real outcome | Mock result verified in Chromium |
| --- | --- | --- |
| `unknown-iss` | Next exchange: 400 `invalid_request`, `token issuer does not match any Trusted Issuer assigned to the application` | Same error on the separate untrusted pair, explicitly simulated; one-shot recovery to the trusted pair and no captured-token change |
| `actor-token-type-access` | 400 `invalid_request`, `Provided token type must be urn:ietf:params:oauth:token-type:jwt` | Same error, explicitly simulated; captured tokens unchanged |
| `no-actor-token` | Accepted without `act`; no door call | Accepted by the Mock issuer, claims-only result/tokens panes, normal chain unchanged, then ordinary Send succeeds |
| `skip-concierge` | Accepted actor-less exchange; next door Send stops at the lab's own check with 401 `missing_act_sub` before a gateway call | Mock issuer accepts; the Mock lab's explicitly simulated claim check refuses once; the following ordinary Send returns normal payouts using the unchanged normal chain |
| `other-specialist-tool` | Local preflight: 403 `tool_not_allowed`, before any gateway call | Same outcome attributed to the Mock lab's simulated local claim check; no real Privilege reply claimed |
| `wrong-door` | Local preflight: 403 `insufficient_scope`, before any gateway call | Same outcome attributed to the Mock lab's simulated local claim check; no real Privilege reply claimed |

The Real column comes from the coordinator's measured outcomes and `server/test/real-refusals.test.js` stubs, not a new live verification in this change. No tenant or gateway calls occurred.

- The complete candidate gate passed locally: **227 server tests, 199 web tests, 3 forbidden-filter tests**, `npm run build`, `npm run check:ui`, and `git diff --check`. The Air returned `air-test` exit 3 (unreachable), so the documented local fallback was used.
- All **13 Chromium scenarios passed**: six variants at desktop/light and phone/dark, plus the normal seven-step desktop flow. Both one-shot refusal/recovery sequences passed; accepted panes expose decoded claims only; captured tokens remain unchanged; the ordinary run ends with three tokens and the expected actor chain.
- Screenshot review covered all six variants in both sizes/themes and the ordinary delegation table. The phone check keeps the refused/recovered door visible rather than allowing automatic advance to the unrelated chain table. Every scenario asserts no horizontal overflow, browser exceptions, or non-local requests.
- Original failing-before evidence: `mock-parity-before-server.log` (6 server failures) and `mock-parity-before-web.log` (5 web failures). Review regressions also failed before their fixes: **11 server and 1 web**, recorded in `review-regressions-before.log` and `review-web-regressions-before.log`. Focused passing checks cover the arm/Send queue, later-arm replacement, trusted-mint disarming, default-workspace 409 and non-destructive non-default Reset, exact actor-less request fields, and claim/policy attribution.
- Browser results/screenshots: `mock-parity-results.json` and `parity-*.png` (fresh after the review fixes). Final full gate: `review-full-tests.log`. Independent review of the complete exact staged/unstaged 819-line patch (`review-final.patch`) reported no actionable correctness or regression findings; it did not independently rerun the local verification. These evidence files live in the session scratch directory named in draft PR #50, not in the repository.
