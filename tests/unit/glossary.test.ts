/* The glossary tooltips (src/shared/glossary.ts) and the ISO/IEC 25010 rows (src/shared/health.ts) both shells show. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { METRIC_TIP, TIPS, tipText } from '../../src/shared/glossary.js';
import { iso25010 } from '../../src/shared/health.js';
import type { HealthReport } from '../../src/shared/types.js';

test('a measure’s tooltip says what it is, how to read it, then its own note', () => {
  const key = METRIC_TIP.Cyclomatic;
  assert.ok(TIPS[key]);
  const t = tipText(key, 'limit 10');
  assert.deepEqual(t.split('\n'), [TIPS[key][0], TIPS[key][1], 'limit 10']);
  assert.equal(tipText(undefined, 'own'), 'own');
});

test('ISO/IEC 25010 rows: five sub-characteristics; testability unmeasured without coverage', () => {
  const hr = { parts: [{ id: 'complexity', label: 'Complexity', lost: 5, max: 20 }, { id: 'coverage', label: 'Coverage', lost: 0, max: 20 }], top: { crap: [] } } as unknown as HealthReport;
  const rows = iso25010(hr, { breakdown: { cycles: 35, layers: 0, hotspots: 0, smells: 0 } });
  assert.deepEqual(rows.map((r) => r.name), ['Analysability', 'Modifiability', 'Testability', 'Modularity', 'Reusability']);
  assert.equal(rows.find((r) => r.name === 'Testability')!.kept, null);
  assert.equal(rows.find((r) => r.name === 'Modularity')!.kept, 1 - 35 / 65);
  assert.equal(rows.find((r) => r.name === 'Analysability')!.kept, 0.75);
});
