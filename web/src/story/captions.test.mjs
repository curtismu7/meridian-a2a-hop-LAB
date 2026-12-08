// captions.js: parse the shared wording file and run the parity check. node --test shared/story/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCaptions, parity, CaptionsError } from './captions.js';

const FILE = `<!-- editing notes -->

# Opening Slide

## Header
A2A, and A2A with an AWS agent

## Title
Agents calling agents

## Lead
A2A hands work to another agent.

## Column A: Obvious way
- Each agent holds the other's credentials
- Nothing in the middle decides

## Column B: With a gateway
- Each agent shows its own identity

## Verdict
This is a real run.

---

# Closing Slide

## Title
That is the story

## Lead
Done.

## Column A: Seen
- one

## Column B: Not seen
- two

## Verdict
Bye.

---

# Slide: part2

## Title
Part 2

## Lead
An agent in AWS.

## Column A: Ways
- a

## Column B: Watch
- b

## Verdict
v

## Image
console-app.jpg

## Layout
wide

---

# Step: p1_intro

## Title
Ask the main agent

## Text
Type a question here. It answers {status}.

---

# Step: sample_intro

## Title
Simulated

## Text
This is a local stand-in.
`;

test('parses the opening, closing, slides and steps', () => {
  const c = parseCaptions(FILE);
  assert.equal(c.opening.title, 'Agents calling agents');
  assert.deepEqual(c.opening.colA, { heading: 'Obvious way', lines: ["Each agent holds the other's credentials", 'Nothing in the middle decides'] });
  assert.equal(c.closing.verdict, 'Bye.');
  assert.deepEqual(Object.keys(c.slides), ['part2']);
  assert.equal(c.slides.part2.image, 'console-app.jpg');
  assert.equal(c.slides.part2.wide, true);
  assert.equal(c.opening.image, null);
  assert.equal(c.opening.wide, false);
  assert.deepEqual(c.steps.p1_intro, { title: 'Ask the main agent', text: 'Type a question here. It answers {status}.' });
  assert.deepEqual(Object.keys(c.steps), ['p1_intro', 'sample_intro']);
});

test('a missing piece is an error that names it', () => {
  assert.throws(() => parseCaptions(FILE.replace('# Closing Slide', '# Slide: closing_x')), /no "# Closing Slide"/);
  assert.throws(() => parseCaptions(FILE.replace('## Text\nThis is a local stand-in.', '')), /step "sample_intro" needs both/);
  assert.throws(() => parseCaptions(FILE.replace('## Verdict\nv\n', '')), /Slide "part2" is missing a "## Verdict"/);
  assert.throws(() => parseCaptions(FILE.replace('- b\n', '')), /no "- " bullet lines/);
  assert.throws(() => parseCaptions(FILE + '\n---\n\n# Banner: x\n\n## Title\nt\n'), (e) => e instanceof CaptionsError && /unrecognised section heading/.test(e.message));
});

test('a repeated key is an error, not a silent overwrite', () => {
  assert.throws(() => parseCaptions(FILE + '\n---\n\n# Step: p1_intro\n\n## Title\nt\n\n## Text\nx\n'), /step "p1_intro" appears twice/);
});

test('parity: matching keys give no problems; either side missing a key is reported', () => {
  const c = parseCaptions(FILE);
  const keys = { steps: ['p1_intro', 'sample_intro'], slides: ['opening', 'closing', 'part2'] };
  assert.deepEqual(parity(c, keys), []);
  assert.deepEqual(parity(c, { ...keys, steps: ['p1_intro', 'sample_intro', 'p1_answer'] }), ['the demo has step "p1_answer" but captions.md does not']);
  assert.deepEqual(parity(c, { ...keys, steps: ['p1_intro'] }), ['captions.md has step "sample_intro" but the demo does not']);
  assert.deepEqual(parity(c, { ...keys, steps: ['p1_intro'] }, { allowUnused: ['sample_intro'] }), []);
  assert.deepEqual(parity(c, { ...keys, slides: ['opening', 'closing'] }), ['captions.md has slide "part2" but the demo does not']);
});

test('regression: a file saved with Windows line endings parses the same as one with Unix line endings', () => {
  assert.deepEqual(parseCaptions(FILE.replace(/\n/g, '\r\n')), parseCaptions(FILE));
});

test('regression: a closing --- with no newline after it does not leak into the last section', () => {
  const c = parseCaptions(FILE.trimEnd() + '\n\n---');
  assert.equal(c.steps.sample_intro.text, 'This is a local stand-in.');
  assert.equal(parseCaptions(FILE.trimEnd() + '\n\n---\n').steps.sample_intro.text, 'This is a local stand-in.');
});

test('regression: an empty field does not swallow the next one, and an empty required field is an error', () => {
  const c = parseCaptions(FILE.replace('## Image\nconsole-app.jpg\n\n## Layout\nwide', '## Image\n## Layout\nwide'));
  assert.equal(c.slides.part2.image, null); assert.equal(c.slides.part2.wide, true);
  assert.throws(() => parseCaptions(FILE.replace('## Text\nThis is a local stand-in.', '## Text\n')), /step "sample_intro" needs both/);
  assert.throws(() => parseCaptions(FILE.replace('## Verdict\nBye.', '## Verdict\n')), /Closing Slide is missing a "## Verdict"/);
});

test('rule 29: the Opening Slide carries a Header naming the demo, and a file without one is refused', () => {
  assert.equal(parseCaptions(FILE).opening.header, 'A2A, and A2A with an AWS agent');
  assert.equal(parseCaptions(FILE).slides.part2.header, null);
  assert.throws(() => parseCaptions(FILE.replace('## Header\nA2A, and A2A with an AWS agent\n\n', '')), /Opening Slide needs a "## Header"/);
});


test('a slide with "## Style" receipt carries it; no Style is null; an unknown style is refused', () => {
  const slide = (extra) => `# Opening Slide\n\n## Header\nH\n\n## Title\nT\n\n## Lead\nL\n\n## Column A: A\n- a\n\n## Column B: B\n- b\n\n## Verdict\nV\n${extra}\n\n---\n\n# Closing Slide\n\n## Title\nT\n\n## Lead\nL\n\n## Column A: A\n- a\n\n## Column B: B\n- b\n\n## Verdict\nV\n`;
  assert.equal(parseCaptions(slide('\n## Style\nreceipt')).opening.style, 'receipt');
  assert.equal(parseCaptions(slide('')).opening.style, null);
  assert.throws(() => parseCaptions(slide('\n## Style\nconfetti')), CaptionsError);
});

// ---- compare slides and basis chips (video ideas 4 and 5) ----
const OPEN = '# Opening Slide\n\n## Header\nH\n\n## Title\nT\n\n## Lead\nL\n\n## Column A: A\n- a\n\n## Column B: B\n- b\n\n## Verdict\nV\n';
const CLOSE = '# Closing Slide\n\n## Title\nT\n\n## Lead\nL\n\n## Column A: A\n- a\n\n## Column B: B\n- b\n\n## Verdict\nV\n';
const file = (...sections) => [OPEN, ...sections, CLOSE].join('\n---\n\n');
const cmp = (extra) => `# Slide: cmp\n\n## Title\nSame agent, two calls\n\n## Lead\nSame agent, same gateway\n\n## Verdict\nThe refusal named its reason.\n\n## Style\ncompare\n${extra}`;
const step = (extra) => `# Step: s1\n\n## Title\nT\n\n## Text\nX\n${extra}`;

test('a compare slide needs no columns, carries its two hop ids, and refuses a missing or odd id', () => {
  const c = parseCaptions(file(cmp('\n## Left hop\nhop-3\n\n## Right hop\nhop-4\n'))).slides.cmp;
  assert.equal(c.style, 'compare'); assert.equal(c.leftHop, 'hop-3'); assert.equal(c.rightHop, 'hop-4'); assert.equal(c.colA, null); assert.equal(c.colB, null);
  assert.throws(() => parseCaptions(file(cmp('\n## Left hop\nhop-3\n'))), /Right hop/);
  assert.throws(() => parseCaptions(file(cmp('\n## Right hop\nhop-4\n'))), /Left hop/);
  assert.throws(() => parseCaptions(file(cmp('\n## Left hop\nhop 3\n\n## Right hop\nhop-4\n'))), CaptionsError);   // an id has no spaces
  assert.throws(() => parseCaptions(file(cmp('\n## Left hop\n\n## Right hop\nhop-4\n'))), CaptionsError);
});
test('a slide that is not compare still needs both columns, and ignores a stray hop id', () => {
  assert.throws(() => parseCaptions(file('# Slide: x\n\n## Title\nT\n\n## Lead\nL\n\n## Verdict\nV\n')), /Column A/);
  const s = parseCaptions(file('# Slide: x\n\n## Title\nT\n\n## Lead\nL\n\n## Column A: A\n- a\n\n## Column B: B\n- b\n\n## Verdict\nV\n\n## Left hop\nhop-1\n')).slides.x;
  assert.equal(s.leftHop, undefined); assert.equal(s.style, null);
});
test('a step with no Basis is unchanged (no basis key), and a basis is read with its source', () => {
  const st = parseCaptions(file(step(''))).steps.s1; assert.deepEqual(st, { title: 'T', text: 'X' });
  assert.deepEqual(parseCaptions(file(step('\n## Basis\nProven\n\n## Source\nhop-4'))).steps.s1.basis, { kind: 'proven', source: 'hop-4' });
  assert.deepEqual(parseCaptions(file(step('\n## Basis\nsimulated\n'))).steps.s1.basis, { kind: 'simulated', source: null });
  assert.deepEqual(parseCaptions(file(step('\n## Basis\nspec\n\n## Source\nMCP 2025-11-25 §3'))).steps.s1.basis, { kind: 'spec', source: 'MCP 2025-11-25 §3' });
});
test('a bad basis is refused: unknown kind, proven with no hop, spec with no version, a source with no basis', () => {
  assert.throws(() => parseCaptions(file(step('\n## Basis\nobvious\n'))), /one of/);
  assert.throws(() => parseCaptions(file(step('\n## Basis\nproven\n'))), /hop it rests on/);
  assert.throws(() => parseCaptions(file(step('\n## Basis\nspec\n\n## Source\nMCP spec'))), /with a version/);
  assert.throws(() => parseCaptions(file(step('\n## Basis\nspec\n'))), /with a version/);
  assert.throws(() => parseCaptions(file(step('\n## Source\nhop-4'))), /no "## Basis"/);
});
test('"# Basis: required" refuses an untagged step; without it the file stays lenient; any other setting is refused', () => {
  assert.throws(() => parseCaptions(file('# Basis: required', step(''))), /has no "## Basis"/);
  assert.doesNotThrow(() => parseCaptions(file('# Basis: required', step('\n## Basis\nsimulated\n'))));
  assert.doesNotThrow(() => parseCaptions(file(step(''))));
  assert.throws(() => parseCaptions(file('# Basis: optional', step(''))), /only setting/);
});

test("a Style on a step is refused (it belongs on a slide)", () => {
  assert.throws(() => parseCaptions(FILE + "\n# Step: x\n\n## Title\nT\n\n## Text\nX\n\n## Style\nreceipt\n"), /belongs on a slide/);
});
