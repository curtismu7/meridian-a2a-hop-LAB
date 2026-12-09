# Console data review fixes spec

**Status:** agreed  **Owner:** curtismu7
**Scope:** review comment 7529098215 at be55852, lab-owned code only. No layout or vendored-kit changes; PR #47 remains draft and unmerged.

## Goal
Make Console and Details report only the tokens, requests and outcomes the server actually holds. Preserve Step through as the separate editable workbench; Console's shared Step control only reveals an already-reported hop.

## Acceptance criteria (runnable checks)
1. `buildConsoleData` attaches only bounded redacted tokens (`raw: null`) to the matching trace entry. Web tests prove Console and Details render them.
2. A Real door 404/429/5xx or unreadable reply has no `DENY`/`RESULT` Decision; an explicit 401/403 refusal still has one.
3. Mock and Real sign-in/exchange 429 and 5xx are `unclear`, not refusals; 4xx refusals retain their existing classification.
4. Journal regression checks restore only the current sign-in generation; a later success is not shadowed by older failures. Console can Start over after restoration.
5. Console Step calls only the shared `live.stepForward()` controller to reveal another reported hop; it never POSTs `/api/flow/run`. Step through separately retains its editable hop execution and raw educational tokens.
6. Trace requests show the actual exchange/door method, shape and safe response status, never `/api/console-data/run`. Raw credentials, URLs and upstream response prose remain excluded.
7. A refresh makes Console and Step through use the same server hop state, including the allow-listed request, decision and safe result summaries in the classic forms; the All prompts select has the shared composer width/box sizing in lab CSS; the first tab reads exactly `Console`.
8. Console Step disables when the shared reveal controller has no further reported ordinary hop; it cannot invoke a refused, unclear or awaiting-input prerequisite. An omitted Mock actor token and actor-token type stay absent from projected evidence.
9. Real `exchange-payouts` evidence uses an actor-present boolean, never a raw external actor token, and omits actor fields when they were not sent.
10. A restored concierge decision is its classic safe result; initial Real journal restoration stays synchronized when Console resolves before both the catalog and mode info.

## Unhappy paths
- The request guard rejects stale generations and records downstream failures accurately.
- Door trace guards never become the source of a public request body.
- A failed workbench step-execution refresh does not claim that a hop ran; Console reveal never starts an execution request.
- Missing or malformed token arrays safely produce no tokens.
- Late responses after Start over or mode changes cannot replace current run evidence.

## Out of scope
Kit resize/selection APIs, shared dock layout, a published-kit migration, live Real/tenant calls, owner port 7720 and any merge. Real verification uses fully stubbed clients only.
