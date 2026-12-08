# Rolling the new video standard out to every lab (hand-off)

> **Scope: AI-DEMO-Standalone apps only, for now** (`standalone/*-LAB`). Spec and decisions: `docs/specs/2026-11-29-video-program.md`. Gates for any public video: `VIDEO.md`. Per-lab status: `VIDEOS.md`. This file says **who does what, in what order, and what to tell them.**

## What is new (what a lab gets by adopting)

| New | What the viewer sees | What the lab does |
|---|---|---|
| **Chapter rail** (on by default) | A bar along the bottom: one segment per scene, the current scene named, the video's own clock. Also `chapters.txt` and scene start times in `result.json` | Re-vendor `shared/story`, add 3 lines to `story_bridge.py` and `captions.py`, add `chapters.py` and the rail calls to `take.py` (copy from the reference, below) |
| **Run receipt** (opt-in per slide) | The observability slide drawn as a timestamped receipt, each row tagged logged / simulated / reply / not logged, with a total | Needs the lab's run-observability data (rule 27) first; then `## Style` = `receipt` on the observability slide in `captions.md` |
| Standards (decided 2026-11-29) | Slide cards stay dark; fresh start on every lab video | Nothing to code; read `VIDEO.md` "Standards added 2026-11-29" |
| **Spotlight** (opt-in per caption) | The page dims to 80% and the target is magnified (about 1.7x) with the red box on it | `cap({..., spot: true})` for a caption that has a target; the Meridian take passes it by default (`SPOTLIGHT=0` off) |
| **Allow \| Refuse slide** (`## Style` / `compare`) | An allowed call and a refused call side by side with ALLOWED / REFUSED stamps and a "one field differs" pill | `## Left hop` / `## Right hop` in `captions.md`; the take resolves both hops from the run, runs `compareCheck`, passes the records (see `VIDEO.md`) |
| **Claim -> proof chips** (`## Basis`, `## Source`) | A chip and a source line in the bubble: Proven in this run / From the spec / Simulated | Tag the steps in `captions.md` (optionally `# Basis: required`); the take runs `basisCheck` and passes `basis` to `cap()` |
| **Proof counter** | A strip along the top: hops run, decided, allowed, refused (and Logged by the product in a Real take) | The take computes `proofCounts` / `proofCells` from the run's hop list and calls `proof()`; no cell is ever typed |
| Later, not built yet | Three lengths from one recording | Specified in the spec |

**Reference lab: `airguard-LAB`** (the repo formerly named meridian-air-LAB; the lab on screen is "AirGuard Airlines"), branch `feat/video-chapter-rail` (becomes a PR once the owner says go). Copy from it: `video/chapters.py`, `video/test_chapters.py`, the `story_bridge.py` and `captions.py` changes (a `rail` entry in `window.__cm`, `style` in the slide payload and in `_flat`), and the rail/`marks`/`set_rail`/`chapters.txt` blocks in `video/take.py`. A lab's `take.py` differs, so copy the idea and the calls, not the file.

## Preconditions (nothing is rolled out before these)

1. The owner says "go" on the two branches: AI-DEMO-Standalone `feat/video-rail-receipt` (shared overlay, spec, this file) and airguard-LAB `feat/video-chapter-rail`. Until then nothing is pushed.
2. The shared overlay is on `main`. Labs re-vendor **from `main`**, never from the branch.
3. **One re-vendor pass at a time.** The final-UI session (`ai-demo-standalone-43`) owns the shared sheets and will convert hex colours in `overlay.js` in its wave 4 after this merges; the palette rollout belongs to `ai-demo-standalone-cf` (run-id palette-1). Ask them before starting a pass, and do not run a second one beside theirs.
4. Meridian Air first gets rule 27 (run-observability) in its own PR (decision D5), because the receipt has no data there until then.

## How we tell people

**Agents (the usual case): paste this to each agent that re-records a lab.**

```
You are re-recording the demo video of <lab> in ~/Development/AI-DEMO-Standalone/standalone/ (AI-DEMO-Standalone apps only), on the NEW video standard.
Read, in this order, before anything else:
  1. ~/Development/AI-DEMO-Standalone/shared/story/VIDEO-ROLLOUT.md   (this plan: what is new, the order, the steps below)
  2. ~/Development/AI-DEMO-Standalone/docs/specs/2026-11-29-video-program.md   (the spec and the owner's decisions)
  3. ~/Development/AI-DEMO-Standalone/shared/story/VIDEO.md   (the gates before and after a take, mistakes already made)
  4. the reference lab's recorder: standalone/airguard-LAB/video/ (chapters.py, take.py, README.md)
Invoke the story-mode skill and spec-first. Rules that bite: one worktree and one PR per lab (git worktree add ../<lab>-wt/video -b feat/video-new-standard origin/main);
vendor shared/story byte for byte from main and regenerate the lab's pin, never edit the copy; curtismu7 GitHub account; no AI attribution anywhere; no force-push;
check the skills list and use applicable skills (and tell any subagent you start to do the same); Privilege door, key and policy names follow ~/Development/AI-DEMO2/privilege/NAMING-CONVENTION.md (read it before you create or rename one); a credential you create, rotate or find is reported in your final message for Bitwarden, never printed;
heavy runs on the Air with air-test (fall back to local only if exit 3, and say so); the lab's .env never leaves this Mac and is never printed; never stop another
session's take or lab; READ every still yourself (the leak counter cannot see images); show the owner both cuts and publish only after the owner approves them in
the conversation; merge only on "merge N". Check with the session that owns the current re-vendor pass before you re-vendor. Update the status table in
VIDEO-ROLLOUT.md and VIDEOS.md (a docs PR) when the lab's cut is recorded.
```

**Colleagues (short note, for when a person rather than an agent is re-recording):**
> We are re-recording every lab video on one improved standard: a chapter bar along the bottom (jump points and a clock), and a "run receipt" at the end that shows exactly what the recorded run left in the logs. Your lab is in wave N of the plan in `shared/story/VIDEO-ROLLOUT.md`. Nothing for you to build: an agent (or the video owner) does the re-record from the checklist there. What we need from you: tell us if the lab's Real mode needs anything running (a tenant login, a console, a phone for an approval) at record time.

**Pointers (so people find it):** one line each in `VIDEO.md` (done), `ROLLOUT.md` (video column) and `VIDEOS.md` (done). Pointers in the global `CLAUDE.md` and `STANDALONE-RULES.md` are the owner's call, not ours to edit.

## The checklist per lab (the steps the prompt points to)

1. **Worktree and spec.** Own worktree and branch; a one-page spec from the template (what the lab's video needs; unhappy paths: a scene that fails, the gateway not answering, the console down).
2. **Re-vendor `shared/story` from `main`** (`overlay.js`, `captions.js`, `story.test.jsx`, `hold.js` as the lab already vendors them), update the slide-hold numbers in `video/test_story_bridge.py` (`ADDING-TO-A-LAB.md` section 9), regenerate the lab's `web/src/story/story.sha256`, run the pin check (`node scripts/story-checkPin.mjs .`) and the lab's story tests.
3. **Bridge:** `story_bridge.py` exposes `rail` and passes `style`; `captions.py` `_flat` carries `style`; the bridge test expects `style` and checks `rail` is exposed.
4. **Recorder:** add `chapters.py` + `test_chapters.py` (and the line in the lab's video test runner); in `take.py` mark each scene's start, call the rail at each scene step, clear it before the closing slide, write `scenes` to `result.json` and `chapters.txt`; lift the SAMPLE pill above the rail.
5. **Observability and receipt** (labs with run-observability data): in `captions.md` add `## Style` / `receipt` to the observability slide. A lab without the panel gets rule 27 first (its own PR, `shared/run-observability/ADDING-TO-A-LAB.md`).
6. **Rehearse** (`REHEARSE=1 SAMPLE=1 REHEARSE_SHOTS=<dir>`), **read the stills**: the rail must not hide app content that a caption points at, no text bleeding through, no box or bubble under the rail, the SAMPLE pill clear. A caption drawn on a page that loads no design tokens (a raw JSON page such as `/.well-known/jwks.json`) renders transparent since final-ui wave 4 (the overlay has no fallbacks): draw it on an app page, or give that page the tokens. "Rail" in these docs always means the **chapter rail (video only)**, not `shared/rail` or the Flow step rail.
7. **Sample, then both cuts** (`PROFILE=monitor` and `PROFILE=laptop`), through the lab's guarded take, gates 1-5 of `VIDEO.md` (wording hash, masking, redacted stills, machine ready, rehearse). First frame of each cut is the opening slide (rule 29); `chapters.txt` starts at `0:00`.
8. **Review and approval:** frame review and contact sheet; `/code-review` on the diff; show the owner both cuts; publish a release only after the owner approves in the conversation; update the trackers.

## Order and status (snapshot of the checked-out lab versions, 2026-11-29)

| Wave | Lab | Bridge | Mask + guarded take | Run-observability | Next step |
|---|---|---|---|---|---|
| 0 | airguard-LAB (reference) | yes | yes / yes | **no** | rule 27 PR, merge rail branch, then re-record (rail now, receipt after rule 27) |
| 1 | privilege-a2a-anthropic-demo-LAB | yes | yes / yes | yes | adopt rail + receipt, re-record (this is the standards reference lab) |
| 1 | poppy-demo-LAB | yes | yes / yes | yes | adopt rail + receipt, re-record |
| 1 | ai-guard-demo-LAB | yes | yes / yes | no | adopt rail; rule 27 before the receipt |
| 2 | pf-privilege-obo-LAB | yes | **no / no** | yes | masking and guarded take first (`VIDEO.md` gate 2), then adopt, re-record |
| 2 | hitl-mfa-lab-LAB | yes | **no / no** | yes | same; needs the owner's phone for the PingID push at record time |
| 2 | spiffe-issuer-LAB | yes | yes / **no** | yes | guarded take, adopt, re-record |
| 3 | cedar-in-privilege-LAB, cedar-act-sub-LAB | yes (cedar-in) | **no / no** | no | sample cuts only so far; masking, rule 27, then a release cut when the owner wants one |
| 4 | every other lab | - | - | - | no video yet; Story first (`ROLLOUT.md`), a video only if the owner wants one |

`poppy-verification-LAB` also has a recorded video (see `VIDEOS.md`); it joins wave 2 once its recorder is checked, since this snapshot did not list it with a `take.py`.

Re-record order inside a wave is the owner's (decision D4: default is the order above). A lab is **done** when its row in `VIDEOS.md` shows both cuts recorded under this standard with the gates passed and the owner's approval, and its status row here is updated.

## Status

| Lab | Vendored new overlay | Rail wired | Receipt | Re-recorded under the standard | PR |
|---|---|---|---|---|---|
| airguard-LAB | branch only (not merged) | branch only | waits for rule 27 | - | - |
| all others | - | - | - | - | - |
