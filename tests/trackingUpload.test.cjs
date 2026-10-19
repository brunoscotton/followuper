const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');

// Exercise the actual functions in the JSX monolith without mounting the app or touching a database.
const source = fs.readFileSync(path.join(__dirname, '../src/App.jsx'), 'utf8');
const ast = ts.createSourceFile('App.jsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JSX);
const declarations = new Map();
function collect(node) {
  if (ts.isFunctionDeclaration(node) && node.name) declarations.set(node.name.text, node);
  if (ts.isVariableStatement(node)) {
    for (const declaration of node.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name)) declarations.set(declaration.name.text, node);
    }
  }
}
for (const node of ast.statements) {
  collect(node);
  if (ts.isFunctionDeclaration(node) && node.name?.text === 'App') {
    for (const child of node.body.statements) if (ts.isFunctionDeclaration(child)) collect(child);
  }
}
function loadFunctions(context, names) {
  const selected = new Set();
  function include(name) {
    if (Object.hasOwn(context, name)) return;
    const node = declarations.get(name);
    if (!node || selected.has(node)) return;
    selected.add(node);
    function visit(child) {
      if (ts.isIdentifier(child)) include(child.text);
      ts.forEachChild(child, visit);
    }
    ts.forEachChild(node, visit);
  }
  names.forEach(include);
  vm.runInContext([...selected].map(node => node.getText(ast)).join('\n'), context);
}
const sf2Headers = ['Numero', 'Cliente', 'Loja', 'Transp.', 'Vendedor 1', 'Conhec Frete', 'Vlr.Frete', 'Num. Titulo', 'DT Emissao'];
const sf2Row = ['000101860', '013211', '01', '000197', '000036', 'AE037611270BR', 0, '000101860', new Date('2026-10-16T00:00:00Z')];
const sf2 = [['SF2'], [], sf2Headers, sf2Row];
const sc5 = [['SC5'], [], ['Numero', 'Nota Fiscal'], ['123402', '000101860']];
const active = { id: 'target', orderNumber: '123402', clientCode: '013211-01', status: 'Em andamento', trackingCode: '' };
const carriers = [{ code: '000197', name: 'CORREIOS' }];

function harness({ entries = [active], readError, writeError, carrierError } = {}) {
  const state = { entries: [], writes: [], audits: [], busy: false, message: '', reads: 0, carrierReads: 0 };
  const context = vm.createContext({
    Date, console,
    // Deliberately never refreshed: reproduces callbacks captured before React renders new state.
    trackingEntries: [], shippingCarriers: [],
    readSheet: async file => file.rows,
    loadTrackingEntries: async () => {
      state.reads++;
      if (readError) throw new Error('Falha ao carregar rastreios');
      return { entries: entries.map(entry => ({ ...entry })) };
    },
    loadShippingCarriers: async () => {
      state.carrierReads++;
      if (carrierError) throw new Error('Falha ao carregar transportadoras');
      return { carriers, meta: { fileName: 'carriers.xlsx' } };
    },
    updateTrackingEntry: async (id, changes) => {
      if (writeError) throw new Error('Falha ao salvar rastreio');
      state.writes.push({ id, changes });
      return { ...entries.find(entry => entry.id === id), ...changes };
    },
    setTrackingEntries: update => { state.entries = typeof update === 'function' ? update(state.entries) : update; },
    setShippingCarriers: value => { state.carriers = value; },
    setShippingCarrierMeta: value => { state.carrierMeta = value; },
    setIsUploadingTrackingSheet: value => { state.busy = value; },
    setAppError: value => { state.message = value; },
    setTrackingCompleteUploadModalOpen: () => {},
    setTrackingCompleteUploadFiles: () => {},
    registerUploadAudit: async (...args) => { state.audits.push(args); },
  });
  loadFunctions(context, ['uploadTrackingSheetFile', 'uploadTrackingCompleteFiles']);
  return { context, state };
}
const fileA = { name: 'SC5.xlsx', rows: sc5 };
const fileB = { name: 'SF2.xlsx', rows: sf2 };

for (const mode of ['complete', 'reversed', 'simple']) {
  test(`${mode}: upload before opening tracking tab uses fresh entries and carriers`, async () => {
    const { context, state } = harness();
    const result = mode === 'simple'
      ? await context.uploadTrackingSheetFile(fileB)
      : await context.uploadTrackingCompleteFiles(...(mode === 'reversed' ? [fileB, fileA] : [fileA, fileB]));
    assert.equal(result, true, state.message);
    assert.equal(state.reads, 1);
    assert.equal(state.carrierReads, 1);
    assert.equal(state.writes.length, 1);
    assert.equal(state.entries[0].trackingCode, 'AE037611270BR');
    assert.equal(state.entries[0].orderNumber, '123402');
    assert.equal(state.entries[0].carrier, 'CORREIOS');
    assert.equal(state.entries[0].invoiceIssueDate, '2026-10-16');
    assert.equal(state.entries[0].freightValue.replace(/\s/g, ''), 'R$0,00');
    assert.equal(state.audits[0][2].atualizados, 1);
    assert.equal(state.busy, false);
  });
}

test('fresh status excludes finalized records, even when the captured state says active', async () => {
  const { context, state } = harness({ entries: [{ ...active, status: 'Finalizado' }] });
  context.trackingEntries = [active];
  await context.uploadTrackingCompleteFiles(fileA, fileB);
  assert.equal(state.writes.length, 0);
  assert.equal(state.audits[0][2].semCorrespondencia, 1);
});

test('does not assign an invoice to another order of the same client', async () => {
  const { context, state } = harness({ entries: [active, { ...active, id: 'other', orderNumber: '123439' }] });
  await context.uploadTrackingCompleteFiles(fileA, fileB);
  assert.equal(state.writes.length, 1);
  assert.equal(state.writes[0].id, 'target');
});

test('reimporting identical data does not write again', async () => {
  const first = harness();
  await first.context.uploadTrackingCompleteFiles(fileA, fileB);
  const second = harness({ entries: first.state.entries });
  await second.context.uploadTrackingCompleteFiles(fileA, fileB);
  assert.equal(second.state.writes.length, 0);
  assert.equal(second.state.audits[0][2].semCorrespondencia, 0);
});

test('keeps missing freight empty and sums explicit zero with nonzero values', () => {
  const { context } = harness();
  for (const missing of [null, undefined, '', '   ']) {
    const row = [...sf2Row]; row[6] = missing;
    assert.equal(context.buildTrackingUpdatesFromRows([sf2Headers, row]).updates[0].freightValue, '');
  }
  const paid = [...sf2Row]; paid[6] = 12.5;
  assert.equal(context.buildTrackingUpdatesFromRows([sf2Headers, sf2Row, paid]).updates[0].freightValue.replace(/\s/g, ''), 'R$12,50');
});

test('missing invoice links are reported instead of guessing a client match', async () => {
  const other = [...sf2Row]; other[0] = other[7] = '000999999';
  const { context, state } = harness();
  await context.uploadTrackingCompleteFiles(fileA, { name: 'SF2.xlsx', rows: [...sf2, other] });
  assert.equal(state.writes.length, 1);
  assert.equal(state.audits[0][2].ignoradosSemPedido, 1);
});

for (const failure of ['readError', 'carrierError', 'writeError']) {
  test(`${failure}: reports failure and does not register a successful upload`, async () => {
    const { context, state } = harness({ [failure]: true });
    await assert.rejects(context.uploadTrackingCompleteFiles(fileA, fileB, { rethrow: true }), /Falha/);
    assert.equal(state.audits.length, 0);
    assert.equal(state.writes.length, 0);
    assert.equal(state.busy, false);
    assert.match(state.message, /Falha/);
  });
}
