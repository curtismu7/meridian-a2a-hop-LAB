// proof.js: the checks and counts the take runs before drawing a comparison, a basis chip or the proof counter. node --test shared/story/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { compareCheck, compareDiff, basisCheck, proofCounts, proofCells } from './proof.js';

const ok = { id: 'hop-3', outcome: 'allowed', tool: 'book_flight', amount: '$412', key: 'lab-airline-key', status: '200' };
const no = { id: 'hop-4', outcome: 'refused', tool: 'book_flight', amount: '$164,800', key: 'lab-airline-key', status: '403', decision: 'per-key budget cap' };

test('compareCheck: allowed on the left and refused on the right pass; anything else is a problem', () => {
  assert.deepEqual(compareCheck(ok, no), []);
  assert.match(compareCheck(null, no).join(), /left call is missing/);
  assert.match(compareCheck(ok, undefined).join(), /right call is missing/);
  assert.match(compareCheck(no, ok).join(), /left call must be an allowed.*"refused"/);
  assert.match(compareCheck(ok, { ...ok, id: 'hop-9' }).join(), /right call must be a refused/);
  assert.match(compareCheck(ok, { ...no, id: 'hop-3' }).join(), /same hop/);
  assert.match(compareCheck({ ...ok, id: '' }, no).join(), /no hop id/);
});
test('compareDiff names the one field that differs, counts several, and never claims a field a side lacks', () => {
  assert.deepEqual(compareDiff(ok, no), { fields: ['amount'], text: 'One field differs: amount' });
  assert.equal(compareDiff(ok, { ...no, tool: 'cancel_flight' }).text, '2 fields differ');
  assert.equal(compareDiff(ok, { ...ok, id: 'x' }).text, 'Same request');
  assert.deepEqual(compareDiff(ok, { ...no, amount: undefined }).fields, []);   // a field one side lacks is not "different"
});
test('basisCheck: proven needs a real run and a hop that ran; spec needs a version; simulated and no basis are fine', () => {
  const hops = [{ id: 'hop-4', ran: true }, { id: 'hop-5', ran: false }];
  assert.deepEqual(basisCheck({ basis: { kind: 'proven', source: 'hop-4' } }, { mode: 'real', hops }), []);
  assert.match(basisCheck({ basis: { kind: 'proven', source: 'hop-4' } }, { mode: 'mock', hops }).join(), /Mock run/);
  assert.match(basisCheck({ basis: { kind: 'proven', source: 'hop-9' } }, { mode: 'real', hops }).join(), /"hop-9" is not in this run/);
  assert.match(basisCheck({ basis: { kind: 'proven', source: 'hop-5' } }, { mode: 'real', hops }).join(), /"hop-5" is not in this run/);   // a hop that did not run is not proof
  assert.match(basisCheck({ basis: { kind: 'proven', source: '' } }, { mode: 'real', hops }).join(), /name the hop/);
  assert.deepEqual(basisCheck({ basis: { kind: 'proven', source: 'hop-4, hop-3' } }, { mode: 'real', hops: ['hop-4', 'hop-3'] }), []);
  assert.deepEqual(basisCheck({ basis: { kind: 'spec', source: 'MCP 2025-11-25 §3' } }, {}), []);
  assert.deepEqual(basisCheck({ basis: { kind: 'spec', source: 'RFC 8693' } }, {}), []);
  assert.match(basisCheck({ basis: { kind: 'spec', source: 'MCP spec' } }, {}).join(), /with a version/);
  assert.deepEqual(basisCheck({ basis: { kind: 'simulated', source: null } }, { mode: 'mock' }), []);
  assert.deepEqual(basisCheck({}, {}), []); assert.deepEqual(basisCheck(null, {}), []);
  assert.match(basisCheck({ basis: { kind: 'certain' } }, {}).join(), /not one of/);
});

const H = (id, extra) => ({ id, ran: true, decision: null, origin: 'simulated', ...extra });
test('proofCounts: counts come from the hop list; hops that did not run are counted as not run', () => {
  const hops = [H('1'), H('2'), H('3', { decision: 'allowed' }), H('4', { decision: 'refused' }), H('5', { ran: false })];
  const c = proofCounts(hops, 'mock');
  assert.deepEqual(c, { mode: 'mock', run: 4, notRun: 1, allowed: 1, refused: 1, decided: 2, logged: 0, simulated: 4 });
});
test('proofCounts: "logged" never counts a simulated row, and is 0 in Mock even if a row claims to be logged', () => {
  const hops = [H('1', { origin: 'logged' }), H('2', { origin: 'simulated' }), H('3', { origin: 'reply' })];
  assert.equal(proofCounts(hops, 'real').logged, 1);
  assert.equal(proofCounts(hops, 'mock').logged, 0);
  assert.equal(proofCounts(hops, 'real').simulated, 1);
});
test('proofCounts: what the data cannot support is null, never 0', () => {
  assert.deepEqual(proofCounts(undefined, 'mock'), { mode: 'mock', run: null, notRun: null, allowed: null, refused: null, decided: null, logged: null, simulated: null });
  assert.equal(proofCounts([], 'mock').run, null);
  assert.equal(proofCounts([null], 'mock').run, null);
  const c = proofCounts([{ id: '1', ran: true }, { id: '2', ran: true }], 'real');   // no decision and no origin recorded
  assert.equal(c.run, 2); assert.equal(c.allowed, null); assert.equal(c.refused, null); assert.equal(c.decided, null); assert.equal(c.logged, null); assert.equal(c.simulated, null);
});
test('proofCells: Mock is tagged simulated and has no Logged cell; Real has it; a null count leaves its cell out; there is never a keys-held cell', () => {
  const hops = [H('1', { origin: 'logged' }), H('2', { decision: 'refused' }), H('3', { ran: false })];
  const m = proofCells(proofCounts(hops, 'mock')); assert.equal(m.tag, 'simulated');
  assert.deepEqual(m.cells.map((c) => c.label), ['Hops run', 'Calls decided', 'Allowed', 'Refused']);
  assert.equal(m.cells[0].note, '1 not in this run');
  const r = proofCells(proofCounts(hops, 'real')); assert.equal(r.tag, null);
  assert.deepEqual(r.cells.find((c) => c.label === 'Logged by the product'), { label: 'Logged by the product', value: 1, note: 'of 2' });
  assert.deepEqual(proofCells(proofCounts(undefined, 'mock')).cells, []);
  for (const x of [m, r]) assert.ok(!x.cells.some((c) => /key/i.test(c.label)));
});
