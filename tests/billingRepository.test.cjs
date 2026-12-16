const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { randomUUID } = require('node:crypto');
const source = fs.readFileSync(path.join(__dirname, '../src/services/billingRepository.js'), 'utf8');
async function repo(supabase = null) {
  const workflow = await import('../src/services/billingWorkflow.js');
  const storage = new Map(); const module = { exports: {} };
  const context = vm.createContext({ module, exports: module.exports, crypto: { randomUUID }, console,
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    require: key => key === './supabaseClient' ? { supabase } : workflow });
  vm.runInContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return { api: module.exports, storage };
}

test('local move, tags, missing upload and restore preserve workflow and other sellers', async () => {
  const { api, storage } = await repo();
  const first = await api.replaceBillingEntriesForSellerWithSnapshot('Bruno', [{ rowKey: 'b', rowData: { Cliente: 'A' } }], { fileName: 'first.xlsx' });
  const entry = first.entries[0];
  const tag = await api.createBillingTag('Aguardando', '#2563eb');
  await api.updateBillingEntry(entry.id, { isPending: true, notes: 'Observação', tagIds: [tag.id] });
  await api.replaceBillingEntriesForSellerWithSnapshot('Elton', [{ rowKey: 'e', rowData: { Cliente: 'E' } }], { fileName: 'e.xlsx' });
  const result = await api.replaceBillingEntriesForSellerWithSnapshot('Bruno', [], { fileName: 'empty.xlsx' });
  assert.equal(result.entries[0].pendingFinalized, true);
  assert.equal(result.upload.entryCount, 0);
  const restored = await api.restoreLastBillingUpload('Bruno');
  assert.equal(restored.entries[0].isPending, true);
  assert.equal(restored.entries[0].pendingFinalized, false);
  assert.equal(restored.entries[0].notes, 'Observação');
  assert.equal(restored.entries[0].tagIds[0], tag.id);
  const loaded = await api.loadBillingEntries();
  assert.equal(loaded.entries.length, 2);
  assert.equal(loaded.tags.length, 1);
  await api.deleteBillingEntry(entry.id);
  assert.equal((await api.loadBillingEntries()).tags.length, 1, 'catalog survives unassigned/deleted entries');
  await assert.rejects(api.createBillingTag('aguardando', '#ff0000'), /Já existe/);
  assert.ok(storage.size > 0);
});

test('cloud reads all 1205 entries and maps workflow metadata', async () => {
  const rows = Array.from({ length: 1205 }, (_, i) => ({ id: String(i), seller: 'Bruno', row_key: String(i), is_pending: true, pending_finalized: true, tag_ids: ['tag'] }));
  const supabase = { from: table => {
    const query = { select: () => query, order: () => query,
      range: async (start, end) => ({ data: table === 'billing_entries' ? rows.slice(start, end + 1) : [] }),
      then: resolve => resolve({ data: [] }) };
    return query;
  } };
  const { api } = await repo(supabase);
  const loaded = await api.loadBillingEntries();
  assert.equal(loaded.entries.length, 1205);
  assert.equal(loaded.entries[1204].isPending, true);
  assert.equal(loaded.entries[1204].pendingFinalized, true);
  assert.equal(loaded.entries[1204].tagIds[0], 'tag');
});

test('unmigrated database refuses upload before calling replacement RPC', async () => {
  let called = false;
  const supabase = { from: () => ({ select: () => ({ limit: async () => ({ error: { code: '42703' } }) }) }), rpc: () => { called = true; } };
  const { api } = await repo(supabase);
  await assert.rejects(api.replaceBillingEntriesForSellerWithSnapshot('Bruno', [], {}), /migração/);
  assert.equal(called, false);
});
