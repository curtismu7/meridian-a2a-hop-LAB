# PingAir pi.flow sign-in dialog

**Status:** draft   **Owner:** curtismu7
**Tier 2:** same branch as the proposed Console sizing; do not merge or deploy without the owner's approval.

Owner request, 2026-12-10: “needs to implement pf.flow modal pop out”; clarified as PingAir `pi.flow` sign-in. Use the existing shared `FloatingDialog`; the Console sizing remains a separate owner choice.

## Required behavior

1. A Real response requiring person sign-in opens the existing `SignInForm` in a movable, resizable modal, with its standard same-origin new-window control. The form still posts only to this lab's server: never reconstruct or send a PingOne flow URL, token, credential or raw flow object to the browser or popup.
2. The same form appears in a modal attached to the page in Console and Details, never in Agent Chat or the Agent's own pop-out document. Closing/Escape says **Cancel sign-in**, hides the form without claiming success and offers **Continue sign-in** in a page-level notice below the Top menu. Continue reopens the pending UI without re-running a preset or replaying the original turn. Restoring an existing pending flow on initial Console load uses that same Continue notice. A journal projection can update the hidden Step through state, but must not open Step through's modal over Console or Details. Entering the explicitly selected Step through page may open its own page-level modal for that pending flow. A refreshed completed sign-in clears Console's Continue notice.
3. Successful sign-in closes the dialog and retains the explicit repeat-prompt behavior. A successful Reset, mode switch, or departure closes it; a failed Reset preserves the pending sign-in. An invalid or network-failed submission leaves it available and displays the existing error.
4. Shared-dialog keyboard focus, modal Tab containment, Escape, resize and new-window behavior are reused, not reimplemented. A phone uses the dialog's existing narrow-screen sheet. Step through uses the same page-owned modal and pending notice, including when an existing flow is restored there; its credential submission remains the original server-only endpoint.
5. No sign-in occurs automatically in Mock. Tests use synthetic credentials only. Live tenant calls, changed `meridian-*` doors, proxy routes, deployment and shelf operations are out of scope.

## Verification / unhappy paths

- Unit: automatic open in Console and Details, cancel/reopen with no extra preset call, successful close, invalid submission still awaiting, failed Reset retains, successful Reset and mode switch dismiss.
- Run the focused suite and the full isolated Mock/stubbed Real gate. Browser exercise includes actual native popup, restored inline dialog, focus/Escape, 1600×1000 and 375×812, light/dark, and no raw token/credential in page evidence. No completion is claimed without a fresh result and an independently reviewed exact diff.
