"""Read a lab's GET /api/story for the take tools (walk.py, play.py), whether the lab serves hand-written wording (captions.md, parseCaptions) or an
auto Story (format "auto-story/1", autoScript.js toApi: the words plus the generated walk). Pure: no browser, no network of its own; the caller fetches.

  from story_api import normalise
  story = normalise(page.evaluate("fetch('/api/story').then(r => r.json())"))
  story["auto"]        True for an auto Story
  story["keys"]        the walk's step keys in order (auto only; [] for hand-written wording, whose order lives in the lab's script)
  story["send"]        {step key: the selector the viewer presses to send it}: every auto prompt step that is not a hold (a hold is the presenter's)
  story["titles"]      [(compiled title pattern, key)] for naming a step by its title when the bar gives no data-step-key (older labs)
  story["slides"]      {slide title: key}
  load(page.evaluate(FETCH_JS)) does the same and raises StoryApiError, with a plain reason, when the lab serves no /api/story
Tests: python3 -m unittest shared/story/tools/test_story_api.py
"""
import json
import re

FORMAT = "auto-story/1"


def normalise(doc):
    doc = doc or {}
    auto = doc.get("format") == FORMAT
    steps = doc.get("steps") or {}
    titles = []
    # a {live} placeholder matches any text; a sample_* step may share its live twin's title, so the live key comes first
    for key, v in sorted(steps.items(), key=lambda kv: kv[0].startswith("sample_")):
        pattern = "^" + re.sub(r"\\\{[a-zA-Z0-9_]+\\\}", ".+", re.escape(str(v.get("title", "")))) + "$"
        titles.append((re.compile(pattern), key))
    slides = {v.get("title"): k for k, v in (doc.get("slides") or {}).items() if v}
    if doc.get("opening"):
        slides[doc["opening"].get("title")] = "opening"
    if doc.get("closing"):
        slides[doc["closing"].get("title")] = "closing"
    script = doc.get("script") or [] if auto else []
    keys = [s.get("key") for s in script]
    send = {s["key"]: s["prompt"]["press"] for s in script
            if s.get("prompt") and s["prompt"].get("press") and not s["prompt"].get("hold")}
    return {"auto": auto, "keys": keys, "send": send, "titles": titles, "slides": slides, "steps": steps}


# The page fetches /api/story and hands back what it got, never throwing: load() turns a lab without it into one clear error.
FETCH_JS = ("fetch('/api/story').then(async (r) => ({ status: r.status, text: await r.text() }))"
            ".catch((e) => ({ status: 0, text: String(e) }))")


class StoryApiError(Exception):
    """GET /api/story is missing or is not Story wording: the take tools stop here with this message."""


def load(result):
    """normalise() of what FETCH_JS returned; StoryApiError with a plain reason when the lab does not serve /api/story."""
    if not isinstance(result, dict) or not result.get("status"):
        raise StoryApiError("GET /api/story could not be fetched (%s): is the lab running at --base?" % ((result or {}).get("text") if isinstance(result, dict) else result))
    if result["status"] != 200:
        raise StoryApiError("GET /api/story answered %s: this lab serves no Story wording (serve parseCaptions(captions.md), or toApi(buildAutoStory(...)) for auto Story)" % result["status"])
    try:
        doc = json.loads(result.get("text") or "")
    except ValueError:
        raise StoryApiError("GET /api/story is not JSON (the lab answered with a page, likely its SPA fallback): it serves no Story wording") from None
    return normalise(doc)


def key_of_title(story, title):
    return next((k for rx, k in story["titles"] if rx.match(title or "")), "?")
