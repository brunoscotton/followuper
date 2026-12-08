const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../src/services/quotesRepository.js'), 'utf8')
  .replace(/^import .*;\r?\n/m, '').replace(/export /g, '');

function repository({ count = 1203, cap = 500, failAt = -1, quotaError = false, local = false } = {}) {
  const data = Array.from({ length: count }, (_, i) => ({ id: `id-${i}`, quote_number: String(i), status: 'fechada', created_at: '2025-01-03' }));
  const state = { cache: '[]', ranges: [], orders: [], batches: [] };
  const supabase = { from(table) {
    assert.equal(table, 'quotes');
    const query = {
      select() { return query; },
      order(key) { state.orders.push(key); return query; },
      range(from, to) {
        state.ranges.push([from, to]);
        return Promise.resolve(from >= failAt && failAt >= 0
          ? { error: new Error('Falha de página') }
          : { data: data.slice(from, Math.min(to + 1, from + cap)) });
      },
      upsert(rows, options) {
        assert.equal(options.onConflict, 'id');
        state.batches.push(rows);
        return { select: async () => ({ data: rows }) };
      },
    };
    return query;
  }};
  const context = vm.createContext({ supabase: local ? null : supabase, localStorage: {
    getItem: () => state.cache,
    setItem: (_, value) => { if (quotaError) throw new Error('QuotaExceeded'); state.cache = value; },
  }});
  vm.runInContext(source, context);
  return { context, state };
}

for (const cap of [500, 200]) {
  test(`loads beyond 1000 rows including lower server cap ${cap} with stable ordering`, async () => {
    const { context, state } = repository({ cap });
    const result = await context.loadQuotes();
    assert.equal(result.quotes.length, 1203);
    assert.equal(result.quotes.at(-1).id, 'id-1202');
    assert.equal(JSON.parse(state.cache).length, 1203);
    assert.ok(state.orders.includes('id'));
    assert.equal(state.ranges.at(-1)[0], 1203);
  });
}

test('page failure does not replace cache with truncated history', async () => {
  const { context, state } = repository({ failAt: 500 });
  state.cache = '[{"id":"old-cache"}]';
  await assert.rejects(context.loadQuotes(), /Falha de página/);
  assert.equal(JSON.parse(state.cache)[0].id, 'old-cache');
});

test('full browser cache never hides cloud history or turns successful cloud writes into failures', async () => {
  const { context } = repository({ quotaError: true });
  assert.equal((await context.loadQuotes()).quotes.length, 1203);
  assert.equal((await context.saveQuotesBatch([{ id: 'restored', status: 'fechada' }]))[0].id, 'restored');
});

test('local mode still reports storage errors instead of falsely claiming to save', async () => {
  const { context } = repository({ quotaError: true, local: true });
  await assert.rejects(context.saveQuotesBatch([{ id: '1' }]), /QuotaExceeded/);
});

test('batch save maps closed orders and enforces maximum batch size', async () => {
  const { context, state } = repository();
  const result = await context.saveQuotesBatch([{ id: '1', quoteNumber: '194308', status: 'fechada', archivedAt: '', closeDetails: { orderNumber: '102312' } }]);
  assert.equal(state.batches[0][0].quote_number, '194308');
  assert.equal(state.batches[0][0].archived_at, null);
  assert.equal(result[0].closeDetails.orderNumber, '102312');
  await assert.rejects(context.saveQuotesBatch(Array(101).fill({ id: '1' })), /100/);
});

test('automatic updates share a maximum of four requests, including after failures', async () => {
  let active = 0;
  let peak = 0;
  let completed = 0;
  const context = vm.createContext({
    localStorage: { getItem: () => '[]', setItem: () => {} },
    supabase: { from: () => ({ update: changes => ({ eq: (_, id) => ({ select: () => ({ single: async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise(resolve => setImmediate(resolve));
      active--;
      completed++;
      if (id === 'bad') return { error: new Error('Failed to fetch') };
      return { data: { id, ...changes } };
    } }) }) }) }) },
  });
  vm.runInContext(source, context);
  const results = await Promise.allSettled(Array.from({ length: 450 }, (_, index) =>
    context.updateQuote(index === 10 ? 'bad' : String(index), { archivedAt: '2026-12-08' })));
  assert.equal(peak, 4);
  assert.equal(completed, 450);
  assert.equal(active, 0);
  assert.equal(results.filter(result => result.status === 'rejected').length, 1);
  assert.equal(results.at(-1).value.id, '449');
  assert.equal((await context.updateQuote('last', { status: 'fechada' })).status, 'fechada');
});
