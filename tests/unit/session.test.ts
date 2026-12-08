/*
 * The explicit session state of a chat (src/shared/session.ts): stages moved by events and user actions, the Plan-mode
 * proposal shown only after the turn settles, the code-session flow without a plan, and mode switches only on request.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newSession, begin, reduce, setStage, switchMode, proposalVisible, flowKind, asksQuestions, type SessionState } from '../../src/shared/session.js';
import type { AiEventIpc } from '../../src/shared/ipc.js';

/** Apply events in order. */
const run = (s: SessionState, ...events: AiEventIpc[]) => events.reduce((x, e) => reduce(x, e, 1), s);

test('a Plan turn: planning, proposal hidden until the turn settles, then waiting for review', () => {
  let s = begin(newSession('c1', '/r', 'plan', 0), { understood: true }, 1);
  assert.equal(s.stage, 'plan');
  assert.deepEqual(s.visited.sort(), ['ask', 'understand']);
  s = run(s, { type: 'status', state: 'running' }, { type: 'proposal', data: { title: 'Add rates' }, file: '/o/p.json' });
  assert.equal(proposalVisible(s), false, 'not while the planning turn runs');
  assert.equal(flowKind(s), 'code');
  s = run(s, { type: 'settled', aborted: false });
  assert.equal(proposalVisible(s), true);
  assert.equal(flowKind(s), 'proposal');
  assert.equal(s.stage, 'plan');
  assert.equal(s.waiting, true);
  assert.equal(s.note, 'Plan ready — waiting for your review');
});

test('an Agent turn: edits, tests, standards, docs, then ready to commit', () => {
  let s = begin(newSession('c2', '/r', 'auto', 0), {}, 1);
  assert.equal(s.stage, 'implement');
  s = run(s, { type: 'tool_start', id: 't1', name: 'atlas_run_tests', args: {} });
  assert.equal(s.stage, 'test');
  assert.equal(s.tests?.state, 'running');
  s = run(s, { type: 'tool_end', id: 't1', name: 'atlas_run_tests', isError: false, text: '3 passed, 0 failed' });
  assert.equal(s.tests?.state, 'passed');
  assert.equal(s.tools[0].status, 'ok');
  s = run(s, { type: 'settled', aborted: false }, { type: 'changes', changes: [{ file: 'a.ts', status: 'modified' } as never, { file: 'b.ts', status: 'added' } as never] });
  assert.equal(s.stage, 'implement');
  assert.equal(s.note, '2 file(s) changed');
  assert.deepEqual(s.params, { n: 2 });
  assert.deepEqual(s.touched, ['a.ts', 'b.ts']);
  s = run(s, { type: 'standards', result: { findings: [], files: 2 } as never, autofix: false });
  assert.equal(s.stage, 'commit');
  s = run(s, { type: 'docs', result: { counts: { 'docs-required': 1 } } as never, autofix: false });
  assert.equal(s.stage, 'document');
});

test('without a plan or edits a turn answered; questions make it the user\'s turn; errors wait', () => {
  let s = run(begin(newSession('c3', '/r', 'plan', 0), {}, 1), { type: 'settled', aborted: false });
  assert.equal(s.stage, 'ask');
  assert.equal(s.note, 'Answered — nothing changed');
  assert.equal(flowKind(s), 'code', 'no empty proposal');
  s = run(begin(s, {}, 2), { type: 'message_end', text: 'Q1: which currency?' });
  assert.equal(s.stage, 'ask');
  assert.equal(s.waiting, true);
  assert.ok(asksQuestions('Q2) why?'));
  s = run(s, { type: 'error', message: 'boom' });
  assert.equal(s.waiting, true);
  assert.equal(s.error, 'boom');
});

test('the mode switches only when the user (or their setting) asks', () => {
  const s = newSession('c4', '/r', 'plan', 0);
  assert.equal(switchMode(s, 'auto', undefined).mode, 'plan');
  assert.equal(switchMode(s, 'auto', 'user').mode, 'auto');
  assert.equal(switchMode(s, 'auto', 'setting').mode, 'auto');
});

test('a user action moves the stage; earlier stages count as passed', () => {
  const s = setStage(begin(newSession('c5', '/r', 'auto', 0), {}, 1), 'verify', 'Checking', false, undefined, 2);
  assert.equal(s.stage, 'verify');
  assert.ok(s.visited.includes('implement'));
});
