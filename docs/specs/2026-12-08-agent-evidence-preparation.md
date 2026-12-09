# Console first, then Agent + Evidence

**Status:** historical; publication blocker superseded; PR #47 remediation verification below  **Owner:** curtismu7  **Tier:** 2

## Goal

Open the fixed-preset concierge on the shared **Console**. **Show details** opens **Agent + Evidence** on the same agent, conversation and run. The complete seven-step walkthrough stays one click away. Owner correction on 2026-12-08 supersedes the intervening Agent + Evidence-only direction; no consumer site is added.

## Acceptance criteria (runnable checks)

1. `/` mounts the lab-owned instance of shared `ConsoleViews`. **Console** is the first view and **Console + Step through** labels the outer navigation. `?details=1` opens Agent + Evidence; the shared **Console view** control returns without losing the draft, conversation or run.
2. One docked `AgentColumn` and one `EvidenceColumn` persist across the two views. Evidence offers its default Sequence, Movie reel, Topology, Tokens and Flow with no `views` prop. Selecting a step reveals the shared key facts and actual decision. Console's supporting Decision never invents an independent verdict.
3. Owner decision 2026-12-08 (merged spec #1189): a preset in Console or **All prompts** fills the controlled composer and immediately submits exactly that fixed preset once. A used preset stays highlighted. Typing or editing text still requires **Send**; unknown text explains the refusal and posts nothing. A synchronous request lock and the working turn block duplicate sends, including a rapid double activation; Start over clears the engine and invalidates outstanding replies.
4. Replies distinguish routing, tool results, refusals, local pre-check/guard/backend, unreachable door and unclear replies. No gate card or automatic PERMIT is invented. An empty run has no decision.
5. The retained `console-data` feed restores current/reset/sign-in evidence without executing or replaying a turn. `/api/console-data/run` accepts only a supported fixed-preset ID and returns its redacted projection; caller overrides never alter execution.
6. The seven-step walkthrough retains editable forms, refusal chips, diagram, raw captured-token/delegation displays, Real sign-in and run observability. Merged Host-check PR #48 remains. Draft PR #49's `server/src/flow/realFlow.js` and `web/src/App.jsx` changes are excluded.
7. Before Real sign-in the server's 202 exposes `SignInForm`. Credentials use only `/api/flow/sign-in-submit`; success refreshes evidence and asks for another Send. All Real tests use in-process stubs and make no live tenant calls.
8. At the 2026-12-08 baseline, this required unpublished commit `20dae6b7d67455fe6cbf229377ad83c54c1f1b59`; #1162 closed without publication. That blocker is superseded: the 2026-12-09 `2cb9344` re-vendor and current remediation use published `8241392c8c0f0657167cf495f2872c9dbca4a7e9`, with no vendored implementation/test edits.
9. Fresh tests, production build, doctor, pin/standard/security checks, isolated Docker Mock boot and e2e pass. Chromium covers Console, all five Evidence views, step detail and the walkthrough at 1600/375 in light/dark. PR #47 carries a row-by-row standard audit, verification evidence, final head and screenshot paths and remains draft/unmerged.

## Owner decisions added 2026-12-08 (merged spec #1189)

1. **Preset auto-submit:** MET in the lab-owned adapter, including both preset controls, the shared suggestion control, a synchronous duplicate lock and a retained used-history highlight on the kit's existing buttons. The lab supplies `used` prompt data and annotation styling; a future kit `onSelect`/pressed-state API could replace the annotation, but no kit source is edited here.
2. **Required content and panels:** title/summary/API guide, shared Request/Response sections and native collapsible Activity/Tokens panels are present. Four numbered steps are supplied by this adapter. Separate activity/token resizing is **BLOCKED: kit**; the supplied support panels expose neither resize controls nor a resize layout.
3. **Shared token viewer:** MET without a lab implementation. `ConsoleViews` imports shared `RawToken` and `TokensView`; Details uses `TokensView`.
4. **Dock measurements (historical):** lab-owned `preparation.css` added no overflow or fixed max-height, so the shared `max-height: 50dvh` declaration was treated as kit-owned rather than locally overridden. Current remediation no longer calls simple below-fold placement a kit blocker; see the 2026-12-09 measured browser result below.

## Unhappy paths

- Outdated load, run or capture replies cannot cross Reset or a mode generation.
- Pending/failed Real sign-in never auto-submits, auto-retries or exposes credentials.
- Empty/malformed/unrelated journal entries create no new evidence or assumed outcome.
- Unknown/foreign presets, duplicate Send and HTTP failures preserve truthful bounded replies.
- No reviewed recording or a stale recording leaves made-up Mock evidence.
- A lab-owned Console, consumer fallback, alternate view or free-text execution path is never substituted for the unpublished kit. Auto Story is not met because the retained `site.story` host is not in this two-UI direction.

## Standards audit

`docs/UI-STANDARD-START-HERE.md` and `docs/specs/2026-12-08-console-then-details.md` govern this work. The opening Console, the five-view Details page, one shared run, Start over in the header, redacted evidence, palette/type and responsiveness are required. Auto Story, publication of the shared Console kit and the owner-only live Real check remain explicitly not met. `check-agent-standard` does not yet check the Console layout, so a partial or pass result is not proof of the whole standard.

## Out of scope

A lab-owned shared-kit implementation, consumer site, natural-language interpreter, live Real calls, tenant/door/key changes, deployment, merging, force-pushing, changing port 7720, or changing kit/Poppy branches/worktrees.

## Protected / must not break

All seven-step walkthrough behavior; `console-data` and fixed-preset authorization; redaction; door-outcome semantics; generation cancellation; Real sign-in descendant invalidation already on this branch; Mock/Real toggle; loopback/Host enforcement; reviewed-recording-only behavior; gateway-trace and other established pins.

## Verification plan

Test the opening/fill/navigation contract before changing it. Compare the required kit source blobs and pins against their exact Git objects without editing them. Run the repository and meta checks against this worktree. Build a separate image and boot Mock on an isolated free port; never touch port 7720. Save reports/screenshots outside the repo. Use an independent non-Claude review of the exact final diff. Commit and push normally, leave PR #47 draft/unmerged and wait for checks.

## Verification result (2026-12-08)

- Full final rerun: **164 server tests; 1,074 web tests across 52 files; 3 forbidden-filter tests passed** (log `$TMPDIR/meridian-auto-submit-full-tests.log`). The prior head passed 1,073 web tests. Its one first-run timing failure in `console-data.test.js` (`late Real sign-in...`, expected 409, received 200) passed alone and in the subsequent full rerun; retain this as a known flake, not a hidden pass.
- Production build, doctor, `check:ui`, Gitleaks, recordings and run-observability pin checks pass. The supplied recordings helper stays at `server/src/recordings/check-recordings.mjs`; CI invokes that actual path.
- An isolated OrbStack Mock container on `127.0.0.1:55356` passed e2e, its health route reports ready and a foreign Host receives 403. Port 7720 was not changed.
- The final Chromium matrix covers four numbered steps and the API guide, collapsible Activity/Tokens, Console fill-and-auto-submit, exactly one request from two rapid activations, computed used-preset highlighting in both themes, and Activity's separate Request/Response sections. It also checks the unchanged agent/conversation/answer through Details and Step through, all five Evidence views with the shared Tokens viewer, step detail and six executable walkthrough hops followed by its seventh delegation comparison. At **1600 and 375 in light and dark**, it asserts one visible `main`, no horizontal document overflow, five captured/delegation tokens, six completed submission hops and no browser errors. Screenshots were inspected at desktop/mobile in both themes. **No Activity/token resize control exists (verified zero controls at every matrix size); this part remains not met.** The Console surface computes dock `max-height: none`, but the shared desktop dock still contains `max-height: 50dvh`; its complete removal remains not met as stated above.
- Screenshots and the final report: `/private/var/folders/mr/z8wwjmr13c30csw2p9btb1q00000gp/T/opencode/meridian-browser/` and `$TMPDIR/meridian-browser-auto-submit.json` (local machine only). In particular, inspect `1600-light-02b-activity-request-response.png` and `375-dark-02-run-console.png` for the new behavior and retained narrow layout.
- **Not met:** `check-agent-standard --enforce --root ~/Development/meridian-a2a-hop-LAB-wt --lab console-view` remains red (`24`, `25`, `26`, `27`, `28`; `29` PASS) because its catalog/consumers do not recognize the supplied unpublished kit. Flags include shared Console CSS, `views=null`, story hooks, and its ConsumerViews-only bar heuristic. **Not met:** the shared Story pin inventory rejects unpinned docs/tests included beside the pinned runtime at `20dae6b7`. **Not met:** the real forbidden-string filter flags the forbidden repository path at that commit's byte-identical `VIDEO-ROLLOUT.md` line 40 (CI: `web/src/story/VIDEO-ROLLOUT.md:40`). Do not edit those vendored files or weaken the checkers to claim conformance.
- Auto Story remains out of scope for this two-view direction. Only stub-tested Real behavior is verified; live Real remains owner-run. The supplied Vite native-test exclusion is deliberate: `server/src/vendor/hopDetail.test.mjs` is **PARKED** pending its unavailable native `../evidence/lanes.js` dependency; Vitest cannot run that native suite.

PR #47 remained draft on 2026-12-08 while kit publication, filter and conformance work was unresolved. That paragraph is historical, not the current kit-publication state.

## Current remediation verification (2026-12-09)

The current working tree addresses `2026-12-09-pr47-review-remediation.md` at baseline `2cb93443d456c7fb0ce33ebdf70e7edb7e823b34`. The root-class fix makes floating **Put back** visibly clickable; six named actors use the same supported arbitrary-lane inputs and automatic compact layout as the Poppy reference. Starter actors are rendered without speculative arrows and run-derived routes replace them after a preset.

Earlier committed incremental checks passed the local gate (Air exit 3, unreachable; disclosed local Node 26.8.2 fallback), production build, doctor, canonical standalone-UI check, Story/run-observability pin checks and Gitleaks. The current final tree needs a fresh full run; no final-head test counts belong here yet. The Console pin compares against the exact local canonical Git commit and fails closed without a network.

Focused production Chromium checks confirmed six named actors, desktop actor text of approximately 14px, no horizontal overflow, ordinary activity for four executed attempts, a six-attempt guest-payment refusal, one restored turn, generation-safe Reset, and zero external requests/page errors. The unchanged repository E2E passed against the disposable in-process production server (`e2e ok: PingAir A2A, one hop at a time`). Those checks are under `/private/var/folders/mr/z8wwjmr13c30csw2p9btb1q00000gp/T/opencode/meridian-pr47-console-evidence/`; they predate the final head so are not the final screenshot matrix.

The long-page composer is reachable by ordinary page scroll. Lab-owned CSS uses minimum heights (`400px` desktop, `360px` compact), leaving the kit inline height authoritative. Production Chromium verified a real keyboard **End** resize from `400px` to `720px` in both themes. The remaining mobile-fit constraint is **`BLOCKED: kit`**: at 375px the pinned fit transform computed approximately **6.02px** initially and **7.70px** after preset/reload. No lab-owned adapter change can correct that without replacing or editing the kit. The Real door-5xx screen-reader wording is also **`BLOCKED: kit`**: pinned `ConsoleFlow.jsx` maps both `deny` and `error` to “Refused”, despite the trace retaining an unclear downstream result.

A refused `take_guest_payment` reply explicitly says no payment was taken; the Console Step action only advances the retained reveal cursor and issues no new request. Once all entries are revealed, supported `Step` remains present but disabled rather than advertising a further reveal. Static standard-24 does not recognize ConsoleViews, so its old checker result is not browser proof of failure. Real-only behavior is covered by in-process stubs only. The current final-head gate, complete 1440x900/375x812 light/dark screenshot matrix, exact-head CI and independent review are **pending**, not established by the focused historical checks above. No tenant, deployment, merge, force-push, port 7720 or vendored-file mutation was used.
