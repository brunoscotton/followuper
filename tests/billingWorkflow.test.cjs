const assert = require('node:assert/strict');
const { test } = require('node:test');
const workflow = import('../src/services/billingWorkflow.js');
const row = (key, number = '001', prefix = 'BOL', due = '2026-12-20') => ({ rowKey: key, rowData: { Cliente: '00001', 'Título Número': number, 'Título Prefixo': prefix, 'Título Parcela': '01', Vencimento: due, 'Valores Atual': 125 } });
const existing = { id: 'id-1', seller: 'Bruno', ...row('key'), notes: 'Preservar', isPending: true, pendingFinalized: false, tagIds: ['tag-1'], createdAt: '2026-01-01' };

test('pending keeps its ID, notes, tags and placement on repeated uploads', async () => {
  const { mergeBillingRows } = await workflow;
  const result = mergeBillingRows('Bruno', [row('key')], [existing]);
  assert.equal(result.length, 1);
  assert.equal(result[0].id, existing.id);
  assert.equal(result[0].isPending, true);
  assert.equal(result[0].notes, 'Preservar');
  assert.deepEqual(result[0].tagIds, ['tag-1']);
  assert.equal(result[0].pendingFinalized, false);
});

test('missing pending stays with FINALIZADA, missing regular row disappears, returning pending remains pending', async () => {
  const { mergeBillingRows, getEntryBillingTags } = await workflow;
  const missing = mergeBillingRows('Bruno', [], [existing, { ...existing, id: 'normal', rowKey: 'other', isPending: false }]);
  assert.equal(missing.length, 1);
  assert.equal(missing[0].pendingFinalized, true);
  assert.equal(getEntryBillingTags(missing[0], []).at(-1).name, 'FINALIZADA');
  const returned = mergeBillingRows('Bruno', [row('key')], missing);
  assert.equal(returned.length, 1);
  assert.equal(returned[0].isPending, true);
  assert.equal(returned[0].pendingFinalized, false);
});

test('corrected due date does not lose pending identity and does not merge another prefix', async () => {
  const { mergeBillingRows } = await workflow;
  const changed = mergeBillingRows('Bruno', [row('new-key', '001', 'BOL', '2026-12-30')], [existing]);
  assert.equal(changed.length, 1);
  assert.equal(changed[0].id, existing.id);
  assert.equal(changed[0].isPending, true);
  const other = mergeBillingRows('Bruno', [row('other-prefix', '001', 'NF')], [existing]);
  assert.equal(other.length, 2);
  assert.equal(other[0].isPending, false);
  assert.equal(other[1].pendingFinalized, true);
});

test('legacy keys migrate without losing workflow data; ambiguous titles are not guessed', async () => {
  const { mergeBillingRows } = await workflow;
  const migrated = mergeBillingRows('Bruno', [{ ...row('new'), legacyRowKey: 'key' }], [existing]);
  assert.equal(migrated.length, 1);
  assert.equal(migrated[0].id, existing.id);
  const ambiguous = mergeBillingRows('Bruno', [row('unknown')], [existing, { ...existing, id: 'id-2', rowKey: 'duplicate' }]);
  assert.equal(ambiguous.length, 3);
  assert.equal(ambiguous[0].isPending, false);
});

test('cloud payload contains only source rows so server can distinguish absent pending', async () => {
  const { mergeBillingRows } = await workflow;
  assert.equal(mergeBillingRows('Bruno', [], [existing], { retainMissingPending: false }).length, 0);
});

test('tag validation, reserved status and readable colors', async () => {
  const { validateBillingTag, billingTagTextColor, getBillingPrefix } = await workflow;
  assert.deepEqual(validateBillingTag('  Aguardando  retorno ', '#FFAA00'), { name: 'Aguardando retorno', color: '#ffaa00' });
  assert.throws(() => validateBillingTag('FINALIZADA', '#ffaa00'), /automática/);
  assert.throws(() => validateBillingTag('Teste', 'red'), /cor válida/);
  assert.throws(() => validateBillingTag('', '#ffaa00'), /nome/);
  assert.equal(billingTagTextColor('#000000'), '#ffffff');
  assert.equal(billingTagTextColor('#ffffff'), '#000000');
  assert.equal(getBillingPrefix({ rowData: { 'Título Prefixo': '001' } }), '001');
});
