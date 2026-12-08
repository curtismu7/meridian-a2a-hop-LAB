// hold.js must equal the video's hold() / hold_slide() EXACTLY at Normal. The expected numbers below were computed by running take.py's own formulas
// (max(5.0, words*0.30+2.2); the slide formula min(10.0, max(6.0, words*0.25+3.0)) had its ceiling raised to 15.0 on 2026-11-30, see docs/specs/2026-11-30-readable-holds.md). node --test shared/story/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { bubbleHold, slideHold, holdMs, speedFactor, words, SPEEDS, slideWords, bubbleWords, readFloorSecs, unreadable, wordsPerMinute, READ_WPM_MAX } from './hold.js';

const w = (n) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');

test('Normal bubble hold equals the video (golden numbers from take.py hold())', () => {
  for (const [n, want] of [[1, 5.0], [9, 5.0], [10, 5.2], [20, 8.2], [33, 12.100000000000001], [60, 20.2]]) assert.equal(bubbleHold(w(n)), want, `${n} words`);
});

test('the video joins the text and the first fact line with NO space, so those two words count as one (kept on purpose)', () => {
  assert.equal(bubbleHold(w(10), ['asks: a b c']), 6.1);
  assert.equal(bubbleHold(w(20), ['one two', 'three']), 8.8);
});

test('a prompt step holds its own fixed seconds (4.5 / 5.0), not the formula', () => {
  assert.equal(bubbleHold(w(60), ['x'], 4.5), 4.5);
  assert.equal(bubbleHold(w(1), [], 5.0), 5.0);
});

test('Normal slide hold: the video formula with the ceiling raised from 10 s to 15 s (2026-11-30)', () => {
  const slide = (n) => ({ lead: w(n), colA: { lines: [] }, colB: { lines: [] }, verdict: 'v' });
  for (const [n, want] of [[1, 6.0], [12, 6.25], [20, 8.25], [40, 13.25], [80, 15.0]]) assert.equal(slideHold(slide(n)), want, `${n} words`);
  assert.equal(slideHold({ lead: 'l a', colA: { lines: ['x y z', 'q'] }, colB: { lines: ['m n'] }, verdict: 'done now' }), 6.0);
});

test('the slide title is not counted', () => {
  const a = { lead: w(20), colA: { lines: [] }, colB: { lines: [] }, verdict: 'v' };
  assert.equal(slideHold({ ...a, title: w(50) }), slideHold(a));
});

test('speeds: normal x1, slower x1.5, faster x0.67; milliseconds are rounded', () => {
  assert.deepEqual({ ...SPEEDS }, { slower: 1.5, normal: 1, faster: 0.67 });
  assert.equal(holdMs(8.2, 'normal'), 8200);
  assert.equal(holdMs(8.2, 'slower'), 12300);
  assert.equal(holdMs(8.2, 'faster'), Math.round(8.2 * 0.67 * 1000));
  assert.equal(speedFactor('nonsense'), 1);
});

test('words() splits on any whitespace like Python split(), and survives null', () => {
  assert.equal(words('  a\tb\n c  '), 3);
  assert.equal(words(null), 0);
});

test('the reading floor: Faster does not go below words x 60 / 220; no floor given is the old behaviour', () => {
  assert.equal(READ_WPM_MAX, 220);
  assert.equal(readFloorSecs(0), 0); assert.equal(readFloorSecs(null), 0);
  assert.equal(holdMs(8.2, 'faster', 7), 7000, 'Faster stops at the floor');
  assert.equal(holdMs(8.2, 'faster'), Math.round(8.2 * 0.67 * 1000));
  assert.equal(holdMs(8.2, 'slower', 9), 12300, 'the floor never changes Slower');
  assert.equal(holdMs(8.2, 'normal', 0), 8200);
  assert.equal(Math.round(readFloorSecs(40) * 1000) / 1000, 10.909);
});

test('unreadable: a 70-word slide is listed, a 40-word slide is not, a fixed-seconds step is skipped', () => {
  const slide = (n) => ({ lead: w(n), colA: { lines: [] }, colB: { lines: [] }, verdict: 'v' });
  const got = unreadable({ opening: slide(70), closing: slide(40), slides: { s40: slide(40), s90: slide(90) }, steps: { fast: { text: w(20) }, prompt: { text: w(200), fixedSecs: 4.5 } } });
  assert.deepEqual(got.map((x) => x.key).sort(), ['opening', 's90']);
  assert.equal(got.find((x) => x.key === 's90').wpm, Math.round(wordsPerMinute(91, 15)));
  assert.deepEqual(unreadable({}), []);
});

test('a step shown at Faster is held at least its reading time even when the formula x 0.67 is shorter', () => {
  const text = w(50);   // 50 words: formula 17.2 s, x0.67 = 11.5 s, floor 13.6 s
  assert.equal(holdMs(bubbleHold(text, []), 'faster', readFloorSecs(50)), Math.round(readFloorSecs(50) * 1000));
});

test('the floor never takes a hold above its own Normal hold: the 15 s slide ceiling stands, and Slower is the plain multiple', () => {
  const slide = (n) => ({ lead: w(n), colA: { lines: [] }, colB: { lines: [] }, verdict: 'v' });
  for (const n of [1, 12, 40, 54, 55, 82, 83, 92, 200]) {
    const secs = slideHold(slide(n)); const floor = readFloorSecs(n + 1);
    assert.equal(holdMs(secs, 'normal', floor), Math.round(secs * 1000), `${n} words, Normal`);
    assert.equal(holdMs(secs, 'slower', floor), Math.round(secs * 1.5 * 1000), `${n} words, Slower`);
    const faster = holdMs(secs, 'faster', floor);
    assert.ok(faster <= Math.round(secs * 1000), `${n} words: Faster is never slower than Normal`);
    assert.equal(faster, Math.round(Math.max(secs * 0.67, Math.min(floor, secs)) * 1000), `${n} words, Faster`);
  }
  assert.equal(holdMs(8.2, 'faster', 9), 8200, 'a floor above the hold stops at the hold');
});

test('unreadable: the boundary is 55 words (readable in 15 s) and 56 (not), for the opening, the closing and a named slide', () => {
  const slide = (n) => ({ lead: w(n) });
  for (const where of ['opening', 'closing']) {
    assert.deepEqual(unreadable({ [where]: slide(55) }), [], `${where} 55`);
    assert.deepEqual(unreadable({ [where]: slide(56) }).map((x) => x.key), [where], `${where} 56`);
  }
  assert.deepEqual(unreadable({ slides: { s: slide(55), t: slide(56) } }).map((x) => x.key), ['t']);
});

test('the word counts are literal: every slide field except the title, and the text of a bubble runs into its first line with no space', () => {
  assert.equal(slideWords({ title: 'not counted at all', lead: 'a b', colA: { lines: ['c', 'd e'] }, colB: { lines: ['f g h'] }, verdict: 'i' }), 9);
  assert.equal(bubbleWords('a b', ['c d', 'e']), 4, '"a bc d e": the text runs into the first line');
  assert.equal(bubbleWords('a b', []), 2);
});

test('unreadable: a slide keyed "opening" or "closing" is checked too; the Opening/Closing slides never overwrite it (2026-12-01 review)', () => {
  const slide = (n) => ({ lead: w(n), colA: { lines: [] }, colB: { lines: [] }, verdict: 'v' });
  const clash = unreadable({ opening: slide(40), closing: slide(40), slides: { opening: slide(90), closing: slide(90) } });
  assert.deepEqual(clash.map((x) => [x.key, x.where]).sort(), [['closing', 'slides'], ['opening', 'slides']], 'the unreadable named slides are not lost');
  const both = unreadable({ opening: slide(90), slides: { opening: slide(90) } });
  assert.deepEqual(both.map((x) => x.where).sort(), ['opening', 'slides'], 'both are listed, told apart by where');
  assert.deepEqual(unreadable({ opening: slide(40), slides: { opening: slide(40) } }), []);
});
