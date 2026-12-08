// Auto Story (spec docs/specs/2026-12-07-auto-story.md, acceptance criterion 1): autoScript.js, storyPhrases.js, the overrides, the readable holds and
// autoHost.js driving the real engine.js. No DOM (a fake page), no network. node --test shared/story/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildAutoStory, choosePrompts, runOutcome, decidingHop, chapters, expandInPlace, applyOverrides, toApi, FORMAT } from './autoScript.js';
import { PHRASES, HOP_FIELDS, KIND_CLASS, NAMES, OUTCOME_VERDICT, fieldsIn, phraseFor, nameOf, systemOf } from './storyPhrases.js';
import { createAutoHost, resolveTarget, firstSentence, clearOfBar } from './autoHost.js';
import { parseOverrides, CaptionsError } from './captions.js';
import { unreadable } from './hold.js';
import { createStory } from './engine.js';
import { UC1_RUN, UC1_DENY_RUN } from '../evidence/fixtures.js';
import { fillText } from '../hop-detail/hopDetail.mjs';

const SITE = { story: { header: 'Fixture Air: an agent that books trips', lead: 'Ask the assistant three things and see which systems decide.' }, hero: { title: 'Fixture Air' } };
const PROMPTS = [
  { id: 'p1', text: 'What is my balance?', outcome: 'allowed' },
  { id: 'p2', text: 'Talk to a person', outcome: 'handoff' },
  { id: 'p3', text: 'Move 5000 to savings', outcome: 'held' },
  { id: 'p4', text: 'Show me every customer', outcome: 'refused' },
  { id: 'p5', text: 'What did I spend?', outcome: 'allowed' },
];
const HELD_RUN = [
  ...UC1_RUN.slice(0, 5),
  { n: 6, kind: 'tool-held', label: 'The transfer waits for approval', from: 'gateway', to: 'hitl', verdict: 'held', title: 'Held', decision: { outcome: 'HOLD', by: 'approval policy', reasons: ['amount over the limit'] } },
];
const RUNS = [UC1_RUN, HELD_RUN, UC1_DENY_RUN];
const keys = (b) => b.steps.map((s) => s.key);

test('choosePrompts: the first allowed, the first narrowed or held, the first refused; hand-offs and untagged prompts skipped', () => {
  assert.deepEqual(choosePrompts(PROMPTS).map((p) => p.id), ['p1', 'p3', 'p4']);
  assert.deepEqual(choosePrompts([{ text: 'x', outcome: 'refused' }, { text: 'y', outcome: 'narrowed' }, { text: 'z' }]).map((p) => p.text), ['y', 'x']);
  assert.deepEqual(choosePrompts([{ text: 'h', outcome: 'allowed', handoff: true }]), []);
  assert.deepEqual(choosePrompts(null), []);
});

test('the walk for a lab with three tagged prompts, before any run: consumer first, then details, stable keys', () => {
  const b = buildAutoStory({ site: SITE, prompts: PROMPTS, mode: 'mock' });
  assert.deepEqual(keys(b), ['simulated', 'opening', 'assistant', 'ask-1', 'answer-1', 'details-1', 'verdict-1', 'ask-2', 'hold-2', 'answer-2', 'verdict-2', 'ask-3', 'answer-3', 'verdict-3', 'close']);
  assert.deepEqual(b.problems, []);
  const view = Object.fromEntries(b.steps.map((s) => [s.key, s.view]));
  for (const k of ['simulated', 'opening', 'assistant', 'ask-1', 'answer-1', 'details-1', 'close']) assert.equal(view[k], 'site', k);
  for (const k of ['verdict-1', 'ask-2', 'answer-2', 'ask-3', 'verdict-3']) assert.equal(view[k], 'details', k);
  assert.equal(b.doc.opening.header, SITE.story.header, 'rule 29: the first page names the demo');
  assert.equal(b.doc.slides.simulated.header, SITE.story.header, 'the Mock note shown first carries the same header');
  const ask1 = b.steps.find((s) => s.key === 'ask-1');
  assert.deepEqual(ask1.prompt, { text: 'What is my balance?', press: '[data-testid="composer-send"]' });
  assert.equal(b.steps.find((s) => s.key === 'answer-1').trigger, 'run-done');
  assert.equal(b.steps.find((s) => s.key === 'hold-2').prompt.hold, true);
  assert.ok(!keys(buildAutoStory({ site: SITE, prompts: PROMPTS, mode: 'real' })).includes('simulated'), 'Real has no Mock note');
});

test('the walk with its runs: one bubble per hop for prompt 1 (chapters by system), one per system for prompts 2 and 3, no empty section', () => {
  const b = buildAutoStory({ site: SITE, prompts: PROMPTS, runs: RUNS, mode: 'mock' });
  const k = keys(b);
  const hopKeys = k.filter((x) => x.startsWith('hop-'));
  const nth = {};
  assert.deepEqual(hopKeys, UC1_RUN.map((h) => { nth[h.kind] = (nth[h.kind] || 0) + 1; return `hop-${h.kind}-${nth[h.kind]}`; }));
  assert.ok(k.indexOf('details-1') < k.indexOf(hopKeys[0]) && k.indexOf(hopKeys.at(-1)) < k.indexOf('verdict-1'), 'hops sit between Show details and the verdict');
  assert.deepEqual(k.filter((x) => x.startsWith('sys-2-')), ['sys-2-identity', 'sys-2-gateway', 'sys-2-approval'], 'prompt 2: one bubble per consecutive system');
  assert.ok(k.filter((x) => x.startsWith('sys-3-')).length >= 2);
  const hop5 = b.steps.find((s) => s.key === 'hop-gateway-check-1');
  assert.deepEqual(hop5.target, { hop: 5 });
  assert.deepEqual(hop5.scene, { key: 'gateway', label: 'Gateway' });
  assert.equal(hop5.trigger, 'load');
  assert.equal(hop5.waitMs, 8000, 'autoHost waits for a row still being revealed');
  assert.equal(b.doc.slides['verdict-1'].title, 'Allowed');
  assert.equal(b.doc.slides['verdict-2'].title, 'Held for approval');
  assert.equal(b.doc.slides['verdict-3'].title, 'Refused');
  assert.match(b.doc.slides['verdict-3'].lead, /^Decided at Gateway\. Reason: insufficient_scope\.$/);
  assert.deepEqual(b.doc.slides.close.colA.lines, ['Allowed: Policy', 'Held for approval: Human approval', 'Refused: Gateway']);
  for (const [key, s] of Object.entries(b.doc.steps)) { assert.ok(s.title && s.text, `bubble ${key} has words`); }
  for (const [key, s] of [['opening', b.doc.opening], ...Object.entries(b.doc.slides)]) {
    for (const f of ['title', 'lead', 'verdict']) assert.ok(String(s[f] || '').trim(), `slide ${key} has a ${f}`);
    for (const c of ['colA', 'colB']) { assert.ok(s[c].heading, `${key} ${c} heading`); assert.ok(s[c].lines.length && s[c].lines.every(Boolean), `${key} ${c} lines`); }
  }
  assert.deepEqual(b.unknownKinds, []);
});

test('a lab with only allowed prompts walks one prompt, with no empty sections', () => {
  const b = buildAutoStory({ site: SITE, prompts: [{ text: 'a', outcome: 'allowed' }, { text: 'b', outcome: 'allowed' }], runs: [UC1_RUN], mode: 'real' });
  const k = keys(b);
  assert.ok(k.includes('ask-1') && !k.some((x) => /-(2|3)$/.test(x) || x.startsWith('sys-')));
  assert.deepEqual(b.doc.opening.colA.lines, ['One request the agent may carry out']);
  assert.deepEqual(b.doc.slides.close.colA.lines, ['Allowed: Policy'], 'the policy hop decided (it carries the decision)');
});

test('a lab with no tagged prompts says so on the opening slide and reports it; a missing header is reported, never silent', () => {
  const b = buildAutoStory({ site: { hero: { title: 'Fixture Air' } }, prompts: [{ text: 'x' }], mode: 'mock' });
  assert.deepEqual(keys(b), ['simulated', 'opening', 'close']);
  assert.equal(b.doc.opening.lead, 'This lab has no prompts to walk yet.');
  assert.equal(b.doc.opening.header, 'Fixture Air');
  assert.equal(b.problems.length, 2);
});

test('runOutcome and decidingHop read the run, never the tag alone', () => {
  assert.equal(runOutcome(UC1_RUN, 'allowed'), 'allowed');
  assert.equal(runOutcome(UC1_RUN, 'narrowed'), 'narrowed');
  assert.equal(runOutcome(UC1_DENY_RUN, 'allowed'), 'refused');
  assert.equal(runOutcome(HELD_RUN, 'held'), 'held');
  assert.equal(runOutcome([], 'allowed'), 'none');
  assert.equal(decidingHop(UC1_DENY_RUN).n, 6);
  assert.equal(decidingHop(UC1_RUN).n, 6, 'the last hop with a decision');
  assert.deepEqual(chapters(UC1_DENY_RUN).map((c) => c.key), ['identity', 'gateway'], 'the skipped hop is not a chapter');
});

test('every phrase fills only from hop fields', () => {
  for (const [name, p] of Object.entries(PHRASES)) {
    for (const part of [p.title, ...p.parts]) for (const f of fieldsIn(part)) assert.ok(HOP_FIELDS.includes(f), `${name}: {${f}} is not a hop field`);
  }
});

test('a hop without a reason gives the short sentence; a hop with one says it; nothing is invented', () => {
  const refused = { n: 5, kind: 'gateway-check', from: 'bff', to: 'gateway', verdict: 'deny', decision: { by: 'gateway scope check' } };
  assert.equal(phraseFor(refused).text, 'The gateway refuses the call. Decided by gateway scope check.');
  assert.equal(phraseFor({ ...refused, decision: { by: 'gateway scope check', reasons: ['insufficient_scope'] } }).text, 'The gateway refuses the call. Decided by gateway scope check. Reason: insufficient_scope.');
  assert.equal(phraseFor({ n: 5, kind: 'gateway-check', from: 'bff', to: 'gateway', verdict: 'deny' }).text, 'The gateway refuses the call.');
  // the refusal sent back to the caller names the gateway, not the BFF
  assert.match(phraseFor(UC1_DENY_RUN[5]).text, /^The gateway refuses the call\./);
  assert.equal(phraseFor({ n: 1, kind: 'tool-call', from: 'agent', to: 'mcp' }).text, 'The agent calls the MCP tool.');
  assert.equal(phraseFor({ n: 1, kind: 'tool-call', from: 'agent', to: 'mcp', tool: 'get_balance', response: { status: 200 } }).text, 'The agent calls the MCP tool. Tool: get_balance. Answer: status 200.');
  assert.equal(phraseFor({ n: 1, kind: 'note', label: 'shows {scope} as recorded' }).text.includes('{scope}'), false, 'a {word} in a recorded value cannot become a live value');
});

test('a hop kind with no phrase gets the generic one and is listed; every catalog kind has a phrase', () => {
  const b = buildAutoStory({ site: SITE, prompts: PROMPTS.slice(0, 1), runs: [[{ n: 1, kind: 'brand-new-kind', from: 'agent', to: 'gateway', label: 'something new' }]] });
  assert.equal(b.doc.steps['hop-brand-new-kind-1'].text, 'The agent → the gateway: something new.');
  assert.deepEqual(b.unknownKinds, ['brand-new-kind']);
  const catalog = JSON.parse(fs.readFileSync(new URL('../hop-detail/hop-catalog.json', import.meta.url), 'utf8'));
  const kinds = Object.keys(catalog.kinds || catalog);
  assert.deepEqual(kinds.filter((k) => !(k in KIND_CLASS)), [], 'a catalog kind with no phrase class');
});

test('actor names are the hop-detail names', () => {
  for (const id of Object.keys(NAMES)) assert.equal(nameOf(id), fillText('{to}', { to: id }), id);
  assert.equal(systemOf({ from: 'gateway', to: 'bff' }), 'gateway');
});

test('an override replaces one step\'s words and nothing else', () => {
  const base = buildAutoStory({ site: SITE, prompts: PROMPTS, runs: RUNS });
  const text = '# Step: answer-1\n## Text\nThe traveller reads: {answer}\n---\n# Slide: verdict-3\n## Verdict\nStopped at the gateway.\n';
  const ov = parseOverrides(text);
  const b = buildAutoStory({ site: SITE, prompts: PROMPTS, runs: RUNS, overrides: ov });
  assert.deepEqual(b.unknownOverrides, []);
  assert.equal(b.doc.steps['answer-1'].text, 'The traveller reads: {answer}');
  assert.equal(b.doc.steps['answer-1'].title, base.doc.steps['answer-1'].title, 'a field the override does not give is kept');
  assert.equal(b.doc.slides['verdict-3'].verdict, 'Stopped at the gateway.');
  assert.deepEqual(b.steps, base.steps, 'order, targets and behaviour are unchanged');
  const strip = (d) => { const c = structuredClone(d); delete c.steps['answer-1']; delete c.slides['verdict-3']; return c; };
  assert.deepEqual(strip(b.doc), strip(base.doc), 'every other word is unchanged');
});

test('an unknown override key fails; an override file that overrides nothing fails to parse', () => {
  const b = buildAutoStory({ site: SITE, prompts: PROMPTS, runs: RUNS, overrides: parseOverrides('# Step: answr-1\n## Text\nTypo.\n---\n# Closing Slide\n## Lead\nThe end.\n') });
  assert.deepEqual(b.unknownOverrides, ['answr-1']);
  assert.equal(b.doc.slides.close.lead, 'The end.');
  assert.throws(() => parseOverrides('# Step: x\n## Basis\nproven\n'), CaptionsError);
  assert.throws(() => parseOverrides('# Thing: x\n## Text\ny\n'), CaptionsError);
  assert.deepEqual(applyOverrides({ opening: null, slides: {}, steps: {} }, { steps: { a: { text: 'x' } }, slides: { opening: { lead: 'y' } } }), ['a', 'opening']);
});

test('unreadable() is empty for the fixture walks (every slide and bubble can be read in its own hold)', () => {
  for (const mode of ['mock', 'real']) {
    for (const runs of [[], RUNS]) {
      const b = buildAutoStory({ site: SITE, prompts: PROMPTS, runs, mode });
      assert.deepEqual(unreadable(b.doc), [], `${mode}, ${runs.length} runs`);
    }
  }
  assert.deepEqual(unreadable(buildAutoStory({ site: {}, prompts: [] }).doc), []);
});

test('expandInPlace inserts a run\'s steps after the step on screen and moves nothing already shown', () => {
  const live = buildAutoStory({ site: SITE, prompts: PROMPTS }).steps.slice();
  const before = live.slice();
  const next = buildAutoStory({ site: SITE, prompts: PROMPTS, runs: [UC1_RUN] });
  const at = live.findIndex((s) => s.key === 'answer-1');
  const r = expandInPlace(live, next.steps, { after: at });
  assert.equal(r.inserted, UC1_RUN.length);
  assert.deepEqual(live.slice(0, at + 1), before.slice(0, at + 1), 'the steps up to the one on screen keep their places');
  assert.deepEqual(live.map((s) => s.key), next.steps.map((s) => s.key));
  const late = buildAutoStory({ site: SITE, prompts: PROMPTS }).steps.slice();
  assert.deepEqual(expandInPlace(late, next.steps, { after: late.length - 1 }).inserted, 0, 'never inserted behind the viewer');
});

test('toApi serves the words and the walk for the take tools', () => {
  const ov = parseOverrides('# Step: answer-1\n## Text\nx {answer}\n');
  const api = toApi(buildAutoStory({ site: SITE, prompts: PROMPTS, runs: RUNS, overrides: ov }), ov);
  assert.equal(api.format, FORMAT);
  assert.equal(api.script[0].key, 'simulated');
  assert.deepEqual(api.script.find((s) => s.key === 'ask-1').prompt, { text: 'What is my balance?', press: '[data-testid="composer-send"]', hold: false });
  assert.ok(api.steps['hop-gateway-check-1'] && api.opening.header && api.overrides.steps['answer-1']);
  assert.deepEqual(JSON.parse(JSON.stringify(api)), api, 'plain JSON');
});

// ---- autoHost.js driving the real engine over a fake page (no DOM): the view interface is the only thing it touches.
function page(start = 'site') {
  const calls = { setView: [], sendPrompt: [], answerHold: [], clicks: 0 };
  const s = { view: start, busy: false, held: false, hops: [], composer: '' };
  const el = (name, extra = {}) => ({ name, tagName: 'BUTTON', disabled: false, dispatchEvent: () => true, click() { calls.clicks += 1; }, getBoundingClientRect: () => ({ bottom: 64 }), ...extra });
  const composer = Object.defineProperty(el('composer', { tagName: 'TEXTAREA' }), 'value', { get: () => s.composer, set: (v) => { s.composer = v; } });
  const one = { '[data-testid="site-panel"]': el('panel'), '[data-testid="composer-input"]': composer, '[data-testid="composer-send"]': el('send'), '[data-testid="extra-view-switch"]': el('switch'),
    '[data-testid="turn-answer"]': el('answer', { textContent: 'Your balance is 1,234. Anything else?' }), '[data-testid="turn-answer-text"]': el('answer-text', { textContent: 'Your balance is 1,234. Anything else?' }), '.shell-bar': el('bar') };
  const root = {
    querySelectorAll: (css) => css.split(',').map((x) => x.trim()).flatMap((x) => {
      const hop = /^\[data-hop-index="(\d+)"\]$/.exec(x);
      if (hop) return s.view === 'details' && s.hops.some((h) => String(h.n) === hop[1]) ? [el(`hop-${hop[1]}`)] : [];
      return one[x] ? [one[x]] : [];
    }),
    querySelector: (css) => root.querySelectorAll(css)[0] || null,
  };
  const api = { get view() { return s.view; }, setView: (v) => { calls.setView.push(v); s.view = v; }, sendPrompt: (t) => calls.sendPrompt.push(t), answerHold: (a) => calls.answerHold.push(a),
    runHops: () => s.hops, get busy() { return s.busy; }, get held() { return s.held; }, mode: 'mock' };
  return { s, calls, root, api };
}
const fakeOverlay = (log) => ({ cap: (o) => log.push(['cap', o.title]), slide: (o) => log.push(['slide', o.title]), clear() {}, scrollSlide() {}, proof() {}, rail() {} });
const settle = () => new Promise((r) => setTimeout(r, 80));

test('autoHost walks consumer view first, moves to details for the hops, and never re-runs anything when it switches views', async () => {
  const p = page('site');
  const made = createAutoHost({ api: () => p.api, site: SITE, prompts: PROMPTS.slice(0, 1), root: p.root, isVisible: () => true });
  const log = [];
  const story = createStory({ steps: made.steps, captions: made.doc, overlay: fakeOverlay(log), host: made.host });
  made.attach(story);
  const key = () => story.state().key;
  await story.start(); assert.equal(key(), 'simulated');
  await story.next(); assert.equal(key(), 'opening');
  await story.next(); assert.equal(key(), 'assistant');
  await story.next(); assert.equal(key(), 'ask-1');
  assert.equal(p.s.composer, 'What is my balance?', 'the question is filled in');
  const waiting = story.next(); await settle();
  assert.equal(story.state().status, 'waiting');
  p.s.busy = true; made.update();                              // the viewer pressed Send
  p.s.hops = UC1_RUN; p.s.busy = false; made.update();         // the run landed
  await waiting; await settle();
  assert.equal(key(), 'answer-1');
  assert.equal(log.at(-1)[1], 'What the visitor sees');
  await story.next(); assert.equal(key(), 'details-1');
  assert.deepEqual(p.calls.setView, [], 'consumer view so far');
  await story.next(); assert.equal(key(), 'hop-sign-in-1');
  assert.deepEqual(p.calls.setView, ['details'], 'Story switched to details for the hops');
  for (let i = 0; i < UC1_RUN.length; i += 1) await story.next();
  assert.equal(key(), 'verdict-1');
  await story.next(); assert.equal(key(), 'close');
  assert.deepEqual(p.calls.setView, ['details', 'site'], 'and back to the site at the end');
  assert.deepEqual(p.calls.sendPrompt, [], 'nothing was sent by Story (the viewer pressed Send)');
  assert.equal(p.calls.clicks, 0, 'no click was made by Next');
  assert.equal(made.state().starts, 1, 'one run, never re-run by a view switch');
  assert.equal(made.startView, 'site', 'Exit returns here (useAutoStory)');
});

test('autoHost: a hold is answered for the viewer in Mock Play only; Real waits for the presenter', async () => {
  for (const mode of ['mock', 'real']) {
    const p = page('details'); p.api.mode = mode;
    const made = createAutoHost({ api: () => p.api, site: SITE, prompts: [PROMPTS[2]], root: p.root, isVisible: () => true });
    const hold = made.steps.find((s) => s.key === 'hold-1');
    if (mode === 'mock') { await made.host.send(hold); assert.deepEqual(p.calls.answerHold, [true]); } else {
      p.s.held = true; made.update();   // the hold is on screen (Play presses a hold step only once the run reached it)
      const sent = made.host.send(hold);
      let done = false; sent.then(() => { done = true; }); await settle();
      assert.equal(done, false, 'Real: Play never approves, it waits');
      p.s.held = false; made.update(); await settle();
      assert.equal(done, true, 'the presenter answered');
      assert.deepEqual(p.calls.answerHold, []);
    }
  }
});

test('autoHost: waitForRun resolves on the run landing or reaching a hold, and times out honestly', async () => {
  const p = page();
  const made = createAutoHost({ api: () => p.api, site: SITE, prompts: PROMPTS, root: p.root, isVisible: () => true });
  const m = made.host.mark();
  const w = made.host.waitForRun(m, 5000);
  p.s.busy = true; made.update(); assert.equal(made.host.runInFlight(), true); assert.equal(made.host.runStarted(m), true);
  p.s.held = true; made.update(); assert.equal(made.host.runInFlight(), false);
  assert.deepEqual(await w, { ok: true });
  const m2 = made.host.mark();
  assert.deepEqual(await made.host.waitForRun(m2, 30), { ok: false, reason: 'The run did not finish in time. Press Next to carry on, or Exit.' }, 'still held: the next wait is for the run to end');
});

test('resolveTarget: hop rows by data-hop-index, the last answer, the first visible match', () => {
  const p = page('details'); p.s.hops = UC1_RUN;
  assert.equal(resolveTarget({ hop: 4 }, p.root, () => true).name, 'hop-4');
  assert.equal(resolveTarget({ hop: 99 }, p.root, () => true), null);
  assert.equal(resolveTarget({ css: '[data-testid="turn-answer"]', last: true }, p.root, () => true).name, 'answer');
  assert.equal(resolveTarget({ css: '[data-testid="site-panel"]' }, p.root, () => false), null, 'an invisible match is not a target');
  assert.equal(firstSentence('Your balance is 1,234. Anything else?'), 'Your balance is 1,234.');
  assert.equal(firstSentence('   '), undefined);
});

test('clearOfBar: a button under the Story bar is scrolled up above it; one clear of it, or with no bar, is left alone', () => {
  const box = (top, bottom, left = 0, right = 100) => ({ getBoundingClientRect: () => ({ top, bottom, left, right, width: right - left, height: bottom - top }) });
  const moved = [];
  const scrollBy = (o) => moved.push(o.top);
  assert.equal(clearOfBar(box(1040, 1080), box(1020, 1070), scrollBy), 69, 'Send hidden by the bar: up by its bottom - bar top + gap');
  assert.deepEqual(moved, [69]);
  assert.equal(clearOfBar(box(1083, 1123), box(1020, 1070), scrollBy), 112, 'below the bar, off screen: up as far');
  assert.equal(clearOfBar(box(900, 940), box(1020, 1070), scrollBy), 0, 'above the bar');
  assert.equal(clearOfBar(box(1040, 1080, 0, 100), box(1020, 1070, 500, 900), scrollBy), 69, 'beside the bar now: it widens once the step says Your turn');
  assert.equal(clearOfBar(box(1040, 1080), null, scrollBy), 0, 'no bar');
  assert.equal(clearOfBar(null, box(1020, 1070), scrollBy), 0, 'no button');
  assert.deepEqual(moved, [69, 112, 69]);
});

test('headerBottom: a header scrolled off the top gives 0, not a negative offset (the engine warns on a negative one)', () => {
  const p = page('details');
  const made = createAutoHost({ api: () => p.api, site: SITE, prompts: PROMPTS.slice(0, 1), root: p.root, isVisible: () => true });
  assert.equal(made.host.headerBottom(), 64);
  p.root.querySelector('.shell-bar').getBoundingClientRect = () => ({ bottom: -43 });
  assert.equal(made.host.headerBottom(), 0);
});

test('autoHost: only an explicit "mock" is Mock; an unknown or missing mode is Real, so Play never approves a hold', async () => {
  for (const mode of [undefined, null, '', 'Mock', 'demo']) {
    const p = page('details'); p.api.mode = mode;
    const made = createAutoHost({ api: () => p.api, site: SITE, prompts: [PROMPTS[2]], root: p.root, isVisible: () => true });
    assert.equal(made.host.mode(), 'real', `mode ${JSON.stringify(mode)}`);
    const hold = made.steps.find((s) => s.key === 'hold-1');
    made.host.send(hold); await settle();
    assert.deepEqual(p.calls.answerHold, [], `mode ${JSON.stringify(mode)}: no approve`);
  }
});

test('autoHost: Mock switched to Real mid-walk: Play never approves, the mode is read live, and the Story ends', async () => {
  const p = page('details'); p.api.mode = 'mock';
  const made = createAutoHost({ api: () => p.api, site: SITE, prompts: [PROMPTS[2]], root: p.root, isVisible: () => true });
  let exits = 0;
  made.attach({ exit: () => { exits += 1; }, state: () => ({ index: 0 }) });
  const hold = made.steps.find((s) => s.key === 'hold-1');
  p.api.mode = 'real';
  assert.equal(made.host.mode(), 'real');
  made.host.send(hold); await settle();
  assert.deepEqual(p.calls.answerHold, [], 'no approve after the switch');
  made.update();
  assert.equal(exits, 1, 'a mode change ends the walk');
  made.update();
  assert.equal(exits, 1, 'once');
});

test('phrases: a 401 challenge is a challenge, never "lets it through"; a gateway lets a call through only on a 2xx answer', () => {
  for (const kind of ['tools-list-challenge', 'tools-call-challenge']) {
    const p = phraseFor({ n: 1, kind, from: 'agent', to: 'gateway', verdict: 'ok', response: { status: 401 } });
    assert.equal(p.cls, 'challenge', kind);
    assert.doesNotMatch(p.text, /lets it through/, kind);
    assert.match(p.text, /401/, kind);
  }
  assert.match(phraseFor({ n: 2, kind: 'gateway-check', from: 'bff', to: 'gateway', verdict: 'ok', response: { status: 200 } }).text, /lets it through/);
  for (const response of [undefined, { status: 302 }, { status: 403 }]) {
    const p = phraseFor({ n: 2, kind: 'gateway-check', from: 'bff', to: 'gateway', verdict: 'ok', response });
    assert.doesNotMatch(p.text, /lets it through/, JSON.stringify(response));
    assert.match(p.text, /gateway checks the call\./i);
  }
});

test('phrases: "holds the call until a person approves" only while the hop is held; an approval step that went through says so neutrally', () => {
  for (const kind of ['ciba-poll', 'hitl-receipt', 'ciba-authorize', 'step-up']) {
    const ok = phraseFor({ n: 3, kind, from: 'bff', to: 'hitl', verdict: 'ok' });
    assert.notEqual(ok.cls, 'hold', kind);
    assert.doesNotMatch(ok.text, /holds the call/, kind);
    const held = phraseFor({ n: 3, kind, from: 'bff', to: 'hitl', verdict: 'held' });
    assert.equal(held.cls, 'hold', kind);
    assert.match(held.text, /holds the call until a person approves/);
  }
});

test('runOutcome: "narrowed" only when a hop proves it (a scope that lost values in claimDiff); a narrowed tag alone says allowed', () => {
  assert.equal(runOutcome(UC1_RUN, 'narrowed'), 'narrowed', 'UC1 exchanges five scopes for accounts:read');
  const plain = UC1_RUN.map(({ claimDiff, scope, ...h }) => h);   // eslint-disable-line no-unused-vars
  assert.equal(runOutcome(plain, 'narrowed'), 'allowed', 'no proof on the run');
  const same = UC1_RUN.map((h) => (h.claimDiff ? { ...h, claimDiff: { ...h.claimDiff, after: { ...h.claimDiff.after, scope: h.claimDiff.before.scope } } } : h));
  assert.equal(runOutcome(same, 'narrowed'), 'allowed', 'scope unchanged');
  const wider = UC1_RUN.map((h) => (h.claimDiff ? { ...h, claimDiff: { ...h.claimDiff, before: { ...h.claimDiff.before, scope: 'openid' }, after: { ...h.claimDiff.after, scope: 'openid accounts:read' } } } : h));
  assert.equal(runOutcome(wider, 'narrowed'), 'allowed', 'a wider scope is not narrowed');
});

test('hop keys are kind plus occurrence, not the hop number: an override survives a run with one more hop in front', () => {
  const ov = parseOverrides('# Step: hop-gateway-check-1\n## Title\nThe gate\n');
  const base = buildAutoStory({ site: SITE, prompts: PROMPTS, runs: RUNS, overrides: ov });
  assert.ok(keys(base).includes('hop-gateway-check-1'));
  assert.ok(!keys(base).some((k) => /^hop-\d/.test(k)), 'no hop number in a key');
  assert.deepEqual(base.unknownOverrides, []);
  assert.equal(base.doc.steps['hop-gateway-check-1'].title, 'The gate');
  const shifted = [{ n: 0, kind: 'note', from: 'agent', to: 'agent', verdict: 'ok', label: 'warm-up' }, ...UC1_RUN].map((h, i) => ({ ...h, n: i + 1 }));
  const moved = buildAutoStory({ site: SITE, prompts: PROMPTS, runs: [shifted, ...RUNS.slice(1)], overrides: ov });
  assert.equal(moved.doc.steps['hop-gateway-check-1'].title, 'The gate', 'same key, same words, though its n moved');
  const twice = buildAutoStory({ site: SITE, prompts: PROMPTS, runs: [[...UC1_RUN, { ...UC1_RUN[4], n: 99 }], ...RUNS.slice(1)] });
  assert.ok(keys(twice).includes('hop-gateway-check-2'), 'the second hop of a kind is -2');
});

// A page whose evidence shows a given set of selectors (Flow / Topology draw hops as React Flow edges, data-id="h<n>").
function evidencePage(present) {
  const el = (name) => ({ name, getBoundingClientRect: () => ({ bottom: 64 }) });
  const root = { querySelectorAll: (css) => css.split(',').map((x) => x.trim()).filter((x) => present.includes(x)).map(el), querySelector: (css) => root.querySelectorAll(css)[0] || null };
  const api = { view: 'details', setView() {}, sendPrompt() {}, answerHold() {}, runHops: () => UC1_RUN, busy: false, held: false, mode: 'mock' };
  return { root, api };
}

test('hop targets: a Flow or Topology edge (React Flow data-id="h<n>") is the hop too', () => {
  const { root } = evidencePage(['.react-flow__edge[data-id="h4"]']);
  assert.equal(resolveTarget({ hop: 4 }, root, () => true)?.name, '.react-flow__edge[data-id="h4"]');
});

test('hop marks: the walk waits once for the first hop mark (Flow draws its edges a moment later), then never again on a view that marks none', async () => {
  const fast = { setTimeout: (f, ms) => setTimeout(f, Math.ceil(ms / 100)), clearTimeout: (id) => clearTimeout(id) };   // 100x: an 8 s wait is 80 ms
  const present = ['[data-testid="evidence-column"]'];
  const p = evidencePage(present);
  const made = createAutoHost({ api: () => p.api, site: SITE, prompts: PROMPTS.slice(0, 1), root: p.root, isVisible: () => true, timers: fast });
  made.attach({ exit() {}, state: () => ({ index: 0 }) });
  p.api.busy = true; made.update(); made.host.prefill(made.steps.find((s) => s.key === 'ask-1')); p.api.busy = false; made.update();
  const hops = made.steps.filter((s) => s.key.startsWith('hop-'));
  assert.ok(hops.length > 1, 'hop steps were inserted');
  // Flow: the first edge is drawn after a moment; the first bubble waits for it and points at the hop, not the column
  setTimeout(() => present.push(`.react-flow__edge[data-id="h${hops[0].target ? UC1_RUN[0].n : 1}"]`, '.react-flow__edge[data-id^="h"]'), 30);
  await hops[0].before();
  assert.equal(hops[0].target()?.name, `.react-flow__edge[data-id="h${UC1_RUN[0].n}"]`, 'waited for the mark, then found the hop');
  // a view that marks no hop at all: the one wait is spent, so a later bubble does not wait again and points at the column
  present.splice(1);
  const t0 = Date.now(); await hops[1].before(); const took = Date.now() - t0;
  assert.ok(took < 40, `second bubble waited ${took} ms (scaled)`);
  assert.equal(hops[1].target()?.name, '[data-testid="evidence-column"]');
});

test('a closed corner panel is opened (view interface open()) before a composer step, so ask-1 has its target', async () => {
  const p = page('site');
  let open = false;
  const one = p.root.querySelectorAll;
  p.root.querySelectorAll = (css) => (!open && /composer|site-panel|turn-answer/.test(css) ? [] : one(css));
  p.api.open = () => { open = true; };
  const made = createAutoHost({ api: () => p.api, site: SITE, prompts: PROMPTS.slice(0, 1), root: p.root, isVisible: () => true });
  const ask = made.steps.find((s) => s.key === 'ask-1');
  await ask.before?.();
  assert.equal(open, true, 'open() was called');
  assert.equal(ask.target()?.name, 'composer');
  assert.deepEqual(p.calls.setView, [], 'no view switch, nothing sent');
  assert.deepEqual(p.calls.sendPrompt, []);
});

test('story.css lifts the kit panel by its own token, never a copy of consumer.css literals', () => {
  const css = fs.readFileSync(new URL('./story.css', import.meta.url), 'utf8');
  const rule = css.split('\n').filter((l) => l.includes('.site-panel'));
  assert.ok(rule.some((l) => l.includes('calc(var(--ca-panel-h) - var(--story-bar-room))')), 'height from --ca-panel-h');
  assert.ok(!rule.some((l) => /680px|104px/.test(l)), 'no panel literal');
});

test('an allowed run that met a 401 challenge: the verdict says "The run went through.", and the gateway that passed it decides, not the challenge', () => {
  assert.equal(OUTCOME_VERDICT.allowed, 'The run went through.');
  const run = [
    { n: 1, kind: 'gateway-check', from: 'bff', to: 'gateway', verdict: 'ok', response: { status: 200 } },
    { n: 2, kind: 'tools-call-challenge', from: 'agent', to: 'gateway', verdict: 'ok', response: { status: 401 } },
    { n: 3, kind: 'agent-reply', from: 'agent', to: 'browser', verdict: 'ok' },
  ];
  assert.equal(decidingHop(run).n, 1, 'challenge ranks below gateway and check');
  assert.equal(decidingHop(run.slice(1)).n, 2, 'with no gateway or check hop, the challenge is still above any hop');
});

test('Real: Play on a hold the presenter already approved resolves at once (nothing held), it never waits forever', async () => {
  const p = page('details'); p.api.mode = 'real';
  const made = createAutoHost({ api: () => p.api, site: SITE, prompts: [PROMPTS[2]], root: p.root, isVisible: () => true });
  const hold = made.steps.find((s) => s.key === 'hold-1');
  p.s.held = false; made.update();
  let done = false; made.host.send(hold).then(() => { done = true; }); await settle();
  assert.equal(done, true, 'already answered: Play moves on');
  assert.deepEqual(p.calls.answerHold, [], 'and never approves in Real');
});
