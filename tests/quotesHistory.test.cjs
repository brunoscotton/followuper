const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const { loadFunctions, vm } = require('./appFunctions.cjs');

const headers = ['Numero It', 'Cliente', 'Nome', 'Vlr.Total', 'Status', 'Vendedor 1', 'Pedido Venda', 'DT Emissao', 'Grupo', 'Filial'];
const item = ['194308-01', '009424-01', 'Cliente teste', 1991.54, 'B', '000036', '102312', new Date('2025-01-03T12:00:00'), '9002', '01'];
function parser(sheets) {
  const context = vm.createContext({ Date, crypto: { randomUUID }, readSheet: async (_, sheet) => {
    if (!sheets[sheet - 1]) throw new Error('Sheet not found');
    return sheets[sheet - 1];
  }});
  loadFunctions(context, ['parseQuotesUploadFile', 'buildHistoricalQuote', 'shouldAutoArchiveQuote', 'getQuoteDashboardMonthKey', 'selectDashboardQuotes', 'shouldDefaultToHistoricalUpload']);
  return context;
}

test('reads single-sheet export and sums items by quotation, keeping order and dates', async () => {
  const second = [...item]; second[0] = '194308-02'; second[3] = 1278.7;
  const context = parser([[headers, item, second]]);
  const result = await context.parseQuotesUploadFile({});
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].quoteNumber, '194308');
  assert.equal(result.rows[0].orderNumber, '102312');
  assert.equal(result.rows[0].quoteDate, '2025-01-03');
  assert.equal(result.rows[0].totalValue, 3270.24);
  assert.equal(result.rows[0].seller, 'Elton');
});

test('still reads standard export with data in second sheet and excludes Cruzeiro', async () => {
  const excluded = [...item]; excluded[0] = '999999-01'; excluded[2] = 'CRUZEIRO DO SUL AVIAÇÃO';
  const result = await parser([[['Resumo']], [headers, item, excluded]]).parseQuotesUploadFile({});
  assert.equal(result.rows.length, 1);
  assert.equal(result.ignoredCruzeiroCount, 1);
});

test('historical recovery preserves manual fields and real closing dates, clears archive and loss', async () => {
  const context = parser([[headers, item]]);
  const row = (await context.parseQuotesUploadFile({})).rows[0];
  const existing = { id: 'existing', status: 'fechada', statusUpdatedAt: '2025-01-09', notes: 'manual', phone: '555',
    history: [], archivedAt: '2025-02-03', lossReason: { reason: 'sem-retorno' },
    closeDetails: { closedAt: '2025-01-09', carrier: 'Correios', notes: 'preservar', agreedPaymentTerms: '28 dias' } };
  const result = context.buildHistoricalQuote(row, existing);
  assert.equal(result.id, 'existing');
  assert.equal(result.status, 'fechada');
  assert.equal(result.archivedAt, '');
  assert.equal(result.lossReason, undefined);
  assert.equal(result.notes, 'manual');
  assert.equal(result.phone, '555');
  assert.equal(result.closeDetails.closedAt, '2025-01-09');
  assert.equal(result.closeDetails.carrier, 'Correios');
  assert.equal(result.closeDetails.agreedPaymentTerms, '28 dias');
  const repeated = context.buildHistoricalQuote(row, result);
  assert.equal(repeated.id, result.id);
  assert.equal(repeated.history.length, 1);
});

test('old closed orders never auto-archive; open quotes retain 15-day inactivity rule', () => {
  const context = parser([]);
  const old = { createdAt: '2025-01-03', statusUpdatedAt: '2025-01-03', followUpStartedAt: '2025-01-03', archivedAt: '' };
  assert.equal(context.shouldAutoArchiveQuote({ ...old, status: 'fechada' }, new Date('2026-12-08')), false);
  assert.equal(context.shouldAutoArchiveQuote({ ...old, status: 'sem-resposta' }, new Date('2025-01-17')), false);
  assert.equal(context.shouldAutoArchiveQuote({ ...old, status: 'sem-resposta' }, new Date('2025-01-19')), true);
});

test('historical order without known closing date stays outside all monthly indicators', async () => {
  const context = parser([[headers, item]]);
  const row = (await context.parseQuotesUploadFile({})).rows[0];
  const result = context.buildHistoricalQuote(row);
  assert.equal(result.closeDetails.closedAt, '');
  assert.equal(context.getQuoteDashboardMonthKey(result), '');
  assert.match(result.createdAt, /^2025-01-03/);
});

test('recovered orders never inflate monthly closing totals even with a saved December closing date', () => {
  const context = parser([]);
  const historical = { id: 'history', status: 'fechada', quoteDate: '2025-01-03', quoteValue: 'R$ 4.705.041,88',
    closeDetails: { historicalImport: true, closedAt: '2026-12-08T12:00:00Z' } };
  const liveSale = { id: 'sale', status: 'fechada', quoteDate: '2026-11-30',
    closeDetails: { closedAt: '2026-12-09T12:00:00Z' } };
  const open = { id: 'open', status: 'sem-resposta', quoteDate: '2026-12-09' };
  const all = [historical, liveSale, open];
  assert.equal(context.getQuoteDashboardMonthKey(historical), '');
  assert.equal(context.getQuoteDashboardMonthKey(liveSale), '2026-12');
  assert.equal(context.selectDashboardQuotes(all, 'current', [], new Date('2026-12-09T12:00:00Z')).map(q => q.id).join(','), 'sale,open');
  assert.equal(all.length, 3, 'consultation collection is unchanged');
  assert.equal(context.selectDashboardQuotes(all, 'general', [], new Date()).length, 3);
});

test('historical recovery is excluded in original issue month as well as import month', () => {
  const context = parser([]);
  const recovered = { id: '1', status: 'fechada', quoteDate: '2025-01-03', closeDetails: { historicalImport: true } };
  for (const month of ['2025-01-15', '2026-12-09']) {
    assert.equal(context.selectDashboardQuotes([recovered], 'current', [], new Date(month)).length, 0);
  }
});

test('monthly snapshots exclude recovered IDs using live records and flags saved in the snapshot', () => {
  const context = parser([]);
  const snapshot = [
    { id: 'recovered-later', status: 'fechada', closeDetails: { closedAt: '2026-12-08' } },
    { id: 'already-flagged', status: 'fechada', closeDetails: { historicalImport: true } },
    { id: 'history-event', status: 'fechada', history: [{ type: 'historical-import' }] },
    { id: 'real-sale', status: 'fechada', closeDetails: { closedAt: '2026-12-01' } },
  ];
  const live = [{ id: 'recovered-later', closeDetails: { historicalImport: true } }];
  assert.equal(context.selectDashboardQuotes(live, '2026-12', snapshot, new Date()).map(q => q.id).join(','), 'real-sale');
  assert.equal(snapshot.length, 4);
});

test('recovery history still protects monthly totals if close details were subsequently replaced', () => {
  const context = parser([]);
  assert.equal(context.getQuoteDashboardMonthKey({ status: 'fechada', quoteDate: '2025-01-03',
    closeDetails: { closedAt: '2026-12-08' }, history: [{ type: 'historical-import' }] }), '');
});

test('multi-month closed files default to consultation without tracking; daily and mixed files do not', () => {
  const context = parser([]);
  const rows = ['2025-01-03', '2025-02-03', '2026-12-08'].map(quoteDate => ({ quoteDate, orderNumber: '1' }));
  assert.equal(context.shouldDefaultToHistoricalUpload(rows), true);
  assert.equal(context.shouldDefaultToHistoricalUpload(rows.slice(0, 1)), false);
  assert.equal(context.shouldDefaultToHistoricalUpload([...rows, { quoteDate: '2026-12-08', orderNumber: '' }]), false);
  assert.equal(context.shouldDefaultToHistoricalUpload([]), false);
});

function importer({ count = 205, failBatch = 0, historical = true, existing = [] } = {}) {
  const rows = Array.from({ length: count }, (_, i) => ({ quoteNumber: String(200000 + i), clientCode: '000001-01', clientName: 'Teste', seller: 'Elton', totalValue: 10, quoteDate: '2025-01-03', orderNumber: String(100000 + i), branch: 'Matriz' }));
  const state = { quotes: [], db: [...existing], batches: [], reads: 0, audits: [], message: '', tracking: 0 };
  const context = vm.createContext({ Date, crypto: { randomUUID }, console,
    uploadPreview: { historicalOnly: historical, importedRows: rows, summary: {}, totals: {}, fileName: 'history.xlsx' },
    quotes: [], trackingEntries: [], user: null, quotesUploadRunningRef: { current: false },
    loadStoredQuotes: async () => { state.reads++; return { quotes: [...state.db] }; },
    saveQuotesBatch: async quotes => {
      state.batches.push(quotes.length);
      if (state.batches.length === failBatch) throw new Error('Rede indisponível');
      const ids = new Set(quotes.map(q => q.id));
      state.db = [...quotes, ...state.db.filter(q => !ids.has(q.id))];
      return quotes;
    },
    updateQuote: async () => { throw new Error('Unexpected update'); },
    createQuote: async () => { throw new Error('Unexpected insert'); },
    ensureTrackingEntry: async () => { state.tracking++; },
    ensureCustomerFromClosedQuote: async () => { throw new Error('Unexpected customer write'); },
    createUploadAudit: async audit => { state.audits.push(audit); return audit; },
    setUploadAudits: () => {},
    setQuotes: value => { state.quotes = typeof value === 'function' ? value(state.quotes) : value; },
    setUploadPreview: value => { state.preview = value; },
    setQuotesUploadProgress: value => { state.progress = value; },
    setIsUploadingQuotes: value => { state.busy = value; },
    setActiveView: value => { state.view = value; },
    setActiveTab: value => { state.tab = value; },
    setAppError: value => { state.message = value; },
  });
  loadFunctions(context, ['confirmQuotesUpload']);
  return { context, state, rows };
}

test('historical import uses bounded batches, no tracking, and does not touch absent open quotes', async () => {
  const open = { id: 'open', quoteNumber: '1', status: 'sem-resposta', notes: 'Keep' };
  const { context, state } = importer({ existing: [open] });
  await context.confirmQuotesUpload();
  assert.deepEqual(state.batches, [100, 100, 5]);
  assert.equal(state.db.length, 206);
  assert.deepEqual(state.db.find(q => q.id === 'open'), open);
  assert.equal(state.tracking, 0);
  assert.equal(state.audits.length, 0);
  assert.equal(state.tab, 'fechadas');
  assert.equal(state.busy, false);
  assert.equal(context.quotesUploadRunningRef.current, false);
});

test('partial failure reports saved count; retry reloads database and keeps IDs without duplicates', async () => {
  const { context, state } = importer({ failBatch: 2 });
  await context.confirmQuotesUpload();
  assert.match(state.message, /100 de 205/);
  assert.equal(state.db.length, 100);
  const ids = new Map(state.db.map(q => [q.quoteNumber, q.id]));
  await context.confirmQuotesUpload();
  assert.equal(state.reads, 2);
  assert.equal(state.db.length, 205);
  assert.equal(new Set(state.db.map(q => q.quoteNumber)).size, 205);
  for (const quote of state.db) if (ids.has(quote.quoteNumber)) assert.equal(quote.id, ids.get(quote.quoteNumber));
});

test('historical import filters open rows and rejects missing date before writing', async () => {
  const { context, state, rows } = importer({ count: 2 });
  rows[0].orderNumber = '';
  rows[1].quoteDate = '';
  await context.confirmQuotesUpload();
  assert.match(state.message, /DT Emissão/);
  assert.equal(state.batches.length, 0);
  rows[1].quoteDate = '2025-01-03';
  await context.confirmQuotesUpload();
  assert.equal(state.db.length, 1);
  assert.equal(state.db[0].quoteNumber, rows[1].quoteNumber);
});

test('normal upload without order number never reopens a closed quotation, even from stale React state', async () => {
  const closed = { id: 'closed', quoteNumber: '200000', status: 'fechada', closeDetails: { orderNumber: '100000' } };
  const { context, state, rows } = importer({ count: 1, historical: false, existing: [closed] });
  rows[0].orderNumber = '';
  await context.confirmQuotesUpload();
  assert.match(state.message, /Upload concluido/);
  assert.equal(state.db[0], closed);
  assert.equal(state.tracking, 0);
});

test('later normal upload preserves historical date reference and manual close details', async () => {
  const closed = { id: 'closed', quoteNumber: '200000', status: 'fechada', clientName: 'Teste', quoteDate: '2025-01-03',
    statusUpdatedAt: '2025-01-03', closeDetails: { orderNumber: '100000', historicalImport: true, closedAt: '', phone: '555' } };
  const { context, state } = importer({ count: 1, historical: false, existing: [closed] });
  context.updateQuote = async (_, changes) => { state.changes = changes; return { ...closed, ...changes }; };
  context.ensureCustomerFromClosedQuote = async () => {};
  await context.confirmQuotesUpload();
  assert.match(state.message, /Upload concluido/);
  assert.equal(state.changes.closeDetails.historicalImport, true);
  assert.equal(state.changes.closeDetails.closedAt, '');
  assert.equal(state.changes.closeDetails.phone, '555');
});
