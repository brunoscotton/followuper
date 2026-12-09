const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../src/services/trackingRepository.js'), 'utf8')
  .replace(/^import .*;\r?\n/m, '').replace(/export /g, '');

test('tracking reads every page, not just the first 1000 entries', async () => {
  const rows = Array.from({ length: 1505 }, (_, i) => ({ id: String(i), created_at: '2026-12-08' }));
  const context = vm.createContext({ localStorage: { getItem: () => '[]', setItem: () => {} }, supabase: { from: () => {
    const query = { select: () => query, order: () => query, range: async (from, to) => ({ data: rows.slice(from, to + 1) }) };
    return query;
  } } });
  vm.runInContext(source, context);
  assert.equal((await context.loadTrackingEntries()).entries.length, 1505);
});

test('conditional deletion protects manual edits made after preview', async () => {
  let cache = '[{"id":"t"}]';
  let currentVersion = 'changed';
  const filters = {};
  const context = vm.createContext({ localStorage: { getItem: () => cache, setItem: (_, v) => { cache = v; } }, supabase: { from: () => {
    const query = { delete: () => query, eq: (key, value) => { filters[key] = value; return query; },
      select: async () => ({ data: filters.updated_at === currentVersion ? [{ id: 't' }] : [] }) };
    return query;
  } } });
  vm.runInContext(source, context);
  const entry = { id: 't', quoteId: 'q', updatedAt: 'original' };
  assert.equal(await context.deleteUntouchedHistoricalTracking(entry), false);
  assert.equal(JSON.parse(cache).length, 1);
  currentVersion = 'original';
  assert.equal(await context.deleteUntouchedHistoricalTracking(entry), true);
  assert.equal(JSON.parse(cache).length, 0);
  assert.equal(filters.quote_id, 'q');
  assert.equal(filters.status, 'Em andamento');
});
