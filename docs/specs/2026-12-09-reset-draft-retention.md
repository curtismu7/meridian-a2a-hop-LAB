# Console Reset draft retention spec

**Status:** in verification  **Owner:** curtismu7

## Goal
Typing a new prompt after activating Reset must survive that asynchronous Reset in Console and Details. Already submitted conversation and evidence still clear on success and remain intact on failure.

## Acceptance criteria (each one a runnable check)
1. A native header Reset click or direct shared Start-over event with an outstanding server Reset followed by typing a draft leaves that draft mounted across Console → Details, including the subsequent catalog read; exactly one server Reset runs per activation.
2. Temporarily restoring the merged production implementation makes the focused regression fail; restoring the candidate makes it pass. Separate direct shared-event regressions must fail without the completion guard and pass with it, including a superseded Reset resolving after a later Reset.
3. An ordinary successful Reset clears the previous draft, evidence, conversation, UI errors and `piFlow`, resets Classic and returns `scrollY=0`.
4. Desktop and phone, light and dark, preserve the required six actors, legibility, reachable composer, API guidance and no horizontal overflow through the deployed proxy.
5. Complete and refused Console runs, seven-hop Classic, raw educational tokens, observability and restored-run no-replay remain correct.

## Unhappy paths (each needs a check too)
- Server Reset fails: preserve the existing draft, evidence and conversation in both views.
- A later Reset activation is never swallowed by the duplicate-event coalescer.
- A late run/catalog response cannot restore stale evidence.
- The shared agent's cancellation semantics still preserve state when a reset is refused.

## Out of scope
No live tenant, credentials, hosted deployment, submodule pin, shared-kit edit, viewport redesign, new controls or Shelf Start/Stop claim.

## Protected / must not break
All 64 canonical non-branding `shared/agent-run` files stay byte-identical to canonical PR #1243; no speculative Reset application code and no permanent dev diagnostics.

## Verification plan
Local targeted red/green and reset lifecycle tests, full web/server gates, independent review of the application/test diff, local OrbStack Compose Mock deployment on 127.0.0.1:7720, full proxy screenshot/interaction matrix, then owner go-ahead before PR merge/publication. Shelf Start/Stop remain NOT RUN.
