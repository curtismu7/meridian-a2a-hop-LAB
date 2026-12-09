# Omit the actor_token story spec

**Status:** draft **Owner:** curtismu7

## Goal
Correct the third-party exchange experiment to match the coordinator's measured PingOne behavior: omitting `actor_token` is accepted, and the returned token has no `act` claim. The lesson is loss of actor attribution, not an exchange refusal or a payouts-door refusal.

## Acceptance criteria
1. The `no-actor-token` Expected line and talk track say acceptance is expected, the token has no `act` claim, and recipients that need the actor must require `act.sub`. No text promises refusal by PingOne or the payouts door for this variant.
2. Stubbed Real acceptance returns HTTP 200, `variantOutcome: accepted`, an explicit expected-acceptance outcome, and decoded claims from the returned token. The page says **Accepted as expected** and shows that `act` is absent. The variant never replaces captured normal-chain state or is sent to a door.
3. Stubbed Real refusal says plainly that PingOne refused the no-actor exchange, preserving the actual numeric status and redacted response. Indeterminate upstream answers still say **Could not test**.
4. Mock accepts this one variant and issues a token with the same audience/scope path as its normal third-party exchange but no `act` claim. Its page and simulated run record explain expected acceptance and missing actor attribution. Other Mock variants and behavior do not change.
5. Real and Mock run-record rows say accepted-as-expected and record `actClaimPresent: false` from decoded returned claims, never the raw token or a previous hop's actor. Raw-token logging remains covered by tests.
6. Focused tests fail on the old behavior before implementation; the full suite, UI checks, isolated Docker health/info and Mock browser proof pass.

## Unhappy paths
- An accepted non-JWT/undecodable reply must not claim its `act` claim was inspected.
- An accepted token unexpectedly containing `act` must not be reported as missing it.
- Missing/expired external inputs and hostile overrides retain local refusal with zero upstream calls.
- A refused response captures no token and does not replace the ordinary chain.

## Out of scope
Console/PR #47 work, other Mock behavior, door stories, tenant/gateway calls, port 7720, deployment, submodule pins and merge.

## Protected / must not break
Normal third-party exchanges still map the external agent into `act.sub`; variant isolation, redaction, other refusal outcomes and run-observability source labels remain intact.

## Verification plan
Run focused regression tests red then green; run all server/web/filter tests, build and UI checks. Exercise Mock and fully stubbed Real in Chromium at desktop and phone widths in light/dark themes. Save screenshots outside the repo and inspect them. Build/run an isolated Mock Docker container on a free loopback port, independently review the exact diff, open a draft PR and wait for its checks. No live owner check is repeated by the builder.
