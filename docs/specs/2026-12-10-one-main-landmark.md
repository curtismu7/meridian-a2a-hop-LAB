# One main landmark spec

**Status:** draft  **Owner:** curtismu7

## Goal
Remove the sign-in page's second lab-owned main landmark while preserving the Console, Details and Classic walkthrough and both skip links.

## Acceptance criteria
1. Lab-owned JSX contains exactly one `<main>` element; vendored `web/src/agent-run` remains unchanged.
2. App regressions prove exactly one exposed `main` role in Console collapsed, Show details and Classic walkthrough.
3. `#preparation-main` and `#walkthrough-main` identify focusable active content; browser checks exercise both skip links and confirm their targets and focus.
4. The regression fails on `d06ae1a` and passes on the fix.
5. The unmodified AI-DEMO-Standalone UI-pattern checker reports ENFORCED PASS for this lab at the candidate commit.
6. Full lab tests, build, UI check, E2E, isolated Mock browser checks and exact-head PR checks pass. An independent review examines the exact committed diff.

## Subsequent kit pin

The owner-authorized fill-height follow-up is a separate commit after the H1 fix. Its complete `agent-run` sources, tests, assets and generated manifest are vendored byte for byte from AI-DEMO-Standalone `c48e81c8dc4f5065f584a4e74dc32a6141c9ac95` (current `origin/main`, including #1247). `web/src/console-kit.pin.test.js` and CI use this same immutable revision. Criteria 1 and 4 and the protected-kit sentence describe the original H1-only diff; they do not permit editing this subsequent copy.

## Unhappy paths
- Switching Console -> Details -> Classic -> Console must not leave a hidden or duplicate exposed landmark.
- Repeated Console and Details navigation retains the same mounted Console and a single `#preparation-main` target.
- An invalid or absent Real configuration must not be contacted: all owned runs stay Mock or fully stubbed.

## Out of scope
Shared component/checker/checker-allowlist edits, unrelated UI drift, Real tenant calls, deployment, the owner's port-7720 container, submodule pins and merging.

## Protected / must not break
Vendored `web/src/agent-run`, Console/Details continuity, Classic hop execution, Real/Mock behavior, both skip-link destinations and visible content.

## Verification plan
Run the failing-first App regression, then the full server/web/filter tests, build, `check:ui`, E2E and an isolated Mock production-browser check on a free port other than 7720. Check the candidate in a throwaway AI-DEMO-Standalone submodule worktree. Obtain an independent exact-diff review and open a draft PR; no merge or publish action is authorized.
