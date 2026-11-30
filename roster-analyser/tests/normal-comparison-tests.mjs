import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { blankFortnight, importLine, toEngineTable } from '../fortnight-model.mjs';
import { parseCell } from '../roster-core.mjs';
import { hydrateReferenceMaster } from '../master-store.mjs';
import { defaultNormalReference, normalEditedJobReference, diagramOpportunities } from '../normal-comparison.mjs';
const engine = createRequire(import.meta.url)('../pay-calculator.js');
const master = hydrateReferenceMaster({
  schemaVersion: 1, depot: 'auburn', role: 'guard',
  masterRoster: { 10: Array.from({ length: 14 }, () => ({ job: '1', start: '06:00', finish: '14:00' })) },
  diagramData: { 2: { dayPattern: 'Sun-Sat', signOn: '04:00', offDuty: '12:00', rosteredHrs: 8, rosteredKm: 100 } },
});
const rows = blankFortnight('2026-11-15').map(row => ({ ...row, status: 'off' }));
const current = { dates: rows.map(row => new Date(`${row.date}T12:00:00`)), rows: [{
  line: 10, employeeName: 'Example', cells: rows.map((row, index) => parseCell(index === 1 ? '08:00 - 16:00 2' : 'OFF', index)),
}] };
const imported = importLine(master, current, 10).rows;
const changed = imported[1];
assert.equal(changed.rosteredStart, '0400', 'shared scenario import remains unchanged');
rows[1] = defaultNormalReference(master, changed);
assert.equal(rows[1].rosteredStart, '0600');
assert.equal(rows[1].laybackMinutes, 120);
assert.equal(normalEditedJobReference(master, rows[1], '2').start, '0600');
for (const role of ['guard', 'driver']) {
  const settings = { role, guaranteeEligible: false };
  rows[1] = { ...rows[1], rosteredKm: 100, actualKm: 120 };
  const snapshot = structuredClone(rows);
  const opportunities = diagramOpportunities(master, rows, 50, 'long', settings, engine);
  assert.equal(opportunities.length, 1);
  assert.equal(opportunities[0].claim.minutes, 240);
  const baseline = engine.calculateWithBreakdown(toEngineTable(rows, 50, 'long', settings));
  const alternative = rows.map((row, i) => i === 1 ? { ...row, rosteredStart: '0400', rosteredFinish: '1200' } : row);
  const higher = engine.calculateWithBreakdown(toEngineTable(alternative, 50, 'long', settings));
  assert.equal(opportunities[0].extra, Math.round((higher.grossPay - baseline.grossPay) * 100) / 100);
  assert.deepEqual(rows, snapshot, 'advisory must not switch the selected pay or mileage');
  const guaranteed = diagramOpportunities(master, rows, 50, 'long', { ...settings, guaranteeEligible: true }, engine);
  const guaranteedBase = engine.calculateWithBreakdown(toEngineTable(rows, 50, 'long', { ...settings, guaranteeEligible: true }));
  const guaranteedAlt = engine.calculateWithBreakdown(toEngineTable(alternative, 50, 'long', { ...settings, guaranteeEligible: true }));
  assert.equal(guaranteed[0]?.extra || 0, Math.max(0, Math.round((guaranteedAlt.grossPay - guaranteedBase.grossPay) * 100) / 100));
}
for (const special of [{ swapLines: [25] }, { workSwap: { partners: [] } }, { timedRelinquishment: true }, { changeType: 'custom_duty' }]) {
  const entry = { ...changed, ...special };
  assert.deepEqual(defaultNormalReference(master, entry), entry);
  assert.deepEqual(diagramOpportunities(master, rows.map((row, i) => i === 1 ? entry : row), 50, 'long', { guaranteeEligible: false }, engine), []);
}
assert.equal(normalEditedJobReference(master, { ...rows[1], swapLines: [25], workSwap: null }, '2').start, '0400');
for (const replacement of [{ rosteredStart: '0400', rosteredFinish: '1200' }, { reviewed: false }, { status: 'sick' }, { jobNumber: '9999' }]) {
  assert.deepEqual(diagramOpportunities(master, rows.map((row, i) => i === 1 ? { ...row, ...replacement } : row), 50, 'long', { guaranteeEligible: false }, engine), []);
}
console.log('PASS normal master defaults, higher-dollar diagram advice, guarantee, driver mileage and swap/leave exclusions');
