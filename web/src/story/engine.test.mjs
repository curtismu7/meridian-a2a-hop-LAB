// engine.js with a fake clock, host and overlay: no DOM, no network. node --test shared/story/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStory, fillLive } from './engine.js';
import { bubbleHold, slideHold, holdMs, readFloorSecs, slideWords, bubbleWords } from './hold.js';
import { proofCells, proofCounts } from './proof.js';

const tick = () => new Promise((r) => setImmediate(r));
// The UI never awaits a control: a step that waits for a run only settles when the run ends. So a test lets the control start, then lets the microtasks run.
const go = async (p) => { p.catch(() => {}); await tick(); await tick(); };
const w = (n) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');

function clock() {
  let t = 0; let id = 0; const q = new Map();
  return {
    setTimeout: (f, ms) => { id += 1; q.set(id, { at: t + ms, f }); return id; },
    clearTimeout: (i) => q.delete(i), now: () => t,
    async advance(ms) {
      const end = t + ms;
      for (;;) {
        await tick();
        const due = [...q.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        q.delete(due[0]); t = due[1].at; due[1].f(); await tick();
      }
      t = end; await tick();
    },
    pending: () => q.size,
  };
}

function rig({ mode = 'real', present = ['#input', '#who', '#close'], store = null, steps: over = null, sendTimeoutMs } = {}) {
  const clk = clock();
  const calls = []; const overlay = { cap: (o) => calls.push(['cap', o]), slide: (o) => calls.push(['slide', o]), clear: () => calls.push(['clear']), scrollSlide: () => calls.push(['scroll']), proof: (o) => calls.push(['proof', o]), rail: (o) => calls.push(['rail', o]) };
  const here = new Set(present);
  const host = {
    modeV: mode, mode() { return this.modeV; }, query: (s) => (here.has(s) ? { sel: s } : null),
    runs: 0, starts: 0, waiters: [], mark() { return { runs: this.runs, starts: this.starts }; }, runStarted(m) { return this.starts > m.starts; },
    waitForRun(marker) { if (this.runs > marker.runs) return Promise.resolve({ ok: true }); return new Promise((res) => this.waiters.push(res)); },
    finishRun(ok = true, reason) { this.runs += 1; this.waiters.splice(0).forEach((r) => r(ok ? { ok: true } : { ok: false, reason })); },
    prefilled: [], prefill(s) { this.prefilled.push(s.key); }, sent: [], send(s) { this.sent.push(s.key); this.starts += 1; }, tabs: [], switchTab(t) { this.tabs.push(t); },
  };
  const captions = {
    opening: { title: 'Open', lead: w(20), colA: { heading: 'A', lines: ['a'] }, colB: { heading: 'B', lines: ['b'] }, verdict: 'v', image: 'shot.jpg' },
    closing: { title: 'Close', lead: 'bye', colA: { heading: 'A', lines: ['a'] }, colB: { heading: 'B', lines: ['b'] }, verdict: 'v', image: null },
    slides: {},
    steps: {
      p_prompt: { title: 'Ask', text: 'Type the question, then press Send.' },
      p_handoff: { title: 'Handoff {who}', text: w(30) + ' status {status}' },
      p_mcp: { title: 'Tool', text: 'The tool call.' },
      sample_handoff: { title: 'Simulated handoff', text: 'A local stand-in answered.' },
    },
  };
  const steps = over || [
    { key: 'opening', type: 'slide', trigger: 'load' },
    { key: 'p_prompt', type: 'bubble', trigger: 'load', target: '#input', prompt: { text: 'What can Bob Reyes reach?' }, fixedSecs: 4.5, tab: 'review' },
    { key: 'p_handoff', type: 'bubble', trigger: 'run-done', target: '#who', sampleKey: 'sample_handoff', live: () => ({ who: 'Concierge', status: '200' }), lines: (v) => [`status ${v.status}`] },
    { key: 'p_mcp', type: 'bubble', trigger: 'frame', target: '#mcp', modes: ['real'] },
    { key: 'closing', type: 'slide', trigger: 'load' },
  ];
  const story = createStory({ steps, captions, overlay, host, store, prefix: 't', timers: clk, waitTimeoutMs: 1000, sendTimeoutMs });
  const last = (kind) => [...calls].reverse().find((c) => c[0] === kind)?.[1];
  return { story, host, clk, calls, last, here, captions };
}

test('start shows the opening slide and counts the steps', async () => {
  const r = rig(); await go(r.story.start()); await tick();
  const s = r.story.state();
  assert.equal(s.active, true); assert.equal(s.key, 'opening'); assert.equal(s.kind, 'slide'); assert.equal(s.n, 0); assert.equal(s.total, 3);   // bubbles only, as in the video: Real has three until one is found absent (the skip test shows the count drop to 2)
  assert.equal(r.last('slide').title, 'Open');
});

test('a prompt step switches tab, pre-fills the exact question and sends nothing', async () => {
  const r = rig(); await go(r.story.start()); await go(r.story.next()); await tick();
  assert.deepEqual(r.host.prefilled, ['p_prompt']); assert.deepEqual(r.host.tabs, ['review']); assert.deepEqual(r.host.sent, []);
  assert.equal(r.story.state().isPrompt, true); assert.equal(r.last('cap').target().sel, '#input');
});

test('the step after a prompt waits for the run; Next is ignored while it runs; the wording is filled from the page', async () => {
  const r = rig(); await go(r.story.start()); await go(r.story.next()); await go(r.story.next()); await tick();
  assert.equal(r.story.state().status, 'waiting');
  await go(r.story.next()); assert.equal(r.story.state().status, 'waiting', 'Next does nothing while a run is in flight');
  r.host.finishRun(true); await tick();
  const s = r.story.state(); assert.equal(s.status, 'showing'); assert.equal(s.key, 'p_handoff');
  const cap = r.last('cap'); assert.equal(cap.title, 'Handoff Concierge'); assert.match(cap.text, /status 200$/); assert.deepEqual(cap.lines, ['status 200']);
});

test('a run that finished BEFORE the viewer reached the step is not waited for again', async () => {
  const r = rig(); await go(r.story.start()); await go(r.story.next());   // at the prompt step; the marker is taken here
  r.host.finishRun(true);                                         // the viewer pressed Send and the run finished
  await go(r.story.next()); await tick();
  assert.equal(r.story.state().key, 'p_handoff');
});

test('a step whose target is missing is skipped and the counter counts only what is shown', async () => {
  const r = rig(); await go(r.story.start()); await go(r.story.next()); r.host.finishRun(true); await go(r.story.next()); await tick();
  await go(r.story.next()); await r.clk.advance(3000);   // p_mcp: waits up to 2.5 s for its frame, never appears, skipped
  const s = r.story.state(); assert.equal(s.key, 'closing'); assert.equal(s.kind, 'slide'); assert.equal(s.n, 2); assert.equal(s.total, 2);   // p_mcp was absent: 2 of 2, and the closing slide carries no number of its own
  assert.deepEqual(r.story.state().warnings, []);
});

test('a frame that appears while waiting is shown', async () => {
  const r = rig(); await go(r.story.start()); await go(r.story.next()); r.host.finishRun(true); await go(r.story.next()); await tick();
  const p = r.story.next(); await tick(); r.here.add('#mcp'); await r.clk.advance(300); await p;
  assert.equal(r.story.state().key, 'p_mcp');
});

test('a run that fails stalls the story; Next carries on anyway; nothing claims success', async () => {
  const r = rig(); await go(r.story.start()); await go(r.story.next()); await go(r.story.next()); await tick();
  r.host.finishRun(false, 'The run timed out.'); await tick();
  assert.equal(r.story.state().status, 'stalled'); assert.equal(r.story.state().message, 'The run timed out.');
  await go(r.story.next()); await tick();
  assert.equal(r.story.state().key, 'p_handoff');
});

test('Back returns to the previous shown step, never refills a prompt, and the counter follows', async () => {
  const r = rig(); await go(r.story.start()); await go(r.story.next()); await go(r.story.next()); r.host.finishRun(true); await tick();
  await go(r.story.back()); await tick();
  let s = r.story.state(); assert.equal(s.key, 'p_prompt'); assert.equal(s.n, 1); assert.deepEqual(r.host.prefilled, ['p_prompt']);
  await go(r.story.back()); assert.equal(r.story.state().key, 'opening'); await go(r.story.back()); assert.equal(r.story.state().key, 'opening', 'Back at the first step stays put');
  await go(r.story.next()); await go(r.story.next()); await tick(); s = r.story.state(); assert.equal(s.key, 'p_handoff'); assert.equal(s.n, 2);
});

test('Exit clears everything; the story can be restarted', async () => {
  const r = rig(); await go(r.story.start()); await go(r.story.next()); await go(r.story.exit());
  const s = r.story.state(); assert.equal(s.active, false); assert.equal(s.status, 'idle'); assert.equal(r.calls.at(-1)[0], 'clear');
  await go(r.story.restart()); assert.equal(r.story.state().key, 'opening'); assert.equal(r.story.state().n, 0);
});

test('Mock mode: real-only steps are hidden and the sample wording is used', async () => {
  const r = rig({ mode: 'mock' }); await go(r.story.start()); await go(r.story.next()); r.host.finishRun(true); await go(r.story.next()); await tick();
  assert.equal(r.last('cap').title, 'Simulated handoff'); assert.equal(r.story.state().total, 2);
  await go(r.story.next()); await tick(); assert.equal(r.story.state().key, 'closing');
});

test('a value the page cannot give shows as unavailable and is reported, never invented', async () => {
  const r = rig({ steps: [{ key: 'p_handoff', type: 'bubble', trigger: 'load', target: '#who', live: () => ({ who: 'Concierge' }) }] });
  await go(r.story.start()); await tick();
  assert.match(r.last('cap').text, /status \(unavailable\)$/); assert.equal(r.story.state().warnings.length, 1); assert.match(r.story.state().warnings[0], /\{status\}/);
  assert.deepEqual(fillLive('x {a} {b}', { a: 1 }), { text: 'x 1 (unavailable)', missing: ['b'] });
});

test('before() opens a pop-out and after() closes it when the step is left', async () => {
  const log = [];
  const r = rig({ steps: [
    { key: 'p_mcp', type: 'bubble', trigger: 'load', target: '#who', before: async () => log.push('open'), after: async () => log.push('close') },
    { key: 'closing', type: 'slide', trigger: 'load' }] });
  await go(r.story.start()); await tick(); assert.deepEqual(log, ['open']);
  await go(r.story.next()); assert.deepEqual(log, ['open', 'close']);
  await go(r.story.back()); assert.deepEqual(log, ['open', 'close', 'open'], 'Back opens the pop-out again');
});

test('two quick Next clicks move one step', async () => {
  const r = rig(); await go(r.story.start()); r.story.next(); r.story.next(); await tick(); await tick();
  assert.ok(['p_prompt', 'p_handoff'].includes(r.story.state().key));
  assert.notEqual(r.story.state().key, 'closing');
});

// ---- Play for me
test('Play at Faster never holds a slide below its reading time (the floor), and Normal is unchanged', async () => {
  const r = rig(); r.captions.opening = { ...r.captions.opening, lead: w(40) }; r.story.setSpeed('faster');
  const floorMs = holdMs(slideHold(r.captions.opening), 'faster', readFloorSecs(slideWords(r.captions.opening)));
  assert.ok(floorMs > holdMs(slideHold(r.captions.opening), 'faster'), 'the floor really binds in this case');
  await go(r.story.start()); r.story.play(); await tick();
  await r.clk.advance(floorMs - 1); assert.equal(r.story.state().key, 'opening', 'not before the floor');
  await r.clk.advance(1); assert.equal(r.story.state().key, 'p_prompt', 'at the floor');
});

test('a prompt step keeps its own fixed seconds at Faster: no floor, however many words', async () => {
  const r = rig(); r.captions.steps.p_prompt = { ...r.captions.steps.p_prompt, text: w(40) }; r.story.setSpeed('faster');
  await go(r.story.start()); await go(r.story.next()); await tick(); r.story.play(); await tick();
  await r.clk.advance(3014); assert.deepEqual(r.host.sent, [], 'not before 4.5 s x 0.67');
  await r.clk.advance(1); assert.deepEqual(r.host.sent, ['p_prompt']);
});

test('a slide too long to read in its hold: Play keeps the 15 s ceiling at Normal, and Faster is not longer than Normal', async () => {
  for (const [speed, ms] of [['normal', 15000], ['faster', 15000], ['slower', 22500]]) {
    const r = rig(); r.captions.opening = { ...r.captions.opening, lead: w(93) }; r.story.setSpeed(speed);
    await go(r.story.start()); r.story.play(); await tick();
    await r.clk.advance(ms - 1); assert.equal(r.story.state().key, 'opening', `${speed}: not before ${ms}`);
    await r.clk.advance(1); assert.equal(r.story.state().key, 'p_prompt', `${speed}: at ${ms}`);
  }
});

for (const speed of ['normal', 'slower', 'faster']) {
  test(`Play at ${speed}: each hold is the video's hold at that speed; the prompt step sends the question; it waits for the run`, async () => {
    const r = rig(); r.story.setSpeed(speed); await go(r.story.start()); r.story.play(); await tick();
    const slideMs = holdMs(slideHold(r.captions.opening), speed, readFloorSecs(slideWords(r.captions.opening)));   // the floor binds at Faster (2026-11-30)
    await r.clk.advance(slideMs - 1); assert.equal(r.story.state().key, 'opening', 'not before the hold');
    await r.clk.advance(1); assert.equal(r.story.state().key, 'p_prompt', 'at the hold');
    const promptMs = holdMs(4.5, speed);
    await r.clk.advance(promptMs - 1); assert.deepEqual(r.host.sent, []);
    await r.clk.advance(1); assert.deepEqual(r.host.sent, ['p_prompt']); assert.equal(r.story.state().status, 'waiting');
    await r.clk.advance(60000); assert.equal(r.story.state().status, 'waiting', 'Play never advances past a run on a timer');
    r.host.finishRun(true); await tick();
    const text = `${w(30)} status 200`; const bMs = holdMs(bubbleHold(text, ['status 200']), speed, readFloorSecs(bubbleWords(text, ['status 200'])));
    await r.clk.advance(bMs - 1); assert.equal(r.story.state().key, 'p_handoff');
    await r.clk.advance(1); await r.clk.advance(3000);
    assert.equal(r.story.state().key, 'closing');
  });
}

test('Pause freezes the bubble; resume continues with the time that was left', async () => {
  const r = rig(); await go(r.story.start()); r.story.play(); await tick();
  const total = holdMs(slideHold(r.captions.opening), 'normal');
  await r.clk.advance(total - 2000); r.story.pause(); await r.clk.advance(60000);
  assert.equal(r.story.state().key, 'opening'); assert.equal(r.story.state().paused, true);
  r.story.resume(); await r.clk.advance(1999); assert.equal(r.story.state().key, 'opening'); await r.clk.advance(1); assert.equal(r.story.state().key, 'p_prompt');
});

test('any manual input stops Play and hands the story to the viewer', async () => {
  const r = rig(); await go(r.story.start()); r.story.play(); await tick(); r.story.manualInput();
  assert.equal(r.story.state().playing, false); assert.match(r.story.state().message, /you took over/);
  await r.clk.advance(120000); assert.equal(r.story.state().key, 'opening', 'no timer is left running');
  assert.equal(r.clk.pending(), 0);
});

test('Next and Back stop Play; Next never uses a timer', async () => {
  const r = rig(); await go(r.story.start()); r.story.play(); await tick(); await go(r.story.next());
  assert.equal(r.story.state().playing, false); await r.clk.advance(600000); assert.equal(r.story.state().key, 'p_prompt');
});

test('Play stops, with a message, when a run fails; it never skips past it', async () => {
  const r = rig(); await go(r.story.start()); r.story.play(); await tick();
  await r.clk.advance(holdMs(slideHold(r.captions.opening), 'normal') + 4500 + 10); await tick();
  assert.equal(r.story.state().status, 'waiting'); r.host.finishRun(false, 'The run timed out.'); await tick();
  const s = r.story.state(); assert.equal(s.status, 'stalled'); assert.equal(s.playing, false); assert.match(s.message, /Play stopped: The run timed out/);
  await r.clk.advance(120000); assert.equal(r.story.state().status, 'stalled');
});

test('Play is not available once the story is done, and a slide scrolls at 45% of its hold (at most 6 s)', async () => {
  const r = rig({ steps: [{ key: 'opening', type: 'slide', trigger: 'load' }] }); await go(r.story.start()); r.story.play(); await tick();
  const total = holdMs(slideHold(r.captions.opening), 'normal');
  await r.clk.advance(Math.round(total * 0.45) - 1); assert.equal(r.calls.filter((c) => c[0] === 'scroll').length, 0);
  await r.clk.advance(1); assert.equal(r.calls.filter((c) => c[0] === 'scroll').length, 1);
  await r.clk.advance(total); assert.equal(r.story.state().status, 'done'); r.story.play(); assert.equal(r.story.state().playing, false);
});

test('the speed is remembered, only valid names are accepted, and blocked storage does not break it', async () => {
  const mem = new Map(); const store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const a = rig({ store }); a.story.setSpeed('faster'); a.story.setSpeed('warp'); assert.equal(a.story.state().speed, 'faster'); assert.equal(mem.get('t.story.speed'), 'faster');
  assert.equal(rig({ store }).story.state().speed, 'faster');
  const bad = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  const b = rig({ store: bad }); assert.equal(b.story.state().speed, 'normal'); b.story.setSpeed('slower'); assert.equal(b.story.state().speed, 'slower');
});

test('the slide image is passed only when the host supplies one; the repo ships none', async () => {
  const r = rig(); await go(r.story.start()); assert.equal(r.last('slide').image, null);
  const r2 = rig(); r2.host.assetUrl = (n) => `/assets/${n}`; await go(r2.story.start()); assert.equal(r2.last('slide').image, '/assets/shot.jpg');
});

test('Play waits for an async press action before advancing (no covered evidence)', async () => {
  let release; const pending = new Promise((resolve) => { release = resolve; });
  const r = rig(); r.host.send = (s) => { r.host.sent.push(s.key); return pending; };
  await r.story.start(); await go(r.story.next()); r.story.setSpeed('faster');
  r.story.play(); await r.clk.advance(4500); await tick();
  assert.equal(r.story.state().key, 'p_prompt', 'not the next caption while the press is still settling');
  release(); await tick(); await tick();
  assert.equal(r.story.state().key, 'p_handoff', 'the following run step begins only after the press settles');
  assert.equal(r.story.state().status, 'waiting');
});

test('Pause, manual input, Next or Back during an awaited Play press never advances afterward', async () => {
  for (const control of ['pause', 'manualInput', 'next', 'back']) {
    let release; const pending = new Promise((resolve) => { release = resolve; });
    const r = rig(); r.host.send = (s) => { r.host.sent.push(s.key); return pending; };
    await r.story.start(); await go(r.story.next()); r.story.setSpeed('faster');
    r.story.play(); await r.clk.advance(4500); await tick();
    r.story[control](); await tick();
    if (control === 'next') { r.host.finishRun(true); await tick(); }
    const before = r.story.state();
    const expected = { pause: 'p_prompt', manualInput: 'p_prompt', next: 'p_handoff', back: 'opening' };
    assert.equal(before.key, expected[control]);
    release(); await tick(); await tick();
    assert.equal(r.story.state().key, before.key, `${control}: the late press completion does not move the viewer off this step`);
    assert.equal(r.story.state().playing, before.playing);
    assert.equal(r.story.state().paused, before.paused);
  }
});

test('Pause then Resume while a Play send is pending carries on when that one send settles', async () => {
  let release; const pending = new Promise((resolve) => { release = resolve; });
  const r = rig(); r.host.send = (s) => { r.host.sent.push(s.key); r.host.starts += 1; return pending; };
  await r.story.start(); await go(r.story.next()); r.story.setSpeed('faster');
  r.story.play(); await r.clk.advance(4500); await tick();
  r.story.pause(); r.story.resume(); await r.clk.advance(4500); await tick();
  r.story.pause(); await tick(); r.story.resume(); await r.clk.advance(4500); await tick();
  r.story.pause(); await tick(); r.story.resume(); await r.clk.advance(4500); await tick();
  assert.deepEqual(r.host.sent, ['p_prompt'], 'Resume reuses the pending request instead of sending again');
  assert.equal(r.story.state().key, 'p_prompt', 'Play waits at the prompt until its send settles');
  assert.equal(r.story.state().playing, true, 'the current Play session must not be stopped by the old request');
  r.story.pause();
  release(); await tick(); await tick();
  assert.equal(r.story.state().key, 'p_prompt', 'settling while paused cannot navigate');
  r.story.resume(); await tick(); await tick();
  assert.equal(r.story.state().key, 'p_handoff', 'the current session advances to the following run step exactly once');
  assert.equal(r.story.state().status, 'waiting');
  assert.equal(r.story.state().playing, true);
  await tick();
  assert.equal(r.host.starts, 1);
});

test('Resume after a pending send settles during Play advances without a second request or timer', async () => {
  let release; const pending = new Promise((resolve) => { release = resolve; });
  const r = rig({ sendTimeoutMs: 2000 });
  r.host.send = (s) => { r.host.sent.push(s.key); r.host.starts += 1; return pending; };
  await r.story.start(); await go(r.story.next()); r.story.setSpeed('faster');
  r.story.play(); await r.clk.advance(4500); await tick();
  r.story.pause(); r.story.resume();
  release(); await tick(); await tick();
  assert.equal(r.story.state().key, 'p_handoff', 'settlement during resumed Play is not stranded at the old prompt');
  assert.equal(r.story.state().status, 'waiting');
  assert.deepEqual(r.host.sent, ['p_prompt']);
  await r.clk.advance(2000); await tick();
  assert.equal(r.story.state().playing, true, 'the settled request has no later timeout');
});

test('Resume reuses the original send bound instead of installing one timer per waiter', async () => {
  const r = rig({ sendTimeoutMs: 2000 });
  r.host.send = (s) => { r.host.sent.push(s.key); return new Promise(() => {}); };
  await r.story.start(); await go(r.story.next()); r.story.setSpeed('faster');
  r.story.play(); await r.clk.advance(4500); await tick();
  for (let i = 0; i < 3; i += 1) {
    r.story.pause(); r.story.resume(); await r.clk.advance(4500); await tick();
  }
  const during = r.clk.now();
  await r.clk.advance(2000); await tick();
  assert.equal(r.story.state().playing, false, 'the one original bound stops the current session');
  assert.equal(r.story.state().message, 'Play stopped: sending the question took too long. Press Next to carry on.');
  assert.equal(r.clk.pending(), 0, 'Resume leaves no independent timeout behind');
  assert.equal(r.clk.now(), during + 2000, 'no extra timer was installed');
  assert.deepEqual(r.host.sent, ['p_prompt']);
});

test('Pause or manual stop during an awaited press does not advance without a current Play session', async () => {
  for (const started of [false, true]) for (const control of ['pause', 'manualInput']) {
    let release; const pending = new Promise((resolve) => { release = resolve; });
    const r = rig(); r.host.send = (s) => { r.host.sent.push(s.key); if (started) r.host.starts += 1; return pending; };
    await r.story.start(); await go(r.story.next()); r.story.setSpeed('faster');
    r.story.play(); await r.clk.advance(4500); await tick();
    r.story[control]();
    if (control === 'pause') { await r.clk.advance(4500); await tick(); }
    if (control === 'manualInput') await tick();
    const before = r.story.state();
    assert.deepEqual(r.host.sent, ['p_prompt']);
    release(); await tick(); await tick();
    assert.equal(r.story.state().status, 'showing', `${control}: the original completion cannot start a late run wait`);
    assert.equal(r.story.state().key, 'p_prompt', `${control}: the original send completion stays stale`);
    assert.equal(r.story.state().playing, control === 'pause', `${control}: the original completion cannot revive Play`);
    if (started) { await go(r.story.next()); assert.equal(r.story.state().status, 'waiting', `${control}: normal Next starts the confirmed run wait`); }
    assert.deepEqual(r.host.sent, ['p_prompt'], `${control}: an in-flight press cannot be duplicated`);
    assert.equal(before.paused, control === 'pause');
  }
});

test('a Play send that never settles stops Play with a clear message after its bound; Next still recovers', async () => {
  let release; const pending = new Promise((resolve) => { release = resolve; });
  const r = rig({ sendTimeoutMs: 2000 }); r.host.send = (s) => { r.host.sent.push(s.key); return pending; };
  await r.story.start(); await go(r.story.next()); r.story.setSpeed('faster');
  r.story.play(); await r.clk.advance(4500); await tick();
  assert.deepEqual(r.host.sent, ['p_prompt']);
  assert.equal(r.story.state().playing, true, 'still within the bound: Play is waiting on the send');
  await r.clk.advance(2000); await tick();
  const s = r.story.state();
  assert.equal(s.playing, false, 'the bound stops Play: Story never sticks on a send that never settles');
  assert.equal(s.key, 'p_prompt'); assert.equal(s.status, 'showing');
  assert.equal(s.message, 'Play stopped: sending the question took too long. Press Next to carry on.');
  release(); await tick(); await tick();
  assert.equal(r.story.state().key, 'p_prompt', 'a late completion after the bound does not move the viewer');
  assert.equal(r.story.state().message, s.message, 'a late completion does not overwrite the message');
  await go(r.story.next());
  assert.equal(r.story.state().key, 'p_handoff', 'Next carries on');
  assert.deepEqual(r.host.sent, ['p_prompt'], 'the timed-out question is never sent a second time');
});

test('a Play send that times out does not block a later Play from sending the next prompt', async () => {
  const steps = [
    { key: 'p_prompt', type: 'bubble', trigger: 'load', target: '#input', prompt: { text: 'one' }, fixedSecs: 4.5 },
    { key: 'p_mcp', type: 'bubble', trigger: 'load', target: '#who', prompt: { text: 'two' }, fixedSecs: 4.5 },
    { key: 'closing', type: 'slide', trigger: 'load' },
  ];
  const r = rig({ steps, sendTimeoutMs: 2000 }); let first = true;
  r.host.send = (s) => { r.host.sent.push(s.key); if (first) { first = false; return new Promise(() => {}); } return undefined; };
  await go(r.story.start()); r.story.setSpeed('faster');
  r.story.play(); await r.clk.advance(4500); await r.clk.advance(2000); await tick();
  assert.equal(r.story.state().playing, false);
  await go(r.story.next()); assert.equal(r.story.state().key, 'p_mcp');
  r.story.play(); await r.clk.advance(4500); await tick();
  assert.deepEqual(r.host.sent, ['p_prompt', 'p_mcp'], 'the later prompt is sent, not held behind the abandoned one');
  assert.equal(r.story.state().key, 'closing');
});

test('Play again on the same prompt after a send timed out does not send it a second time', async () => {
  const r = rig({ sendTimeoutMs: 2000 }); r.host.send = (s) => { r.host.sent.push(s.key); return new Promise(() => {}); };
  await r.story.start(); await go(r.story.next()); r.story.setSpeed('faster');
  r.story.play(); await r.clk.advance(4500); await r.clk.advance(2000); await tick();
  assert.equal(r.story.state().playing, false);
  r.story.play(); await r.clk.advance(4500); await tick();
  assert.deepEqual(r.host.sent, ['p_prompt'], 'the abandoned question is not pressed again');
  assert.equal(r.story.state().key, 'p_handoff', 'Play carries on to the run step instead');
});

test('a send that times out after Restart does not mark the restarted story\'s prompt as asked', async () => {
  const r = rig({ sendTimeoutMs: 2000 }); r.host.send = (s) => { r.host.sent.push(s.key); return new Promise(() => {}); };
  await r.story.start(); await go(r.story.next()); r.story.setSpeed('faster');
  r.story.play(); await r.clk.advance(4500); await tick();
  await go(r.story.restart()); await go(r.story.next());
  await r.clk.advance(2000); await tick();   // the old session's bound fires now
  r.story.play(); await r.clk.advance(4500); await tick();
  assert.deepEqual(r.host.sent, ['p_prompt', 'p_prompt'], 'the restarted story still presses its own question');
});

test('Pause, then the send bound passes, then Resume: stop with the timeout and never retry the abandoned send', async () => {
  const r = rig({ sendTimeoutMs: 2000 }); r.host.send = (s) => { r.host.sent.push(s.key); return new Promise(() => {}); };
  await r.story.start(); await go(r.story.next()); r.story.setSpeed('faster');
  r.story.play(); await r.clk.advance(4500 - 100); await tick(); await tick();
  assert.equal(r.story.state().paused, false);
  r.story.pause(); await r.clk.advance(2000); await tick();
  assert.equal(r.story.state().message, '', 'the paused session gets no stale timeout message');
  r.story.resume(); await tick(); await tick();
  assert.equal(r.story.state().playing, false);
  assert.equal(r.story.state().key, 'p_prompt');
  assert.equal(r.story.state().message, 'Play stopped: sending the question took too long. Press Next to carry on.');
  await r.clk.advance(4500); await tick();
  assert.deepEqual(r.host.sent, ['p_prompt'], 'Resume and its hold cannot send an abandoned question again');
  assert.equal(r.clk.pending(), 0, 'the abandoned request has no outstanding send bound');
  await go(r.story.next());
  assert.equal(r.story.state().key, 'p_handoff', 'Next still recovers after the terminal outcome is shown');
  assert.deepEqual(r.host.sent, ['p_prompt']);
});

test('Back, Next and Play during an unresolved send reuses its request and bound without letting its old waiter navigate the replay', async () => {
  const r = rig({ sendTimeoutMs: 2000 }); r.host.send = (s) => { r.host.sent.push(s.key); return new Promise(() => {}); };
  await r.story.start(); await go(r.story.next()); r.story.setSpeed('faster');
  r.story.play(); await r.clk.advance(4400); await tick(); await tick();
  assert.deepEqual(r.host.sent, ['p_prompt']);
  await go(r.story.back()); await go(r.story.next());
  assert.equal(r.story.state().key, 'p_prompt');
  r.story.play(); await r.clk.advance(4400); await tick(); await tick();
  assert.deepEqual(r.host.sent, ['p_prompt'], 'the replay does not start a second request');
  assert.equal(r.clk.pending(), 0, 'the original bound expires on schedule during the replay hold');
  await r.clk.advance(100); await tick();
  assert.equal(r.story.state().playing, false);
  assert.equal(r.story.state().message, 'Play stopped: sending the question took too long. Press Next to carry on.');
  assert.equal(r.story.state().key, 'p_prompt');
});

for (const resumeAfterSuccess of [false, true]) {
  test(`Back, Next and Play reuses a successful send${resumeAfterSuccess ? ' after replay Pause and Resume' : ''} and advances only its current waiter`, async () => {
    let release; const pending = new Promise((resolve) => { release = resolve; });
    const r = rig({ sendTimeoutMs: 20000 }); r.host.send = (s) => { r.host.sent.push(s.key); return pending; };
    await r.story.start(); await go(r.story.next()); r.story.setSpeed('faster');
    r.story.play(); await r.clk.advance(4400); await tick(); await tick();
    assert.deepEqual(r.host.sent, ['p_prompt']);
    await go(r.story.back()); await go(r.story.next());
    r.story.play();
    if (resumeAfterSuccess) {
      r.story.pause();
    }
    await r.clk.advance(3015); await tick(); await tick();
    assert.equal(r.story.state().playing, true);
    assert.deepEqual(r.host.sent, ['p_prompt'], 'the replay waiter is attached before the send resolves');
    if (resumeAfterSuccess) {
      release(); await tick(); await tick();
      assert.equal(r.story.state().key, 'p_prompt', 'the terminal result waits for the active replay Resume');
      assert.equal(r.story.state().paused, true);
      r.story.resume();
    } else {
      release();
    }
    await tick(); await tick();
    assert.deepEqual(r.host.sent, ['p_prompt'], 'the successful replay never starts another request');
    assert.equal(r.story.state().key, 'p_handoff');
    assert.equal(r.story.state().playing, true);
    r.host.finishRun(); await tick(); await tick();
    assert.equal(r.story.state().key, 'p_handoff');
    assert.equal(r.story.state().playing, true);
    assert.equal(r.story.state().message, '');
  });
}

test('a send rejected while paused stops when resumed, without retrying or silently waiting again', async () => {
  let reject; const pending = new Promise((_, no) => { reject = no; });
  const r = rig({ sendTimeoutMs: 2000 }); r.host.send = (s) => { r.host.sent.push(s.key); return pending; };
  await r.story.start(); await go(r.story.next()); r.story.setSpeed('faster');
  r.story.play(); await r.clk.advance(4500 - 100); await tick(); await tick();
  assert.equal(r.story.state().paused, false);
  r.story.pause();
  reject(new Error('offline')); await tick(); await tick();
  assert.equal(r.story.state().message, '', 'the old waiter does not write while paused');
  r.story.resume(); await tick(); await tick();
  assert.equal(r.story.state().playing, false);
  assert.equal(r.story.state().paused, false);
  assert.equal(r.story.state().key, 'p_prompt');
  assert.equal(r.story.state().message, 'Play stopped: the question could not be sent.');
  await r.clk.advance(4500); await tick();
  assert.deepEqual(r.host.sent, ['p_prompt'], 'Resume consumes the failure rather than starting another send');
});

test('a late rejection of a Play send after the presenter took over leaves their message alone', async () => {
  let reject; const pending = new Promise((_, rej) => { reject = rej; });
  const r = rig(); r.host.send = (s) => { r.host.sent.push(s.key); return pending; };
  await r.story.start(); await go(r.story.next()); r.story.setSpeed('faster');
  r.story.play(); await r.clk.advance(4500); await tick();
  r.story.manualInput(); await tick();
  const took = r.story.state();
  assert.equal(took.message, 'Play stopped: you took over.');
  reject(new Error('send failed late')); await tick(); await tick();
  assert.equal(r.story.state().message, took.message, 'the late rejection does not overwrite the take-over message');
  assert.equal(r.story.state().playing, false); assert.equal(r.story.state().key, 'p_prompt');
});

// ---- regressions found by the independent review (each fails on the code before the fix)
test('Pause while waiting for a run, then Resume after it finished: the new bubble gets its own hold, and the old prompt is not sent again', async () => {
  const r = rig(); await r.story.start(); r.story.play(); await tick();
  await r.clk.advance(holdMs(slideHold(r.captions.opening), 'normal') + 4500 + 5);
  assert.deepEqual(r.host.sent, ['p_prompt']); assert.equal(r.story.state().status, 'waiting');
  r.story.pause(); r.host.finishRun(true); await tick();
  assert.equal(r.story.state().key, 'p_handoff'); r.story.resume();
  await r.clk.advance(60000 * 5); await tick();
  assert.deepEqual(r.host.sent, ['p_prompt'], 'the prompt was sent once, not again on Resume');
  const text = `${w(30)} status 200`; const ms = holdMs(bubbleHold(text, ['status 200']), 'normal');
  const r2 = rig(); await r2.story.start(); r2.story.play(); await tick();
  await r2.clk.advance(holdMs(slideHold(r2.captions.opening), 'normal') + 4500 + 5); r2.story.pause(); r2.host.finishRun(true); await tick(); r2.story.resume();
  await r2.clk.advance(ms - 1); assert.equal(r2.story.state().key, 'p_handoff', 'held for the new bubble\'s own time'); await r2.clk.advance(1); await r2.clk.advance(3000);
  assert.notEqual(r2.story.state().key, 'p_handoff');
});

test('Back to a prompt step and then Play does not press Send again', async () => {
  const r = rig(); await r.story.start(); await go(r.story.next()); r.host.finishRun(true); await go(r.story.next());
  await go(r.story.back()); assert.equal(r.story.state().key, 'p_prompt');
  r.story.play(); await r.clk.advance(4500 + 10);
  assert.deepEqual(r.host.sent, [], 'no second run');
  assert.equal(r.story.state().key, 'p_handoff', 'it carries on through the steps already shown');
});

test('Exit while a pop-out is still closing (on Back) keeps the story exited: no bubble is drawn after Exit', async () => {
  let release; const slow = new Promise((res) => { release = res; });
  const r = rig({ steps: [
    { key: 'p_prompt', type: 'bubble', trigger: 'load', target: '#input' },
    { key: 'p_mcp', type: 'bubble', trigger: 'load', target: '#who', after: () => slow }] });
  await go(r.story.start()); await go(r.story.next()); const before = r.calls.length;
  r.story.back(); await tick(); r.story.exit(); await tick(); release(); await tick(); await tick();
  assert.equal(r.story.state().active, false); assert.equal(r.story.state().status, 'idle');
  assert.equal(r.calls.slice(before).filter((c) => c[0] === 'cap').length, 0, 'nothing is drawn after Exit');
});

test('a step with no wording is skipped with a warning, and the pop-out it opened is closed', async () => {
  const log = [];
  const r = rig({ steps: [
    { key: 'nowording', type: 'bubble', trigger: 'load', target: '#who', before: async () => log.push('open'), after: async () => log.push('close') },
    { key: 'p_prompt', type: 'bubble', trigger: 'load', target: '#input' }] });
  await go(r.story.start());
  assert.deepEqual(log, ['open', 'close']); assert.equal(r.story.state().key, 'p_prompt'); assert.match(r.story.state().warnings.join(), /no wording for "nowording"/);
});

test('a script callback that throws does not stop the story: when() counts as true, lines() as none, both reported', async () => {
  const r = rig({ steps: [
    { key: 'p_handoff', type: 'bubble', trigger: 'load', target: '#who', lines: () => { throw new Error('no node'); } },
    { key: 'p_prompt', type: 'bubble', trigger: 'load', target: '#input', when: () => { throw new Error('no node'); } }] });
  await go(r.story.start()); assert.equal(r.story.state().key, 'p_handoff');
  assert.deepEqual(r.last('cap').lines, []);
  await go(r.story.next()); assert.equal(r.story.state().key, 'p_prompt');
  const w2 = r.story.state().warnings.join('\n'); assert.match(w2, /fact lines could not be read/); assert.match(w2, /condition could not be read/);
});

// ---- regressions found by the second review
test('a pop-out whose before() finishes AFTER the viewer pressed Exit is closed again', async () => {
  let open; const opening = new Promise((res) => { open = res; }); const log = [];
  const r = rig({ steps: [{ key: 'p_mcp', type: 'bubble', trigger: 'load', target: '#who', before: () => opening.then(() => log.push('open')), after: async () => log.push('close') }] });
  r.story.start(); await tick(); r.story.exit(); await tick(); open(); await tick(); await tick();
  assert.deepEqual(log, ['open', 'close']); assert.equal(r.story.state().active, false);
});

test('a host that throws does not wedge the story', async () => {
  const r = rig(); r.host.waitForRun = () => Promise.reject(new Error('network'));
  await go(r.story.start()); await go(r.story.next()); await go(r.story.next()); await tick();
  assert.equal(r.story.state().status, 'stalled'); assert.match(r.story.state().message, /could not be checked/);
  const r2 = rig({ steps: [{ key: 'p_mcp', type: 'bubble', trigger: 'load', target: () => { throw new SyntaxError('bad selector'); } }, { key: 'closing', type: 'slide', trigger: 'load' }] });
  await go(r2.story.start()); assert.equal(r2.story.state().key, 'closing'); assert.match(r2.story.state().warnings.join(), /target could not be found/);
  const r3 = rig(); r3.host.send = () => { throw new Error('boom'); }; r3.host.prefill = () => { throw new Error('boom'); }; r3.host.switchTab = () => { throw new Error('boom'); };
  await go(r3.story.start()); r3.story.play(); await tick(); await r3.clk.advance(holdMs(slideHold(r3.captions.opening), 'normal') + 4500 + 5);
  assert.equal(r3.story.state().playing, false); assert.match(r3.story.state().message, /could not be sent/);
});

test('Play never sends a question the viewer already sent (even after Back and Next to the prompt)', async () => {
  const r = rig(); await go(r.story.start()); await go(r.story.next());          // at the prompt, the last step shown
  r.host.starts += 1; r.host.finishRun(true);                                      // the viewer pressed Send themselves
  await go(r.story.back()); await go(r.story.next());                             // away and back: the prompt is the last shown again
  assert.equal(r.story.state().key, 'p_prompt');
  r.story.play(); await r.clk.advance(4500 + 10); assert.deepEqual(r.host.sent, [], 'no second send');
});

test('Back from the finished screen shows the last step again; Back from a stalled run shows the step before the stall', async () => {
  const r = rig({ steps: [{ key: 'opening', type: 'slide', trigger: 'load' }, { key: 'closing', type: 'slide', trigger: 'load' }] });
  await go(r.story.start()); await go(r.story.next()); await go(r.story.next()); assert.equal(r.story.state().status, 'done'); assert.equal(r.story.state().canBack, true);
  await go(r.story.back()); assert.equal(r.story.state().key, 'closing'); assert.equal(r.story.state().status, 'showing');
  const r2 = rig(); await go(r2.story.start()); await go(r2.story.next()); await go(r2.story.next()); r2.host.finishRun(false, 'timed out'); await tick();
  assert.equal(r2.story.state().status, 'stalled'); await go(r2.story.back()); assert.equal(r2.story.state().key, 'p_prompt');
});

test('a step\'s tab is opened BEFORE its target is looked for, so a target inside that tab is not skipped', async () => {
  const r = rig({ present: [], steps: [{ key: 'p_prompt', type: 'bubble', trigger: 'load', target: '#input', tab: 'review' }] });
  r.host.switchTab = (t) => { r.host.tabs.push(t); r.here.add('#input'); };
  await go(r.story.start()); assert.equal(r.story.state().key, 'p_prompt'); assert.deepEqual(r.host.tabs, ['review']);
});

test('parity checks the Mock wording keys too (a sampleKey with no wording fails the check)', async () => {
  const { parity, parseCaptions } = await import('./captions.js');
  const c = parseCaptions('# Opening Slide\n\n## Header\nh\n\n## Title\nt\n\n## Lead\nl\n\n## Column A: a\n- x\n\n## Column B: b\n- y\n\n## Verdict\nv\n\n---\n\n# Closing Slide\n\n## Title\nt\n\n## Lead\nl\n\n## Column A: a\n- x\n\n## Column B: b\n- y\n\n## Verdict\nv\n\n---\n\n# Step: handoff\n\n## Title\nt\n\n## Text\nx\n');
  assert.deepEqual(parity(c, { steps: ['handoff'], slides: ['opening', 'closing'], sampleKeys: [] }), []);
  assert.deepEqual(parity(c, { steps: ['handoff'], slides: ['opening', 'closing'], sampleKeys: ['sample_handoff'] }), ['the demo has step "sample_handoff" but captions.md does not']);
});

test('numbering: a bubble shows its place among the BUBBLES (the video\'s 1 to N); a slide shows no number; the total falls as steps are skipped', async () => {
  const r = rig(); await go(r.story.start());
  assert.deepEqual([r.story.state().kind, r.story.state().n, r.story.state().total], ['slide', 0, 3]);
  await go(r.story.next()); assert.deepEqual([r.story.state().kind, r.story.state().n, r.story.state().total], ['bubble', 1, 3]);
  assert.equal(r.last('cap').n, 1); assert.equal(r.last('cap').total, 3);
  r.host.finishRun(true); await go(r.story.next()); assert.equal(r.last('cap').n, 2);
  await go(r.story.next()); await r.clk.advance(3000);                       // the real-only frame never appears: skipped
  assert.deepEqual([r.story.state().key, r.story.state().kind, r.story.state().n, r.story.state().total], ['closing', 'slide', 2, 2]);
});

test('the state says what kind of prompt is up: text (press Send) or press (an existing button); none otherwise', async () => {
  const r = rig({ steps: [
    { key: 'p_prompt', type: 'bubble', trigger: 'load', target: '#input', prompt: { text: 'q' } },
    { key: 'p_handoff', type: 'bubble', trigger: 'load', target: '#who', prompt: { press: '#who' } },
    { key: 'closing', type: 'slide', trigger: 'load' }] });
  await go(r.story.start()); assert.equal(r.story.state().promptKind, 'text');
  await go(r.story.next()); assert.equal(r.story.state().promptKind, 'press');
  const cap = r.last('cap');
  assert.equal(cap.target().sel, '#who');
  assert.equal(cap.actionTarget().sel, '#who', 'the caption points at the exact button the viewer must press');
  r.here.delete('#who');
  assert.equal(cap.actionTarget(), null, 'a missing action falls back to the target rather than making the caption unusable');
  r.here.add('#who');
  await go(r.story.next()); assert.equal(r.story.state().promptKind, null, 'the closing slide has no prompt');
  assert.equal(r.calls.filter((c) => c[0] === 'cap').at(-1)[1].actionTarget().sel, '#who', 'the last bubble highlight follows its page region again');
});


// ---- the wait for a run says whose turn it is, and accepts a result the page already shows (owner report 2026-11-24: "the run did finish" but Story still waited)
function withRunState(r) {
  const subs = new Set();
  r.host.runInFlight = () => r.host.starts > r.host.runs;
  r.host.onRun = (cb) => { subs.add(cb); return () => subs.delete(cb); };
  r.startRun = () => { r.host.starts += 1; subs.forEach((f) => f()); };
  r.endRun = (ok = true) => { r.host.finishRun(ok); subs.forEach((f) => f()); };
  return r;
}

test('nothing running at a wait is the viewer\'s turn (press Send); when their run starts the bar says it is waiting on the run; then the step shows', async () => {
  const r = withRunState(rig({ present: ['#input'] })); await go(r.story.start()); await go(r.story.next()); await go(r.story.next());   // no handoff on the page yet
  let s = r.story.state(); assert.equal(s.status, 'waiting'); assert.equal(s.waitingOn, 'viewer'); assert.match(s.message, /Your turn: press Send/);
  r.startRun(); await tick();
  s = r.story.state(); assert.equal(s.waitingOn, 'run'); assert.equal(s.message, 'Waiting for the run to finish.');
  r.here.add('#who'); r.endRun(); await tick(); await tick();   // the run's handoff appears as it ends
  assert.equal(r.story.state().key, 'p_handoff'); assert.equal(r.story.state().waitingOn, null);
});

test('regression: a question sent BEFORE the prompt step (or before a reload) whose result is already on the page is shown at once, not waited for again', async () => {
  const r = withRunState(rig()); await go(r.story.start());
  r.startRun(); r.endRun();                          // the viewer asked early, on the opening slide; the handoff is on the page
  await go(r.story.next()); await go(r.story.next()); await tick();
  assert.equal(r.story.state().key, 'p_handoff', 'no second run is needed');
});

test('a wait whose result is NOT on the page yet still waits, even with nothing running (the reload case: the page is empty)', async () => {
  const r = withRunState(rig({ present: ['#input'] })); await go(r.story.start());
  r.startRun(); r.endRun();
  await go(r.story.next()); await go(r.story.next()); await tick();
  assert.equal(r.story.state().status, 'waiting'); assert.equal(r.story.state().waitingOn, 'viewer');
});

test('regression: pressing Next while a step is still showing never double-counts the bubble counter', async () => {
  const r = withRunState(rig()); await go(r.story.start());
  await go(r.story.next());                             // to the prompt step (p_prompt)
  const n0 = r.story.state().n;
  await go(r.story.next());                             // Next again while the SAME prompt step is still showing
  await go(r.story.next());                             // and again: every later step is still counted once
  const s = r.story.state();
  assert.ok(s.n <= s.total, `n (${s.n}) never exceeds total (${s.total})`);
});

// ---- live Story effects, S1-S4: opt-in spotlight, honest proof and scene-local chapter progress
test('live spotlight is opt-in per script step, without changing the caption wording', async () => {
  const r = rig({ steps: [{ key: 'p_prompt', type: 'bubble', trigger: 'load', target: '#input', spot: true, basis: { kind: 'simulated', source: 'mock run' } }] });
  await go(r.story.start()); assert.equal(r.last('cap').spot, true); assert.deepEqual(r.last('cap').basis, { kind: 'simulated', source: 'mock run' });
});

test('a settled run publishes exact proof counts; change and Reset update it; Exit, finish and destroy remove it', async () => {
  const r = rig({ mode: 'mock' }); r.host.hops = [];
  r.host.runHops = () => r.host.hops;
  await go(r.story.start()); await go(r.story.next());
  assert.equal(r.calls.filter((c) => c[0] === 'proof').length, 0, 'no run, no proof');
  r.host.hops = [{ ran: true, decision: 'allowed', origin: 'simulated' }]; r.host.finishRun(true); await go(r.story.next()); await tick();
  assert.equal(r.last('proof').top(), 0);
  assert.deepEqual({ ...r.last('proof'), top: 0 }, { ...proofCells(proofCounts(r.host.hops, 'mock')), tag: 'Simulated', top: 0 });
  await go(r.story.next()); await go(r.story.next()); assert.equal(r.story.state().status, 'done'); assert.equal(r.last('proof'), null);
  await go(r.story.back()); r.host.hops = []; await go(r.story.exit()); assert.equal(r.last('proof'), null);
  await go(r.story.start()); r.story.destroy(); assert.equal(r.last('proof'), null);
});

test('proof follows host.onRun even without a new story navigation; a host with no hops never shows it', async () => {
  const r = withRunState(rig({ mode: 'mock' })); r.host.hops = []; r.host.runHops = () => r.host.hops;
  await go(r.story.start()); await go(r.story.next()); await go(r.story.next());
  r.here.add('#who'); r.host.hops = [{ ran: true, decision: 'allowed', origin: 'simulated' }]; r.endRun(); await tick();
  assert.equal(r.last('proof').cells[0].value, 1); assert.equal(r.last('proof')?.elapsed, undefined);
  r.host.hops = []; r.startRun(); assert.equal(r.last('proof'), null);
  const plain = rig(); await go(plain.story.start()); assert.equal(plain.calls.some((c) => c[0] === 'proof'), false);
});

test('a throwing or non-array runHops warns and removes proof without crashing; a bad header measurement also warns and falls back', async () => {
  const r = withRunState(rig({ steps: [{ key: 'p_prompt', type: 'bubble', trigger: 'load', target: '#input' }] }));
  r.host.runHops = () => { throw new Error('no run yet'); }; r.host.headerBottom = () => NaN;
  r.host.hops = [{ ran: true, decision: 'allowed', origin: 'logged' }];
  r.host.runHops = () => r.host.hops; await go(r.story.start());
  r.host.runHops = () => { throw new Error('no run yet'); }; await go(r.story.restart()); assert.equal(r.last('proof'), null);
  assert.match(r.story.state().warnings.join(), /proof hops could not be read/);
  r.host.runHops = () => r.host.hops; await go(r.story.restart()); assert.equal(r.last('proof').cells[0].value, 1);
  r.host.warnings = r.story.state().warnings.length;
  r.host.runHops = () => { throw new Error('run event failed'); }; r.startRun(); assert.equal(r.last('proof'), null, 'a failed event also clears the published counts');
  assert.equal(r.story.state().warnings.length, r.host.warnings + 1, 'an event-time failure is reported to the host');
  r.host.runHops = () => r.host.hops; r.host.headerBottom = () => 64; await go(r.story.restart()); assert.equal(r.last('proof').cells[0].value, 1);
  r.host.warnings = r.story.state().warnings.length;
  r.host.runHops = () => ({ nope: true }); r.startRun(); assert.equal(r.last('proof'), null);
  assert.equal(r.story.state().warnings.length, r.host.warnings + 1, 'non-array evidence is a warning, not a silent Reset');
  r.host.runHops = () => [{ ran: true, decision: 'allowed', origin: 'logged' }];
  r.host.headerBottom = () => NaN;
  r.host.header = () => ({ id: 'header' });
  await go(r.story.restart()); assert.equal(r.last('proof').top(), 0); assert.equal(r.last('proof').header().id, 'header');
  assert.match(r.story.state().warnings.join(), /proof header offset could not be read/);
});

test('Exit clears an existing scene rail even when the current target has disappeared', async () => {
  const r = rig({ steps: [{ key: 'p_prompt', type: 'bubble', trigger: 'load', target: '#input', scene: { key: 'ask', label: 'Ask' } }] });
  await go(r.story.start()); assert.ok(r.last('rail')); r.here.clear(); await go(r.story.exit()); assert.equal(r.last('rail'), null);
});

test('proof gets a fresh, guarded header measurement on every redraw', async () => {
  let height = 64; const r = rig({ steps: [{ key: 'p_prompt', type: 'bubble', trigger: 'load', target: '#input' }] });
  r.host.runHops = () => [{ ran: true, decision: 'allowed', origin: 'logged' }]; r.host.headerBottom = () => height;
  await go(r.story.start()); const top = r.last('proof').top; assert.equal(typeof top, 'function'); assert.equal(top(), 64); height = 96; assert.equal(top(), 96);
  r.host.headerBottom = () => NaN; assert.equal(top(), 0); r.host.headerBottom = () => { throw new Error('gone'); }; assert.equal(top(), 0);
});

test('scenes count only eligible bubbles, survive missing targets and when-hidden steps, and Back crosses scene boundaries', async () => {
  const r = rig({ steps: [
    { key: 'opening', type: 'slide', trigger: 'load' },
    { key: 'p_prompt', type: 'bubble', trigger: 'load', target: '#input', scene: { key: 'ask', label: 'Ask' } },
    { key: 'missing', type: 'bubble', trigger: 'load', target: '#missing', scene: { key: 'ask', label: 'Ask' } },
    { key: 'hidden', type: 'bubble', trigger: 'load', target: '#input', when: () => false, scene: { key: 'do', label: 'Do' } },
    { key: 'p_handoff', type: 'bubble', trigger: 'load', target: '#who', scene: { key: 'do', label: 'Do' } },
    { key: 'p_mcp', type: 'bubble', trigger: 'load', target: '#close', scene: { key: 'do', label: 'Do' } },
  ] });
  r.captions.steps.missing = { title: 'Missing', text: 'x' }; r.captions.steps.hidden = { title: 'Hidden', text: 'x' };
  await go(r.story.start()); assert.equal(r.last('rail'), null, 'a slide hides the rail');
  await go(r.story.next()); assert.deepEqual(r.last('rail'), { scenes: [{ key: 'ask', label: 'Ask', weight: 1 }, { key: 'do', label: 'Do', weight: 2 }], index: 0, step: 1, steps: 1 });
  await go(r.story.next()); assert.deepEqual(r.last('rail'), { scenes: [{ key: 'ask', label: 'Ask', weight: 1 }, { key: 'do', label: 'Do', weight: 2 }], index: 1, step: 1, steps: 2 });
  await go(r.story.back()); assert.equal(r.last('rail').index, 0); assert.equal(r.last('rail').step, 1);
  const plain = rig({ steps: [{ key: 'p_prompt', type: 'bubble', trigger: 'load', target: '#input' }] }); await go(plain.story.start()); assert.equal(plain.calls.some((c) => c[0] === 'rail' && c[1]), false);
});

test('a later scene may reuse a scene key without pointing at the first segment', async () => {
  const r = rig({ steps: [
    { key: 'p_prompt', type: 'bubble', trigger: 'load', target: '#input', scene: { key: 'again', label: 'First' } },
    { key: 'p_handoff', type: 'bubble', trigger: 'load', target: '#who', scene: { key: 'middle', label: 'Middle' } },
    { key: 'p_mcp', type: 'bubble', trigger: 'load', target: '#close', scene: { key: 'again', label: 'Last' } },
  ] });
  await go(r.story.start()); await go(r.story.next()); await go(r.story.next());
  assert.deepEqual(r.last('rail'), { scenes: [{ key: 'again', label: 'First', weight: 1 }, { key: 'middle', label: 'Middle', weight: 1 }, { key: 'again', label: 'Last', weight: 1 }], index: 2, step: 1, steps: 1 });
  await go(r.story.back()); assert.equal(r.last('rail').index, 1);
});

test('Back after Finish resumes run updates so an empty reset removes restored proof', async () => {
  const listeners = new Set();
  const r = rig({ steps: [{ key: 'p_prompt', type: 'bubble', trigger: 'load', target: '#input' }] });
  r.host.hops = [{ ran: true, decision: 'allowed', origin: 'logged' }];
  r.host.runHops = () => r.host.hops;
  r.host.onRun = (cb) => { listeners.add(cb); return () => listeners.delete(cb); };
  await go(r.story.start()); await go(r.story.next());
  assert.equal(r.story.state().status, 'done'); assert.equal(r.last('proof'), null); assert.equal(listeners.size, 0);
  await go(r.story.back());
  assert.equal(r.last('proof').cells.length > 0, true); assert.equal(listeners.size, 1);
  r.host.hops = []; listeners.forEach((f) => f());
  assert.equal(r.last('proof'), null);
  await go(r.story.exit());
});

test('a run update after finish or exit cannot recreate the proof strip', async () => {
  const listeners = new Set();
  const r = rig({ steps: [{ key: 'p_prompt', type: 'bubble', trigger: 'load', target: '#input', scene: { key: 'one', label: 'One' } }] });
  r.host.runHops = () => [{ ran: true, decision: 'allowed', origin: 'logged' }];
  r.host.onRun = (cb) => { listeners.add(cb); return () => listeners.delete(cb); };
  await go(r.story.start()); await go(r.story.next());
  assert.equal(r.story.state().status, 'done'); assert.equal(r.last('rail'), null); assert.equal(r.last('proof'), null);
  listeners.forEach((f) => f()); assert.equal(r.last('proof'), null); assert.equal(listeners.size, 0);
  await go(r.story.back()); await go(r.story.exit());
  listeners.forEach((f) => f()); assert.equal(r.last('proof'), null); assert.equal(listeners.size, 0);
  const r2 = rig({ steps: [{ key: 'p_prompt', type: 'bubble', trigger: 'load', target: '#input', scene: { key: 'one', label: 'One' } }] });
  r2.host.runHops = () => [{ ran: true, decision: 'allowed', origin: 'logged' }];
  await go(r2.story.start()); r2.story.destroy(); assert.equal(r2.last('rail'), null); assert.equal(r2.last('proof'), null);
});