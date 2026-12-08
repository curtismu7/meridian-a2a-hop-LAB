# Real refusal variants spec

**Status:** follow-up in progress; draft pending coordinator live verification **Owner:** curtismu7, with live verification by the coordinator

## Goal
The four issuer/exchange refusal buttons send their intended, server-built variants to PingOne and display its actual redacted reply. The unknown-issuer experiment is one-shot and cannot corrupt the normal chain.

## Acceptance criteria
1. Stubbed Real tests prove `actor-token-type-access` sends `actor_token_type=urn:ietf:params:oauth:token-type:access_token`, and `no-actor-token` omits both actor fields; both return the stubbed upstream status and response unchanged through the lab API.
2. Stubbed Real `unknown-iss` signs a separate external pair with a fixed `.invalid` issuer. Minting reports that the next Send performs the exchange; that Send forwards the untrusted pair and consumes the variant. Stored and captured trusted tokens remain unchanged regardless of the reply.
3. A subsequent normal third-party exchange uses the original trusted tokens; a previously captured token remains byte-identical.
4. If the upstream stub accepts a variant, the UI says it was not refused and never claims the expected refusal succeeded. The HTTP response's numeric status is displayed directly.
5. Mock behavior remains unchanged except for the later no-actor correction in `2026-12-08-no-actor-story.md`: all three variants pass named IDs. Its orchestrator translates the two third-party IDs into the request mutations server-side. The actor-type variant keeps its original 400 refusal and unchanged captured-token state; the unknown-issuer ID retains its original ordinary behavior and main-compatible wording. The no-actor variant is accepted without entering the captured chain. Integration and App tests cover those requests and outcomes.
6. Variant outcome is explicit: only HTTP 2xx is accepted; only HTTP 400 with a recognized request-level OAuth error is refused. Redirects, invalid-client replies, throttling, server errors, unknown errors, and transport failures say **Could not test**, never claim refusal/acceptance, and never capture a token.
7. A pending unknown-issuer pair affects only the next ordinary Send, not either explicit third-party fault. A successful normal re-mint disarms it. Each button sends exactly one fault.
8. The actual server-built Real exchange request is returned for display with authorization, subject/actor tokens and other credentials redacted. A missing pair is refused locally without a PingOne call, including after Reset.
9. Targeted regression tests fail before each follow-up fix; after the fix, a fresh `npm ci && npm test`, Docker image build, and isolated Mock container health/info check pass.
10. Run observability maps a variant's explicit outcome to allowed/refused/info, matching **Not refused**/**Refused by PingOne**/**Could not test**. Local preflight failures create no PingOne response row.
11. `unauthorized_client`, `unsupported_grant_type` and `invalid_scope` are configuration failures and therefore **Could not test**, even at HTTP 400.
12. Mock restores main's two third-party **Expected:** strings and status-badge behavior; only Real variants use the new status/outcome presentation.
13. An external pair whose subject or required actor JWT has reached its numeric `exp` fails locally with `expired_external_tokens`, asks for a new mint, and makes no PingOne exchange.
14. Thrown failures/timeouts from `openFlow`, `submitFlow` and `resumeFlow` return structured 502 Real sign-in outcomes instead of rejecting a route or terminating the process.
15. `skip-concierge` is the fourth fixed variant: the browser sends only its ID; the server exchanges the captured person token for payouts without an actor token, and returns the redacted request and actual outcome using the same accepted/refused/could-not-test rules. The accepted or refused reply never replaces the normal payouts token.
16. Missing/invalid captured inputs and `unsupported_real_override` create no PingOne exchange or response row. Ordinary and variant transport failures are informational, not refusals.
17. Failed sign-in submission displays `response.error_description` before the generic fallback. An accepted variant's observability actor comes from its own returned token, despite not entering normal captured-token state.
18. Audit all six `refusals` entries in `steps.js` and report per chip whether its Real request exercises the named fault. No chip may silently run the normal exchange or a different fault.
19. When `skip-concierge` is accepted, PingOne's expected acceptance is explained at the exchange step. Its returned token is held outside the normal chain for exactly one following door Send. That Send uses the normal local/gateway path and plainly attributes acceptance or refusal to the component that actually replied. A second door Send, any other refusal chip, a new exchange, or Reset discards the held token. The talk track describes this two-step check.
20. An accepted variant with no `act` claim records no actor, never the previous hop's identity. Its exchange message says the concierge was skipped.
21. Disarming also invalidates an in-flight skip-concierge exchange: after Reset or a new exchange starts, its late accepted reply cannot arm a door token. A new sign-in submission clears the held token, so a following door Send cannot use the previous person's token.
22. An indeterminate local outcome with no door URL is headed **Could not test**, not **Refused by the lab's own claim check**. The talk track states that a truly actor-less token always stops at the lab's claim check before reaching the gateway.
23. Every Real local claim-check reason explicitly says the lab's own claim check refused the call; none says Privilege refused or required anything when the gateway was not called. All five branches are tested with zero gateway requests. Mock policy wording remains unchanged; the `Omit the actor_token` expectation is corrected separately in `2026-12-08-no-actor-story.md`.

## Unhappy paths
- Real request overrides containing extra fields, another `grant_type`, another `scope`, body, URL, or headers return a clear local `unsupported_real_override` and make zero upstream calls.
- A one-shot unknown-issuer variant is consumed even if the exchange returns an error or an unexpected success.
- A variant cannot capture or store a returned token as the normal run's token.
- No test contacts a real tenant, live gateway, or port 7720.

## Out of scope
Console-view work, host allow-list work, other refusal variants, live tenant verification, and any Mock behavioral change.

## Protected / must not break
The normal trusted issuer pair, sign-in and captured-token state, existing redaction, trace/observability behavior, and subsequent normal Sends.

## Verification plan
Run failing-first stubbed Real and UI tests, then the full isolated test suite. Build an OrbStack image and run only a newly created Mock container on a free loopback port; check `/api/health`, `/api/info`, and the refusal UI in a real browser with stubbed Real APIs. Independently review the saved exact diff. The coordinator alone performs the live PingOne check; there is no merge approval.
