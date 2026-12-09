# PR #47 published Console kit re-vendor spec

**Status:** draft  **Owner:** curtismu7

## Goal
Replace PR #47's pre-publication Console-kit copies with the exact packages on current AI-DEMO-Standalone `origin/main`, then establish which former Console blockers the published kit actually fixes without weakening any lab behavior.

## Acceptance criteria (each one a runnable check)
1. Fast-forward `feat/console-view`; re-vendor `agent-run`, `evidence`, `diagram-kit`, `hop-detail`, `top-menu` and every additional package named by the current upgrade standard byte for byte from an immutable `origin/main` commit. Regenerate, never hand-edit, vendored pins. Pin `elkjs` exactly as `check-agent-standard.mjs --enforce` requires.
2. Run the enforced agent-standard check and report criteria 24, 25, 26, 27, 28 and 29 individually as PASS or FAIL with the checker's reason; detector WARN/DRIFT is disclosed, never treated as acceptance.
3. Exercise the former blockers in production Chromium: lab-named Console actors, absence of hard-coded Poppy text, one-screen Console at desktop, panel Resize controls, the agent dock's `max-height`, and the VIDEO-ROLLOUT brand scan. Remove the VIDEO-ROLLOUT exemption only if the new kit passes without it. Any remaining kit limitation is reported `BLOCKED: kit`, with no local kit edit or workaround.
4. Preserve all existing lab-owned data, redaction, outcomes, restoration, double-activation guards, Step behavior, seven-hop evidence, #49/#50 behavior, and tests. Re-run the fully stubbed Real current-versus-`origin/main` comparison; it must retain identical redacted upstream arguments, seven evidence hops and truthful outcomes with zero external calls.
5. Capture and inspect the first Console screen at 1440 and 375 in light and dark, an executed run, and Show details. Update PR #47 with the met/not-met standard table and evidence. Push normally and wait for CI on the exact new head. PR stays open, draft and unmerged.

## Unhappy paths
- Canonical adds/removes files: inventory whole directories; add new tracked files before Air sync and exclude only explicitly proven lab-owned documentation.
- New kit changes integration props: adapt only lab-owned callers; never edit vendored implementation or hide an unsupported feature behind an override.
- Existing tests now expose a real behavioral change: isolate the cause, add a failing regression where lab behavior is wrong, and disclose any irreducible kit limitation.
- No restored run, refusal, held token, missing specialist or unreachable door: preserve the current distinct truthful outcomes and redaction.
- Browser service unavailable: use a disposable isolated loopback port, never 7720, and make no live tenant request.

## Out of scope
Shared-kit edits or PRs, hand-built replacements for kit features, deployment, container restarts, submodule pins, credentials, live PingOne/Privilege, merges, force-push, port 7720 and unrelated cleanup.

## Protected / must not break
Offline Mock, Real chain renewal and sign-in, fixed action allow-list, one-fault-per-button, cancellation, restored-run isolation, raw-token educational boundaries versus redacted public evidence, gateway/run observability provenance, Story and Classic routes, Host guard and all vendored byte pins.

## Verification plan
Whole-directory canonical byte comparisons and pins; focused and complete tests/build; enforced criteria 24–28 plus explicit criterion 29 evidence; UI/palette/brand/secret/attribution checks; production Mock browser matrix and the existing fully stubbed Real comparison; isolated Mock E2E where feasible; independent non-Claude exact-diff review; normal push and exact-head GitHub CI. Local fallback is allowed only if `air-test` is unavailable, disclosed in the report.
