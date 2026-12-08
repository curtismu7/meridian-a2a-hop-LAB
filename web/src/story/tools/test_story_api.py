"""python3 -m unittest shared/story/tools/test_story_api.py  (from the repo root)"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from story_api import normalise, key_of_title, load, StoryApiError  # noqa: E402

HAND = {"opening": {"title": "Open"}, "closing": {"title": "Close"}, "slides": {"mid": {"title": "Middle"}},
        "steps": {"answer": {"title": "The answer is {status}"}, "sample_answer": {"title": "The answer is {status}"}}}
AUTO = {"format": "auto-story/1", "opening": {"title": "A guided walk-through"}, "closing": None,
        "slides": {"close": {"title": "What decided it"}, "verdict-1": {"title": "Allowed"}},
        "steps": {"ask-1": {"title": "Ask it"}, "hold-2": {"title": "A person decides"}},
        "script": [{"key": "opening", "type": "slide"}, {"key": "ask-1", "type": "bubble", "prompt": {"text": "Q", "press": "[data-testid=\"composer-send\"]", "hold": False}},
                   {"key": "hold-2", "type": "bubble", "prompt": {"text": None, "press": "[data-testid=\"beat\"]", "hold": True}}, {"key": "close", "type": "slide"}]}


class StoryApi(unittest.TestCase):
    def test_hand_written_wording_keeps_its_old_reading(self):
        s = normalise(HAND)
        self.assertFalse(s["auto"]); self.assertEqual(s["keys"], []); self.assertEqual(s["send"], {})
        self.assertEqual(key_of_title(s, "The answer is 200"), "answer", "a live value matches; the live key wins over sample_*")
        self.assertEqual(s["slides"], {"Middle": "mid", "Open": "opening", "Close": "closing"})

    def test_auto_story_gives_the_walk_and_what_to_press(self):
        s = normalise(AUTO)
        self.assertTrue(s["auto"])
        self.assertEqual(s["keys"], ["opening", "ask-1", "hold-2", "close"])
        self.assertEqual(s["send"], {"ask-1": "[data-testid=\"composer-send\"]"}, "a hold is the presenter's, never pressed by the tool")
        self.assertEqual(s["slides"]["What decided it"], "close")
        self.assertNotIn(None, s["slides"])

    def test_empty(self):
        self.assertEqual(normalise(None)["keys"], [])

    def test_a_lab_without_api_story_fails_with_a_clear_message(self):
        for result, why in (({"status": 404, "text": "Cannot GET /api/story"}, "404"), ({"status": 200, "text": "<!doctype html><html>"}, "not JSON"),
                            ({"status": 0, "text": "TypeError: Failed to fetch"}, "could not be fetched"), (None, "could not be fetched")):
            with self.assertRaises(StoryApiError) as e:
                load(result)
            self.assertIn("/api/story", str(e.exception)); self.assertIn(why, str(e.exception))
        self.assertTrue(load({"status": 200, "text": '{"format": "auto-story/1", "script": []}'})["auto"])


if __name__ == "__main__":
    unittest.main()
