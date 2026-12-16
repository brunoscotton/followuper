const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

test('Postgres migration: pending survives source removal, return, stale clients and restore', { skip: !process.env.PGLITE_MODULE_PATH }, async () => {
  const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE_PATH));
  const db = new PGlite();
  try {
    const schema = fs.readFileSync(path.join(__dirname, '../supabase/schema.sql'), 'utf8');
    const base = schema.slice(schema.indexOf('create table if not exists public.billing_entries'), schema.indexOf('alter table public.billing_entries add column if not exists is_pending'));
    await db.exec('create schema auth; create table auth.users(id uuid primary key); create role authenticated;');
    await db.exec(base);
    const migration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261216_billing_pending_tags.sql'), 'utf8');
    await db.exec(migration);
    await db.exec(migration); // Repeatable migration, preserving existing data.
    await db.exec("grant select,insert,update,delete on public.billing_entries,public.billing_uploads to authenticated; set role authenticated;");
    const tag = (await db.query("insert into billing_tags(name,color) values('Aguardando','#2563eb') returning id")).rows[0];
    const payload = [{ id: 'b', seller: 'Bruno', row_key: 'b', row_data: { Cliente: 'Teste', 'Título Prefixo': 'BOL' }, notes: 'original', order_index: 0 }];
    const upload = async (seller, rows) => (await db.query('select * from replace_billing_entries_with_snapshot($1,$2::jsonb,$3::jsonb)', [seller, JSON.stringify(rows), '{}'])).rows;
    await upload('Bruno', payload);
    await upload('Elton', [{ ...payload[0], id: 'e', seller: 'Elton', row_key: 'e' }]);
    await db.query('update billing_entries set is_pending=true,notes=$1,tag_ids=$2::jsonb where id=$3', ['manual', JSON.stringify([tag.id]), 'b']);
    let rows = await upload('Bruno', payload); // Stale client says normal row with original note.
    assert.equal(rows[0].is_pending, true);
    assert.equal(rows[0].notes, 'manual');
    assert.deepEqual(rows[0].tag_ids, [tag.id]);
    rows = await upload('Bruno', []);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].pending_finalized, true);
    assert.equal((await db.query("select count(*)::int n from billing_entries where seller='Elton'")).rows[0].n, 1);
    rows = (await db.query("select * from restore_last_billing_upload('Bruno')")).rows;
    assert.equal(rows[0].is_pending, true);
    assert.equal(rows[0].pending_finalized, false);
    assert.deepEqual(rows[0].tag_ids, [tag.id]);
    await upload('Bruno', []);
    rows = await upload('Bruno', payload);
    assert.equal(rows[0].is_pending, true);
    assert.equal(rows[0].pending_finalized, false);
    await assert.rejects(upload('Bruno', [{ ...payload[0], seller: 'Elton' }]), /outro vendedor/);
    assert.equal((await db.query("select count(*)::int n from billing_entries where seller='Bruno'")).rows[0].n, 1);
    await assert.rejects(db.query("insert into billing_tags(name,color) values('aguardando','#ffffff')"), /duplicate/);
    await assert.rejects(db.query("insert into billing_tags(name,color) values('FINALIZADA','#ffffff')"), /check constraint/);
  } finally { await db.close(); }
});
