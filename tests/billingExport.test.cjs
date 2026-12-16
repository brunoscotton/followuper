const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const JSZip = require('jszip');
const { readSheet } = require('read-excel-file/node');
async function exporter() {
  const workflow = await import('../src/services/billingWorkflow.js');
  const source = fs.readFileSync(path.join(__dirname, '../src/services/billingExport.js'), 'utf8');
  const module = { exports: {} };
  const context = vm.createContext({ module, exports: module.exports, Date, Blob,
    require: name => name === 'jszip' ? JSZip : workflow });
  vm.runInContext(ts.transpileModule(source, { compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return module.exports.exportBillingWorkbook;
}

test('XLSX has Cobranças and Pendências, typed dates/amounts, literal text and preserved identifiers', async () => {
  const exportFile = await exporter();
  const { entries, tags } = await import('./fixtures/billingDemo.js');
  const main = entries.find(entry => entry.id === 'demo-main');
  const sample = [...entries.filter(entry => entry.id !== main.id), { ...main, notes: '=HYPERLINK("https://example.test", "literal")\nSegunda linha & <texto>' }];
  const bytes = await exportFile('Bruno', sample, tags, { output: 'uint8array' });
  const buffer = Buffer.from(bytes);
  const zip = await JSZip.loadAsync(buffer);
  const workbook = await zip.file('xl/workbook.xml').async('string');
  assert.match(workbook, /name="Cobranças"/);
  assert.match(workbook, /name="Pendências"/);
  const regular = await readSheet(buffer, 1);
  const pending = await readSheet(buffer, 2);
  const headers = regular.find(row => row.includes('Título Numero'));
  const numberIndex = headers.indexOf('Título Numero');
  const amountIndex = headers.indexOf('Valores Atual');
  const dateIndex = headers.indexOf('Vencimento');
  const mainRow = regular.find(row => row[numberIndex] === '000101');
  assert.ok(mainRow);
  assert.equal(mainRow[amountIndex], 1234.56);
  assert.ok(mainRow[dateIndex] instanceof Date);
  assert.equal(mainRow[dateIndex].toISOString().slice(0, 10), '2026-12-20');
  assert.equal(mainRow[headers.indexOf('Observação')], sample.at(-1).notes);
  assert.equal(regular.filter(row => typeof row[numberIndex] === 'string' && /^000\d/.test(row[numberIndex])).length, 2);
  assert.equal(pending.filter(row => typeof row[numberIndex] === 'string' && /^000\d/.test(row[numberIndex])).length, 2);
  assert.ok(pending.some(row => row.includes('FINALIZADA')));
  assert.ok(!regular.flat().includes('Observação do Elton.'));
  const sheet = await zip.file('xl/worksheets/sheet1.xml').async('string');
  assert.ok(!sheet.includes('<f>'), 'user-entered text never becomes an Excel formula');
  assert.match(sheet, /autoFilter/);
  assert.match(sheet, /state="frozen"/);
  assert.match(await zip.file('xl/styles.xml').async('string'), /FF2563EB/);
  if (process.env.BILLING_EXPORT_SAMPLE) fs.writeFileSync(process.env.BILLING_EXPORT_SAMPLE, buffer);
});

test('empty seller still exports both named sheets with readable headers', async () => {
  const exportFile = await exporter();
  const buffer = Buffer.from(await exportFile('Stephanie', [], [], { output: 'uint8array' }));
  for (const sheet of [1, 2]) assert.ok((await readSheet(buffer, sheet)).some(row => row.includes('Observação')));
});

test('export handles zero amounts, 30+ columns, BR dates and multiple colored tags', async () => {
  const exportFile = await exporter();
  const rowData = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`Campo ${i}`, `Valor ${i}`]));
  Object.assign(rowData, { 'Valores Atual': 0, Vencimento: '16/12/2026', 'Título Prefixo': '001' });
  const tags = [{ id: '1', name: 'Um', color: '#000000' }, { id: '2', name: 'Dois', color: '#ffffff' }];
  const buffer = Buffer.from(await exportFile('Bruno', [{ seller: 'Bruno', rowData, tagIds: ['1', '2'] }], tags, { output: 'uint8array' }));
  const rows = await readSheet(buffer, 1); const headers = rows.find(row => row.includes('Valores Atual')); const record = rows.at(-1);
  assert.equal(record[headers.indexOf('Valores Atual')], 0);
  assert.equal(record[headers.indexOf('Título Prefixo')], '001');
  assert.equal(record[headers.indexOf('Vencimento')].toISOString().slice(0, 10), '2026-12-16');
  assert.equal(record[headers.indexOf('Tags')], 'Um; Dois');
  assert.equal(record[headers.indexOf('Cores das tags')], 'Um: #000000; Dois: #ffffff');
});
