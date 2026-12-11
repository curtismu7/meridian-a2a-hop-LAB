# Console fill-height re-vendor spec

**Status:** agreed by owner follow-up  **Owner:** curtismu7

## Goal

On the merged-parent H1 draft branch, re-vendor the complete shared `agent-run` package from AI-DEMO-Standalone `origin/main` at `5fc6d17444205edaf69f609e9e881749410cfc31` (including #1247), updating only its generated manifest and lab-owned pin documentation/checks as a separate commit.

## Acceptance criteria

1. Every source, test and asset in `web/src/agent-run/` equals the complete canonical `shared/agent-run/` directory at the pinned commit, including README, `useFillHeight`, and the regenerated canonical manifest; no implementation, test or stylesheet is edited in the lab copy. CI and the lab pin test name the same commit. The current Console kit pin spec records the new revision.
2. The previous H1 regressions still guarantee one visible main in Console, Details and Classic; the unchanged enforced UI-pattern check passes. Paste unchanged checker rows before and after, including agent-standard 24–29. No assertions or allowlists are weakened.
3. Production Mock Chromium at 1600×1000 and 375×812 in light/dark measures all four Console columns against the viewport, keeps Send visible, and demonstrates floating the agent and Put back. Inspect screenshots and report dimensions/gaps and any kit defect as `BLOCKED: kit`, with no lab CSS/workaround.
4. Full server/web/filter tests, pin, build, doctor, UI standards and E2E pass; a reduced-motion stub may only stabilize existing timed preset tests. CI runs on the exact final head. PR #53 stays draft and unmerged.

## Unhappy paths

- New preset typing behavior changes timing: use reduced motion where appropriate; preserve behavioral assertions.
- Canonical file additions/removals: copy the whole directory and regenerate its manifest; never copy a convenience subset.
- Overflow, hidden Send or an unrecoverable floating agent: record measurements and report the kit defect instead of masking it locally.
- Air unavailable/overloaded: disclose the permitted local fallback; do not claim an Air run.

## Out of scope

Shared-kit edits, other shared packages, lab fill CSS, checker/allowlist changes, Real configuration, tenant calls, port 7720, deployment, submodule pins and merges.

## Protected

H1 single-main semantics, focus and native skip navigation, mounted Console state/drafts, all run/redaction/reset behavior, Classic, and PR #53's existing H1 parent commit.

## Verification plan

Whole-directory Git-object comparison plus the manifest pin; main/H1 focused and complete tests; both checker rows captured before and after; production build, doctor, E2E and enforced checker; isolated production Mock browser matrix with measurements and screenshots; independent exact-diff review. `air-test` first, then documented local fallback if it exits 3. Separate normal commit on top of `b0847d814c625ed7758e22b51960c51eef2969db`; publish to the same branch and wait for exact-head GitHub CI.

## Verified result — BLOCKED: kit

The complete canonical directory is byte-identical and its generated manifests both SHA-256 to `697195279bc935a7fb819376a42d4040aa60034e3e82a72cec0a31ca3043a4a5`. Air exited 3 under load; sequential local fallback passed 363 server tests, 1,162 web tests in 57 files and all 3 filter tests. Build (586 modules), doctor, UI check and isolated Mock E2E passed. The lab-owned reduced-motion stub preserves every existing behavioral assertion.

Enforced UI-pattern result: PASS for sign-in, unchanged advisory S1, fewer advisory T5 findings (the truncated tail is `+33` rather than the baseline `+79`); preparation advisory PASS. Agent-standard 24–29 all PASS, with only the two pre-existing `28.extra` notes. H1 still exposes exactly one main in Console and Details.

Production Mock Chromium at 1600×1000, light and dark: the grid starts at 590.656px. `useFillHeight` computes 365px but `useEvidenceHeight` clamps to 420px, so Preset prompts/Chat end at 1010px and Agent activity/Active Tokens at 1012px (10–12px beyond the viewport); document height is 1053px. Send is visible from 956–998px. Desktop Details Float and Put back pass.

At 375×812, light and dark, the kit intentionally stacks: Chat ends at 902px, Preset prompts at 1200px, Agent activity at 1800px and Active Tokens at 2400px (90–1588px beyond the 812px viewport). Send ends at 428px after scrolling the Chat into the viewport (document height 2439px, no horizontal overflow). Below 900px the kit correctly supplies no Float control.

Thus the desktop fill-height acceptance is **BLOCKED: kit**. No vendored edit or lab fill CSS was added. Browser records: `/private/var/folders/mr/z8wwjmr13c30csw2p9btb1q00000gp/T/opencode/meridian-fill-browser.json` and `meridian-fill-{desktop,phone}-{light,dark}.png` (screenshots use the non-scrolled phone reference view).
