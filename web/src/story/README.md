# Story mode (shared pattern)

> **Scope: AI-DEMO-Standalone apps only, for now.** The target is a `standalone/*-LAB` app: each lab is its own `curtismu7/<name>-LAB` repo and a submodule of AI-DEMO-Standalone, the shared code is vendored from `AI-DEMO-Standalone/shared/story`, and the PR goes in the **lab's** repo. A new standalone app counts once it exists as a `standalone/*-LAB` under the standalone-demo rules. **Out of scope: AI-DEMO2 and any repo that is not a `standalone/*-LAB` lab.** Anything else needs the owner's say-so first: stop and ask. **Rolling it out to more labs: start with `ROLLOUT.md` (the hand-off brief, the candidate labs, the status table).** **Adding it to a lab: follow `ADDING-TO-A-LAB.md`** (the steps, the files to copy, the mistakes already made, the browser tools). This file is the contract.

**Status:** engine built and merged (PR #553); first used in the A2A lab (`privilege-a2a-anthropic-demo-LAB`, the reference implementation). Agreed 2026-11-24 (PR #552 merged) (spec: `docs/specs/2026-11-24-story-mode.md`; each lab keeps its own copy of that spec). Amended 2026-11-24: optional **Play for me** with a speed control. This file is the contract every demo follows once it adopts Story mode. Canonical copy lives here; labs vendor a byte-for-byte copy and pin it.

## Auto Story: the way for every kit lab (2026-12-07)

**Spec:** `docs/specs/2026-12-07-auto-story.md` (owner decisions 1-5 binding). A lab on the Agent + Evidence kit gets Story from its **data and its run**, with no lab code. **The hand-written path (a lab's `storyScript.js`, `storyWiring.js`, `StoryRoot.jsx`, Story CSS) is retired for kit labs**; ui-patterns **Y1** flags those files once a lab vendors `autoScript.js`. A lab outside the kit keeps its hand-written Story until its wave; the rest of this contract (wording file, pacing, Mock, pin) applies to both.

**What a lab provides (data only):** `site.js` `story: { header, lead }` (rule 29's first-page title and its lead); each prompt tagged with its Mock `outcome` (`allowed`, `narrowed`, `held`, `refused`, `handoff`; the tag picks the prompt, the run decides the verdict: "Narrowed" only when a hop's `claimDiff` shows the scope losing values, else "Allowed"); optional overrides in `story/captions.md`.

**The walk (`autoScript.js`, stable keys):** `simulated` (Mock only) and `opening` slides; the first prompt in the **consumer view**: `assistant`, `ask-1` (pre-filled, "press Send"), `hold-1` (a held prompt only), `answer-1` (the answer's first sentence, `{answer}`), `details-1` (Show details); then one bubble per hop on the **details view**, `hop-<kind>-<i>` (the i-th hop of that kind in the run, never the hop number, so an override survives a hop added in front), grouped into chapters by system for the rail; `verdict-1`; prompts 2 and 3 on details: `ask-k`, `hold-k`, `answer-k`, one bubble per system `sys-<k>-<system>`, `verdict-k`; the `close` slide, back on the site. Prompts: the first `allowed`, the first `narrowed` or `held`, the first `refused`, at most three; hand-offs skipped. A lab with no tagged prompt says "This lab has no prompts to walk yet" on its opening slide.

**Words (`storyPhrases.js`):** one phrase per kind of step (and per verdict: a refusal, a hold, a failure), filled **only from fields the hop carries** (each sentence is dropped when a field it names is missing, never guessed). An unknown hop kind gets "<from> → <to>: <label>" and is listed in `unknownKinds`.

**Overrides (decision 4):** `story/captions.md` in this file's format, parsed by `parseOverrides` (`captions.js`); a section keyed by an auto step key (`# Step: answer-1`, `# Slide: verdict-1`, `# Opening Slide`, `# Closing Slide` = `close`) replaces that step's **words only**, never its order, target or behaviour. A key that matches no step is returned in `unknownOverrides`. Hop and system keys exist only once a run has landed, so overrides are checked against the **Mock walk** (every tagged prompt's Mock run passed as `runs`): the lab's own test builds it and **fails** when `unknownOverrides` is not empty (`assert.deepEqual(buildAutoStory({ site, prompts, runs: mockRuns, overrides }).unknownOverrides, [])`).

**Driving the page (`autoHost.js`) and the hook (`useAutoStory.js`):** the kit's `ConsumerViews` calls `useAutoStory({ labId, site, prompts, api })` with the **view interface** `{ view, setView(v), sendPrompt(text), answerHold(approve), runHops(), busy, held, mode, modeKnown, open() }` (`open()` reopens a corner panel the visitor closed, before a step that uses the assistant). Story starts only when `modeKnown` is true, which stays false until the lab's `/api/info` has answered (and when it fails), and `mode` is exactly `'mock'` or `'real'`; the kit's ConsumerViews takes that mode from `story.mode` only, never the ShellBar's; it returns `demoStory` for top-menu **T2** (decision 1; `?story=1` still starts it) and the Story bar. Story switches views with `setView` only (the run is never re-run), fills the composer, answers a hold in **Mock Play only** (Real waits for the presenter), inserts a finished run's hop steps after the step on screen, and **Exit returns to the view the visitor started from**. Hop bubbles target the evidence rows by `data-hop-index` (Sequence rows, Run record rows, and the Movie reel's frames, which are also the strip under Flow, Topology and Tokens) or the hop's arrow: Flow and Topology are React Flow, whose edges carry `data-id="h<n>"` (`.react-flow__edge[data-id="h<n>"]`), not `data-hop-index`. The first hop bubble waits once for any mark (edges are drawn a moment after the view shows). On a view that marks no hop at all the bubble points at the evidence column at once, with no wait.

**`/api/story` for an auto lab:** `toApi(buildAutoStory({ site, prompts, runs: <the lab's Mock runs>, mode: 'mock', overrides }), overrides)` (format `auto-story/1`: the words, the walk's keys in order with each prompt's text and press selector, and the parsed overrides). The take tools read it (`tools/story_api.py`): `walk.py` names each step by the bar's `data-step-key` and presses Send for every `ask-*` step itself.

| If the owner changes … | Edit only |
|---|---|
| the walk's order, its slides, how many prompts | `autoScript.js` |
| the words for a kind of step, a verdict word, a fixed slide line | `storyPhrases.js` |
| how bubbles, slides, rail and spotlight look | `story.css` / `overlay.js` |
| pacing, Play for me, holds | `hold.js`, `engine.js` |
| how Story drives the page (views, prompt fill and send, hold answer, reading the run) | `autoHost.js` |
| how Story starts and stops, its control | `useAutoStory.js` + `shared/top-menu` T2 |
| which view Story uses at each moment | `autoScript.js` (each step's `view`) and `shared/agent-run/ConsumerViews.jsx` (its `story` prop) |

## What it is
A **Story** mode for any Ping demo: a guided walk-through of the live app with numbered pop-up bubbles and slides. The viewer paces it with **Next**, **Back** and **Exit** (arrow keys and Esc too). **Next/Back never use a timer.** An optional **Play for me** (below) advances on timers, only when the viewer starts it. The demo's recorded video (when it has one) uses the same overlay and the same wording, so the two cannot drift.

## The toggle
- A two-option segmented control, labelled **Demo** and **Story**, placed in the demo's extra shell slot. It never goes inside a vendored menu.
- **Demo is the default.** With Story off, the page is unchanged.
- The choice persists in `localStorage`. `?story=1` also turns it on.
- Story is **independent of Mock/Real**. Story can run in either mode.
- Story loads lazily, so Demo mode does not pay for it.

## The wording file: `captions.md`
One file holds every bubble and slide. Each demo keeps its own `video/captions.md` (or `story/captions.md`) in this shape:

- `# Step: <key>` starts a bubble, with `## Title` and `## Text` sections.
- `# Slide: <key>` starts a slide, with `## Title`, `## Lead`, optional `## Column A: <label>` and `## Column B: <label>` lists, and `## Verdict`.
- **First page title (owner, 2026-11-24; STANDALONE-RULES rule 29):** the `# Opening Slide` has a `## Header` naming what the demo shows (for example "A2A, and A2A with an AWS agent"); the overlay shows it above the slide's title, and the parser refuses an opening slide without one. If a mode shows another slide first (a Mock "this is simulated" note), give that slide the same `## Header`: whatever the viewer sees first carries it, in the live Story and in the video.
- `---` separates sections. Keep each bullet on its own line starting with `- `.
- Live values go in `{braces}`, for example `{status}`, `{tools}`, `{words}`. The page fills them from the DOM.
- Keep slide text to about 40 words (lead, bullets and verdict; the title is not counted): a slide is held up to 15 s, and a viewer can read about 55 words in that time at 220 words per minute. Run `unreadable(doc)` from `hold.js` in a lab test over the parsed captions; it lists every slide that cannot be read in its own hold (a bubble's formula always leaves enough time). The fix is fewer words, never a longer hold.
- Say only what the run proved. The gateway gives no reason for a 401: say so, never claim the cause.
- No internal hostnames, tenant ids, keys or screenshots in the file. The repo is public.

A small Node parser reads the file and serves it at `/api/story`. The app and the video both read that one copy.

## Steps: trigger and target
Each step has a **target** (a CSS selector) and a **trigger**:
- `load`: the page is ready.
- `run-done`: a run finished.
- `frame`: a reel or trace frame appeared.

A **prompt** step pre-fills the exact question. Its bubble says "press Send". The viewer presses Send, and the story continues when the run lands.

A step whose target is missing is **skipped**. The "n of N" counter numbers the **bubbles** only, as the video does (1 to 27); a slide is not numbered (the bar says "Slide"). N counts the bubbles shown so far plus the ones still to come that apply to this run, so it falls as steps are skipped.

Live values (the answer's first sentence, states, challenge parameters) are read by one small page function that uses the same DOM selectors as the video.

## Live effects: spotlight, proof and chapters

These are **opt-in**. A script without `spot`, `scene`, or a host with `runHops()` keeps its previous presentation.

- A bubble step may add `spot: true`. Live Story dims and boxes the target while the page remains scrollable; the box follows window and nested-container scrolling. It deliberately does not magnify the page: a body transform changes the containing block of fixed headers and docks, so the spec's stable live fallback is dim + box only. Next, Back, Exit, Play ending and destruction leave the original inline transform, transform origin and overflow untouched. The recorded `follow: false` path keeps its magnification, one-shot measurement and overflow lock, including a numeric maximum zoom.
- A bubble step may add `scene: { key, label }`. Consecutive eligible bubbles with the same key form one chapter; its weight is the number of those bubbles. The rail reports scene and within-scene progress, excludes missing and `when()`-hidden bubbles, lifts the Story bar and reserves dock padding. A slide hides the rail; the engine redraws it with the next bubble. A skipped or hidden step therefore changes the planned counts rather than displaying an impossible position.
- `host.runHops()` is optional and returns the hops currently on screen. The engine publishes `proofCells(proofCounts(runHops(), mode()))` after a settled run, on every `host.onRun` notification, and when presenting a bubble. An empty result, a reset or an unreadable result removes the strip. A host without the hook never displays counts. Mock displays `Simulated` and never a product-logging count.
- `host.headerBottom()` is the optional number-or-function measurement for the strip's top offset (normally the shell header's bottom). When supplied, the overlay also observes `host.query('header')` so wrapping changes re-measure it. An exceptional or invalid offset falls back to 0 with a Story warning. Advanced hosts may instead provide `header()` returning the element to observe.

```js
const steps = [{
  key: 'question', type: 'bubble', trigger: 'load', target: '#question',
  spot: true, scene: { key: 'ask', label: 'Ask' },
}];
const host = {
  ...existingHost,
  runHops: () => currentRun.hops,
  headerBottom: () => document.querySelector('header').getBoundingClientRect().bottom,
};
```

A valid but empty list of proof cells produces no strip. A host error never leaves an old count on screen. The strip and rail do not contain a live elapsed clock; the recorded video can still provide one.

## Pacing: Next/Back, and Play for me (amended 2026-11-24)
- **Next/Back/Exit** is the default and has no timers. A bubble stays until the viewer moves on.
- **Play for me** is optional. It sends the pre-filled prompt for the viewer and advances on a per-step hold. It never runs in Demo mode, and it stops on any manual input (click, key, Exit).
- **Speed: slower / normal / faster, plus Pause.** The choice persists in `localStorage` and defaults to Normal.
  - **Normal is an exact match of the video (both read hold.js):** a bubble is held `max(5.0, words x 0.30 + 2.2)` seconds, or the step's own fixed `secs` (for example a prompt step); a slide is held `min(15.0, max(6.0, words x 0.25 + 3.0))` seconds (the ceiling was 10 until 2026-11-30).
  - Slower multiplies every hold by 1.5 and faster by 0.67, but Faster never takes a hold below its reading floor (words x 60 / 220 seconds, and never above the Normal hold), so it shortens the padding and never the reading time. Normal and Slower are the plain formula, and a step with its own fixed seconds has no floor. Pause freezes the current bubble, and resume continues with the time left.
- The hold formulas live in **one shared function** (`shared/story/hold.js`). The video's `take.py` uses it too, so Normal cannot drift from the video. A test computes the shared function and the video's formula over every step and fails on any difference.
- Play never advances on a timer **past a run**: it waits for the step's trigger (`run-done` or `frame`), with a timeout, and stops with a message if the run failed or timed out. It never skips past a failed run.

## Mock mode
Story labels itself **simulated** in Mock and makes **no network calls of its own** (only the lab's own `/api/story` and the lab's own endpoints). Mock wording uses the `sample_*` variants in `captions.md`, so a mock run never reads as a gateway answer. **Check what Mock really does in your lab**: a step that needs something Mock cannot do (in the A2A lab, a question needs a model key even in Mock) is skipped honestly, never faked.

## Slides and screenshots
- Text slides ship as they are.
- Console screenshots are **gitignored** (they show internal hostnames). The public repo ships none.
- A slide renders text-only unless the owner points an optional local `assets/` folder at it.
- The **observability** slide uses the lab's live Run Observability panel (the viewer's own run), not a captured image. If the lab has no panel, the step is skipped or the slide is text-only.

## The parity test
A test checks that every `# Step:` and `# Slide:` key in `captions.md` has a matching step in the demo, and the reverse. A mismatch **fails the build**. It must never fail silently at runtime.

## Files (built 2026-11-24)
| File | Vendor to | What |
|---|---|---|
| `hold.js` | `web/src/story/` **and** `server/src/story/` (same bytes) | the video's hold formulas, the speeds, `bubbleHold`, `slideHold` (ceiling 15 s), `holdMs(secs, speed, floorSecs)`, `readFloorSecs`, `unreadable`. Pure |
| `captions.js` | `server/src/story/` | `parseCaptions(text)` (the wording file -> what `/api/story` serves) and `parity(captions, scriptKeys)`. Pure; the lab reads the file |
| `overlay.js` | `web/src/story/` | the bubbles and slide cards, ported from the video's overlay; text only, no network |
| `proof.js` | `web/src/story/` | the pure checks and counts a video take runs before it draws a compare slide, a basis chip or the proof counter (`compareCheck`, `basisCheck`, `proofCounts`, `proofCells`); no DOM, no network |
| `engine.js` | `web/src/story/` | the walker: steps, triggers, skip, counter, Next/Back/Exit, Play for me, speed, Pause. No DOM: the lab passes a `host` |
| `StoryToggle.jsx`, `StoryBar.jsx`, `story.css` | `web/src/story/` | the Demo / Story control and the Story bar |
| `story.test.jsx` | `web/src/story/` | vitest + Testing Library; runs in the lab |
| `autoScript.js`, `storyPhrases.js` | `web/src/story/` **and** `server/src/story/` (same bytes) | auto Story: the walk (`buildAutoStory`, `choosePrompts`, `runOutcome`, `expandInPlace`, `applyOverrides`, `toApi`) and its words. Pure |
| `autoHost.js`, `useAutoStory.js`, `autoStory.test.jsx` | `web/src/story/` | auto Story: the host over the kit's view interface, the hook the kit calls, its vitest |
| `story.sha256`, `checkPin.mjs` | `web/src/story/story.sha256`, `scripts/story-checkPin.mjs` | the pin and its check (`node checkPin.mjs --write` here re-pins) |
| `*.test.mjs` | not vendored | `node --test shared/story/*.test.mjs` (a glob, never a directory) |
| `tools/walk.py`, `tools/play.py` | not vendored | the real-browser checks (walk every step as a viewer at both screen sizes; Play for me, speed, Pause). Run them, then read the screenshots. See `ADDING-TO-A-LAB.md` section 7 |
| `ADDING-TO-A-LAB.md` | not vendored | the runbook for agents adding Story to a lab |
| `ROLLOUT.md` | not vendored | the hand-off for rolling Story out to the other labs: the brief to paste to an agent, the candidate labs and order, the status table |
| `VIDEO.md` | not vendored | the hand-off for re-recording a lab's video for public release on the shared code: the brief to paste, the gates (served wording, page masking, redacted and OCR-checked screenshots), recording both cuts, the checks, the release |

`StoryPanel.jsx` and `fill.js` in this folder are the older talk-track panel (2026-11-13). They are separate from Story mode and are not part of this pin.

## Wiring it into a lab
1. The lab's server reads `captions.md`, runs `parseCaptions`, and serves the result at `GET /api/story` (the page and the video both read that).
2. The lab writes its **script**: one entry per caption key, with the target, trigger and live values (`engine.js` documents the fields). A test calls `parity(captions, { steps, slides, sampleKeys })` and asserts no problems (`sampleKeys` are the Mock wording keys the steps use).
3. The lab's `host` gives the engine `mode()`, `query(selector)`, `mark()` and `waitForRun(marker, timeoutMs)` (the page's own run-finished event), `prefill(step)`, `send(step)`, `switchTab(tab)`, and optionally `assetUrl(name)` and `runStarted(marker)` (true when a run began since `mark()`, so Play never sends a question the viewer already sent). `send` must click the real Send button with a script-made event (not a trusted one), so Play for me never counts as the viewer's own input. The optional live-effect hooks are `runHops()` and `headerBottom()`; see “Live effects” above.
4. The toggle goes in the shell's extra slot. When Story is on, the lab lazy-loads its story module, builds `createStory({ steps, captions, overlay: createOverlay(), host, store: localStorage, prefix })` and renders `<StoryBar story={...} mock={...} />`.
5. Next/Back controls are never awaited by the page: a step that waits for a run only settles when the run ends.

## Vendoring and the pin
1. Canonical code lives in `shared/story/` of AI-DEMO-Standalone.
2. A lab copies it in byte-for-byte, with `cp`, and records the pin (the source commit).
3. The lab's test suite checks every pin (the same way `gatewayReal.js` is pinned).
4. **Never edit the vendored copy in a lab.** Change the canonical copy first, then re-copy and re-pin.

## Process (per demo)
- Tier 1 (lab prototype): rules 1 to 11 of the global CLAUDE.md are enough. Say "Tier 1".
- A demo colleagues or customers use is **Tier 2**: a spec first, a passing test for each fix, the repo's local gate, an independent `/code-review` of the diff, and deploy only after the owner says go.
- One worktree and one PR per demo. Stage files explicitly.
- Browser check (global rule 9): load the page, exercise Story with realistic data and an empty state, and look at a screenshot at 1920x1080 and 1800x1169.

## Checklist for adding Story to a demo
- [ ] `captions.md` written from the demo's own spec and live values, public-safe.
- [ ] Vendored copy and pin added, the pin test passes.
- [ ] Parity test passes.
- [ ] Demo mode unchanged (check with Story off).
- [ ] Story runs in Mock with no network calls, and says "simulated".
- [ ] Story runs in Real and every step's live value matches the page.
- [ ] Play for me reaches the same end state as Next, stops on manual input, and at Normal speed the holds equal the video's (hold test passes).
- [ ] Browser check done, screenshots taken and read.
- [ ] Owner approves the PR before merge.
