import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AGENTS_END, AGENTS_START, agentsBlock, blockState, checkBehaviour, defaultBrief, docsCiting, isDefaultBrief, upsertBlock } from '../../src/shared/behaviour.js';

/** A complete set of behaviour docs. */
const complete = (): Record<string, string> => ({
  'README.md': '# Behaviour docs',
  'business/checkout.md': '# Checkout — business logic\n\n## Rules\n| Rule | Detail | Where in code |\n| --- | --- | --- |\n| Free shipping | ≥ $50 | `web/lib/pricing.ts::shippingFor` |\n',
  'terms.md': '# Terms\n\n## Domains\n| Domain | Purpose | Main folders / services | Owner |\n| --- | --- | --- | --- |\n| Checkout | Orders | `web/app/checkout` | — |\n\n## Terms (cross-repo)\n| Term | Meaning | Domain | Where in code |\n| --- | --- | --- | --- |\n| Quote | Priced cart | Checkout | `web/lib/pricing.ts::quote` |\n',
  'c4-context.md': '# Context\n\n```mermaid\nflowchart LR\n  a --> b\n```\n\n**Note:** x',
  'c4-containers.md': '# Containers\n\n```mermaid\nflowchart LR\n  web --> api\n```\n',
  'ears/checkout.md': '| ID | Pattern | Requirement | Verified by |\n| --- | --- | --- | --- |\n| CHK-001 | Event-driven | When the shopper confirms, the system shall reserve stock. | — |\n',
  'app-flows/checkout.md': '# Checkout\n\n## Place an order\n- **Primary actor:** Shopper\n\n**Main success scenario**\n1. x\n\n**Extensions**\n- 1a. y\n\n**Postconditions:** z\n',
});
/** The status of each checklist item, by id. */
const byId = (items: ReturnType<typeof checkBehaviour>) => Object.fromEntries(items.map((i) => [i.id, i.status]));

test('behaviour check: a complete set passes', () => {
  const r = byId(checkBehaviour(complete()));
  assert.deepEqual(r, { business: 'ok', terms: 'ok', 'c4-1': 'ok', 'c4-2': 'ok', ears: 'ok', flows: 'ok', domains: 'ok' });
});

test('behaviour check: each missing or incomplete part is reported', () => {
  assert.deepEqual(byId(checkBehaviour({})), { business: 'missing', terms: 'missing', 'c4-1': 'missing', 'c4-2': 'missing', ears: 'missing', flows: 'missing' });
  const f = complete();
  f['terms.md'] = '## Terms\n| Term | Meaning | Domain | Where in code |\n| --- | --- | --- | --- |\n| Quote | x | Checkout | y |\n';
  f['c4-context.md'] = '# no diagram';
  f['c4-containers.md'] = '```mermaid\nC4Container\n```';
  f['ears/checkout.md'] = '| ID | Pattern | Requirement | Verified by |\n| --- | --- | --- | --- |\n| CHK-001 | Event-driven | The cart is saved. | — |\n';
  f['app-flows/checkout.md'] = '## Place an order\n- **Primary actor:** Shopper\n**Main success scenario**\n';
  f['ears/billing.md'] = '| ID | Pattern | Requirement | Verified by |\n| --- | --- | --- | --- |\n| BIL-001 | Ubiquitous | The system shall invoice monthly. | — |\n';
  const items = checkBehaviour(f);
  const r = byId(items);
  assert.equal(r.terms, 'incomplete');
  assert.match(items.find((i) => i.id === 'terms')!.detail, /Domains table/);
  assert.equal(r['c4-1'], 'incomplete');
  assert.match(items.find((i) => i.id === 'c4-2')!.detail, /flowchart/);
  assert.match(items.find((i) => i.id === 'ears')!.detail, /CHK-001/);
  assert.match(items.find((i) => i.id === 'flows')!.detail, /extensions, postconditions/);
  assert.match(items.find((i) => i.id === 'domains')!.detail, /no app flows for billing/);
});

test('the default brief asks for every part of the behaviour docs', () => {
  const b = defaultBrief();
  assert.ok(isDefaultBrief(b));
  for (const w of ['business/<domain>.md', 'terms.md', 'Domains', 'Terms (cross-repo)', 'c4-context.md', 'c4-containers.md', 'ears/<domain>.md', 'app-flows/<domain>.md', 'Cockburn', 'Primary actor', 'Extensions', 'flowchart']) assert.ok(b.includes(w), w);
  assert.ok(!isDefaultBrief('# My own brief'));
});

test('AI context block: inserted, replaced in place, keeps other text and OpenWiki\'s block, idempotent', () => {
  const block = agentsBlock();
  const user = '# AGENTS.md\n\nOur rules.\n\n<!-- OPENWIKI:START -->\nwiki\n<!-- OPENWIKI:END -->\n';
  const once = upsertBlock(user, block);
  assert.ok(once.startsWith('# AGENTS.md\n\nOur rules.') && once.includes('<!-- OPENWIKI:START -->') && once.includes(block));
  assert.equal(upsertBlock(once, block), once);
  const old = once.replace('Business context first', 'Old text');
  assert.equal(blockState(old, block), 'outdated');
  assert.equal(upsertBlock(old, block), once);
  assert.equal(blockState(once, block), 'current');
  assert.equal(blockState(user, block), 'missing');
  assert.equal(blockState(null, block), 'no-file');
  assert.equal(upsertBlock('', block), block + '\n');
  assert.ok(agentsBlock({ importAgents: true }).includes('@AGENTS.md'));
  assert.equal(once.split(AGENTS_START).length, 2);
  assert.equal(once.split(AGENTS_END).length, 2);
});

test('behaviour docs citing changed files', () => {
  const r = docsCiting(complete(), ['web/lib/pricing.ts', 'web/other.ts']);
  assert.deepEqual(r.map((x) => x.doc).sort(), ['business/checkout.md', 'terms.md']);
});
