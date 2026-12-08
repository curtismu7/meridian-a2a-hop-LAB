#!/usr/bin/env python3
"""Check Play for me in a real browser: Next never moves by itself, Play moves on by the video's hold, Pause freezes and Resume continues, a real click hands the story
back, and a full unattended run reaches the end.  python3 play.py --base http://127.0.0.1:6881 [--count-selector '#messages .message.user'] [--max-seconds 600]
Same needs and testids as walk.py. Exit code 1 when a check fails. The unattended run is at Faster speed and can take minutes (the holds are real time)."""
import argparse, json, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(Path(__file__).resolve().parent))
from story_api import FETCH_JS, StoryApiError, load   # the one reader of GET /api/story (hand-written or auto Story)
ap = argparse.ArgumentParser(); ap.add_argument("--base", required=True); ap.add_argument("--count-selector", default=""); ap.add_argument("--max-seconds", type=int, default=600)
SETTLE_MS = 18000   # longer than the longest Normal hold (hold.js SLIDE_MAX_SECS, 15 s): a shorter wait cannot tell "frozen" from "still holding"
a = ap.parse_args(); BAR = "[data-testid=story-bar]"; rep = {"console_errors": []}
st = lambda pg: pg.get_attribute(BAR, "data-status") if pg.locator(BAR).count() else None
def shown(pg):
    s, b = pg.locator(".story-slide h1"), pg.locator(".story-bub h3")
    return ("slide:" + s.first.inner_text()) if s.count() else (("bubble:" + b.first.inner_text()) if b.count() else None)
with sync_playwright() as p:
    br = p.chromium.launch(headless=True); ctx = br.new_context(viewport={"width": 1920, "height": 1080})
    # pre-dismiss the Real-or-mock modal for every lab (seen flags are "<storageKey>-seen-mock|real" in sessionStorage), whenever it would mount
    ctx.add_init_script("(() => { const g = Storage.prototype.getItem; Storage.prototype.getItem = function (k) { return /-seen-(mock|real)$/.test(String(k)) ? '1' : g.call(this, k); }; })();")
    pg = ctx.new_page()
    pg.on("console", lambda m: rep["console_errors"].append(m.text) if m.type == "error" else None); pg.on("pageerror", lambda e: rep["console_errors"].append(str(e)))
    pg.goto(a.base + "/"); pg.wait_for_selector("[data-testid=story-toggle]")
    try: api = load(pg.evaluate(FETCH_JS))   # first: a lab without /api/story stops here with one clear line, not a traceback after minutes
    except StoryApiError as e: br.close(); sys.exit("play.py: %s" % e)
    rep["auto"] = api["auto"]
    pg.click("[data-testid=story-toggle-story]"); pg.wait_for_selector(BAR)
    first = shown(pg); pg.wait_for_timeout(SETTLE_MS); rep["next_mode_stays_put"] = shown(pg) == first
    pg.select_option("[data-testid=story-speed]", "normal"); t0 = time.time(); pg.click("[data-testid=story-play]")
    while shown(pg) == first and time.time() - t0 < SETTLE_MS / 1000: pg.wait_for_timeout(100)
    rep["moved_on_after_hold"] = shown(pg) != first; rep["first_hold_seconds"] = round(time.time() - t0, 1)
    cur = shown(pg); pg.click("[data-testid=story-pause]"); pg.wait_for_timeout(SETTLE_MS)
    rep["pause_froze_it"] = shown(pg) == cur and pg.inner_text("[data-testid=story-play]") == "Resume"
    pg.click("[data-testid=story-play]"); pg.wait_for_timeout(500); rep["resume_works"] = pg.locator("[data-testid=story-pause]").count() == 1
    pg.mouse.click(5, 500); pg.wait_for_timeout(600)
    rep["manual_click_stopped_play"] = pg.locator("[data-testid=story-play]").count() == 1 and "took over" in pg.inner_text("[data-testid=story-msg]")
    pg.click("[data-testid=story-exit]"); pg.wait_for_timeout(500); pg.click("[data-testid=story-toggle-story]"); pg.wait_for_selector(BAR)
    pg.select_option("[data-testid=story-speed]", "faster")
    seen = []   # an auto Story: every step key the unattended run shows (the bar's data-step-key), checked against the walk /api/story serves
    before = pg.locator(a.count_selector).count() if a.count_selector else 0
    pg.click("[data-testid=story-play]"); t0 = time.time()
    while time.time() - t0 < a.max_seconds and st(pg) != "done":
        k = pg.get_attribute(BAR, "data-step-key") if pg.locator(BAR).count() else None
        if k and (not seen or seen[-1] != k): seen.append(k)
        pg.wait_for_timeout(300)
    if api["auto"]: rep["keys_not_in_api"] = [k for k in seen if k not in api["keys"] and not k.startswith(("hop-", "sys-"))]   # hop steps come from the viewer's own run
    rep["unattended_status"] = st(pg); rep["unattended_seconds"] = round(time.time() - t0)
    if a.count_selector: rep["questions_sent_by_play"] = pg.locator(a.count_selector).count() - before
    br.close()
print(json.dumps(rep, indent=1))
ok = all(rep[k] for k in ("next_mode_stays_put", "moved_on_after_hold", "pause_froze_it", "resume_works", "manual_click_stopped_play")) and rep["unattended_status"] == "done" and not rep["console_errors"] and not rep.get("keys_not_in_api")
sys.exit(0 if ok else 1)
