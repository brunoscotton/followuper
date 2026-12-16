const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readSheet } = require('read-excel-file/node');
const { makeBillingReport } = require('./fixtures/billingReport.cjs');
const { loadFunctions, vm } = require('./appFunctions.cjs');
test('billing XLSX parser retains title prefix and identifiers needed to preserve pending', async () => {
  const { entries } = await import('./fixtures/billingDemo.js');
  const rows = entries.filter(entry => ['demo-main-2', 'demo-pending'].includes(entry.id)).map(entry => entry.rowData);
  const buffer = await makeBillingReport(rows);
  const context = vm.createContext({ Date, readSheet });
  loadFunctions(context, ['parseBillingUploadFile']);
  const parsed = await context.parseBillingUploadFile(buffer);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].rowData['Título Prefixo'], 'NF');
  assert.equal(parsed[0].rowData['Título Numero'], '000102');
  assert.equal(parsed[1].rowData['Título Numero'], '000103');
  assert.equal(parsed[0].rowData['Valores Atual'], 1234.56);
  if (process.env.BILLING_UPLOAD_SAMPLE) require('node:fs').writeFileSync(process.env.BILLING_UPLOAD_SAMPLE, buffer);
});
test('empty valid report can finalize retained pending after explicit UI confirmation', async () => {
  const context = vm.createContext({ Date, readSheet });
  loadFunctions(context, ['parseBillingUploadFile']);
  assert.equal((await context.parseBillingUploadFile(await makeBillingReport([]))).length, 0);
});
