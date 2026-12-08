/*
 * The chat bridge (src/shared/chatbridge.ts): slash commands and chat modes map to session modes and agent
 * instructions, core AI events become chat parts, follow-ups and the Flow model come from the session state, and a
 * changed file's original text is rebuilt from the session's diff.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatRequest, modeOf, translate, toolLabel, followups, flowModel, waitingCount, originalText, CHAT_COMMANDS, watchTurn, seeEvent, turnOver } from '../../src/shared/chatbridge.js';
import { newSession, begin, reduce } from '../../src/shared/session.js';
import { unifiedDiff } from '../../src/shared/diff.js';

test('chat modes and slash commands pick the session mode; only Edit and Agent edit', () => {
  assert.equal(modeOf('Ask'), 'plan');
  assert.equal(modeOf('Agent'), 'auto');
  assert.equal(modeOf('edit'), 'auto');
  assert.equal(modeOf(undefined), 'plan');
  assert.equal(chatRequest(undefined, 'add rates', { vsMode: 'Agent' }).mode, 'auto');
  assert.equal(chatRequest('propose', 'add rates', { vsMode: 'Agent' }).mode, 'plan', 'a command wins over the chat mode');
  const fix = chatRequest('fix', '', { files: ['a.ts'], findings: [{ rule: 'r1', severity: 'warning', message: 'm', file: 'a.ts', line: 3 }, { rule: 'r2', severity: 'warning', message: 'm', file: 'b.ts', line: 1 }] });
  assert.equal(fix.mode, 'auto');
  assert.match(fix.text, /a\.ts:3/);
  assert.doesNotMatch(fix.text, /b\.ts:1/, 'only the referenced files');
  assert.match(chatRequest('wiki', 'how are quotes priced?').text, /openwiki_search/);
  assert.match(chatRequest('find', 'money formatting', { files: ['web/lib'] }).text, /Referenced files: web\/lib/);
  assert.deepEqual(CHAT_COMMANDS.map((c) => c.name), ['propose', 'agent', 'fix', 'docs', 'tests', 'design', 'find', 'wiki']);
});

test('core events become chat parts; a tool call ends with the same target in the past tense', () => {
  const started = new Map<string, unknown>();
  assert.deepEqual(translate({ type: 'text', delta: 'Hi' }), [{ kind: 'markdown', text: 'Hi' }]);
  const [s] = translate({ type: 'tool_start', id: 't', name: 'atlas_search', args: { query: 'quote' } }, started);
  assert.equal(s.kind === 'tool' && s.label, 'Searching the code: quote');
  const [e] = translate({ type: 'tool_end', id: 't', name: 'atlas_search', isError: false, text: '' }, started);
  assert.equal(e.kind === 'tool' && e.label, 'Searched the code: quote');
  assert.equal(toolLabel('atlas_propose', {}, true), 'Wrote the proposal');
  const [p] = translate({ type: 'proposal', file: '/o/p.json', data: { title: 'Add rates', plan: { summary: 'S' }, changes: [{}, {}] } });
  assert.deepEqual(p, { kind: 'proposal', title: 'Add rates', file: '/o/p.json', summary: 'S', changes: 2 });
  const [c] = translate({ type: 'changes', changes: [{ file: 'a.ts', diff: '', created: true, deleted: false }] });
  assert.deepEqual(c, { kind: 'changes', files: [{ file: 'a.ts', status: 'added' }] });
  assert.equal(translate({ type: 'changes', changes: [] }).length, 0);
  const link = { from: 'web/api.ts::get', to: 'api/routes.py::list', relation: 'calls', evidence: ['web/api.ts:3'], rationale: 'GET /items' };
  assert.deepEqual(translate({ type: 'links', links: [link] }), [{ kind: 'links', links: [link] }]);
  assert.equal(translate({ type: 'links', links: [] }).length, 0);
  assert.equal(translate({ type: 'settled', aborted: false })[0].kind, 'done');
});

test('follow-ups and the Flow model come from the session state', () => {
  let s = begin(newSession('c1', '/r', 'plan', 0), {}, 1);
  s = reduce(reduce(s, { type: 'proposal', data: { title: 'Add rates' }, file: '/p.json' }, 2), { type: 'settled', aborted: false }, 3);
  assert.equal(followups(s)[0].command, 'agent');
  const m = flowModel(s);
  assert.equal(m.kind, 'proposal');
  assert.deepEqual(m.proposal, { title: 'Add rates', file: '/p.json' });
  assert.equal(m.stages.find((x) => x.id === 'plan')!.state, 'current');
  assert.equal(m.stages.find((x) => x.id === 'ask')!.state, 'done');
  assert.equal(m.stages.find((x) => x.id === 'commit')!.state, 'todo');
  assert.equal(waitingCount([s, newSession('c2', '/r', 'auto', 0)]), 1);
  assert.deepEqual(followups(begin(s, {}, 4)), [], 'nothing while the assistant works');
});

test('a changed file\'s original text is rebuilt from the session diff', () => {
  const before = 'a\nb\nc\nd\n', after = 'a\nB\nc\nd\ne\n';
  assert.equal(originalText(after, { diff: unifiedDiff(before, after, 'x.ts'), created: false }), before);
  assert.equal(originalText('new', { diff: unifiedDiff('', 'new', 'n.ts'), created: true }), '');
});

test('a response ends when the turn is over: Plan on settle; Agent after its changes and their standards check', () => {
  assert.equal(turnOver(seeEvent(watchTurn('plan'), { type: 'settled', aborted: false }), true), true);
  let w = seeEvent(watchTurn('auto'), { type: 'settled', aborted: false });
  assert.equal(turnOver(w, true), false, 'the changed files come right after settled');
  w = seeEvent(w, { type: 'changes', changes: [{ file: 'a.ts', diff: '', created: true, deleted: false }] });
  assert.equal(turnOver(w, true), false, 'waits for the standards check');
  assert.equal(turnOver(w, false), true, 'unless it is off');
  assert.equal(turnOver(seeEvent(w, { type: 'standards', result: { findings: [], files: 1 } as never, autofix: false }), true), true);
  assert.equal(turnOver(seeEvent(seeEvent(watchTurn('auto'), { type: 'settled', aborted: false }), { type: 'changes', changes: [] }), true), true, 'no edits, nothing to check');
});
