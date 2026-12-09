const assert = require('node:assert/strict');
const { test } = require('node:test');
const mod = import('../src/services/historicalRepair.js');
const createdAt = '2026-12-08T20:34:00.000Z';
const quote = { id: 'q', quoteNumber: '198757', clientCode: '011839-01', quoteDate: '2025-03-17', status: 'fechada', createdAt,
  closeDetails: { orderNumber: '104710' }, history: [
    { type: 'created', details: { source: 'upload' }, createdAt },
    { type: 'closed', label: 'Virou pedido pelo upload', createdAt },
  ] };
const row = { quoteNumber: '198757', clientCode: '011839-01', quoteDate: '2025-03-17', orderNumber: '104710' };
const entry = { id: 't', quoteId: 'q', orderNumber: '104710', status: 'Em andamento', deliverySituation: 'etiqueta',
  createdAt: '2026-12-08T20:34:01.000Z', updatedAt: '2026-12-08T20:34:01.000Z' };

test('repair targets matching file and original automatic import, without modifying inputs', async () => {
  const { buildHistoricalRepairPlan } = await mod;
  const plan = buildHistoricalRepairPlan([row], [quote], [entry], '2026-12-08');
  assert.equal(plan.quotes.length, 1);
  assert.equal(plan.removable.length, 1);
  assert.equal(quote.closeDetails.historicalImport, undefined);
});

test('Postgres timestamps and JSON history timestamps identify the same instant', async () => {
  const { buildHistoricalRepairPlan } = await mod;
  const plan = buildHistoricalRepairPlan([row], [{ ...quote, createdAt: '2026-12-08T20:34:00+00:00' }],
    [{ ...entry, updatedAt: '2026-12-08T20:34:01+00:00' }], '2026-12-08');
  assert.equal(plan.quotes.length, 1);
  assert.equal(plan.removable.length, 1);
});

for (const [name, change] of [
  ['current-month order', { quoteDate: '2026-12-01' }],
  ['different import day', { createdAt: '2026-12-07T20:34:00Z' }],
  ['manual creation', { history: [] }],
  ['manual closing', { history: [...quote.history, { type: 'closed', label: 'Virou pedido', createdAt }] }],
  ['different order', { closeDetails: { orderNumber: 'other' } }],
  ['different client', { clientCode: 'other' }],
  ['open quote', { status: 'sem-resposta' }],
]) {
  test(`repair preserves ${name}`, async () => {
    const { buildHistoricalRepairPlan } = await mod;
    const altered = { ...quote, ...change };
    const alteredRow = name === 'current-month order' ? { ...row, quoteDate: altered.quoteDate } : row;
    assert.equal(buildHistoricalRepairPlan([alteredRow], [altered], [entry], '2026-12-08').quotes.length, 0);
  });
}

for (const field of ['invoiceNumber', 'invoiceIssueDate', 'trackingCode', 'carrier', 'carrierCode', 'freightValue', 'expectedDeliveryDate', 'notes', 'finalizedAt']) {
  test(`tracking with ${field} is protected`, async () => {
    const { buildHistoricalRepairPlan } = await mod;
    const plan = buildHistoricalRepairPlan([row], [quote], [{ ...entry, [field]: '0' }], '2026-12-08');
    assert.equal(plan.removable.length, 0);
    assert.equal(plan.protected.length, 1);
  });
}

test('edited, moved, unrelated and older trackings are never removed', async () => {
  const { buildHistoricalRepairPlan } = await mod;
  const entries = [
    { ...entry, id: 'edited', updatedAt: '2026-12-08T20:35:00Z' },
    { ...entry, id: 'moved', deliverySituation: 'postado' },
    { ...entry, id: 'final', status: 'Finalizado' },
    { ...entry, id: 'old', createdAt: '2025-01-01', updatedAt: '2025-01-01' },
    { ...entry, id: 'late', createdAt: '2026-12-09T20:35:00Z', updatedAt: '2026-12-09T20:35:00Z' },
    { ...entry, id: 'unrelated', quoteId: 'other' },
  ];
  const plan = buildHistoricalRepairPlan([row], [quote], entries, '2026-12-08');
  assert.equal(plan.removable.length, 0);
  assert.equal(plan.protected.length, 5);
});

test('idempotent plan still identifies remaining trackings after quote reclassification', async () => {
  const { buildHistoricalRepairPlan } = await mod;
  const classified = { ...quote, closeDetails: { ...quote.closeDetails, historicalImport: true },
    history: [...quote.history, { type: 'historical-import' }] };
  assert.equal(buildHistoricalRepairPlan([row], [classified], [entry], '2026-12-08').removable.length, 1);
  assert.equal(buildHistoricalRepairPlan([row], [classified], [], '2026-12-08').removable.length, 0);
});
