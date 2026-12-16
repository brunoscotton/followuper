-- Apply once in Supabase SQL Editor before deploying the billing UI.
begin;

alter table public.billing_entries add column if not exists is_pending boolean not null default false;
alter table public.billing_entries add column if not exists pending_finalized boolean not null default false;
alter table public.billing_entries add column if not exists tag_ids jsonb not null default '[]'::jsonb;

create table if not exists public.billing_tags (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 50 and lower(trim(name)) <> 'finalizada'),
  color text not null check (color ~ '^#[0-9a-fA-F]{6}$'),
  created_at timestamptz not null default now()
);
create unique index if not exists billing_tags_name_unique on public.billing_tags (lower(trim(name)));
alter table public.billing_tags enable row level security;
drop policy if exists "Authenticated users can read billing tags" on public.billing_tags;
drop policy if exists "Authenticated users can create billing tags" on public.billing_tags;
create policy "Authenticated users can read billing tags" on public.billing_tags for select to authenticated using (true);
create policy "Authenticated users can create billing tags" on public.billing_tags for insert to authenticated with check (true);
grant select, insert on public.billing_tags to authenticated;
alter table public.billing_tags replica identity full;
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') and not exists (
    select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'billing_tags'
  ) then alter publication supabase_realtime add table public.billing_tags; end if;
end $$;

create or replace function public.replace_billing_entries_with_snapshot(p_seller text, p_rows jsonb, p_upload jsonb)
returns setof public.billing_entries language plpgsql security invoker set search_path = public as $$
declare
  v_previous_entries jsonb;
  v_previous_upload jsonb;
  v_next jsonb;
begin
  if p_seller not in ('Bruno', 'Elton', 'Stephanie') or p_seller is null then raise exception 'Vendedor inválido'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Lista de cobranças inválida'; end if;
  if exists (select 1 from jsonb_array_elements(p_rows) r where r->>'seller' is distinct from p_seller or nullif(r->>'id', '') is null) then
    raise exception 'Cobrança inválida ou de outro vendedor';
  end if;
  if (select count(*) from jsonb_array_elements(p_rows)) <> (select count(distinct r->>'id') from jsonb_array_elements(p_rows) r) then
    raise exception 'Identificadores duplicados no upload';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('billing:' || p_seller, 0));
  perform 1 from public.billing_entries where seller = p_seller for update;
  select coalesce(jsonb_agg(to_jsonb(e) order by e.order_index), '[]'::jsonb) into v_previous_entries
    from public.billing_entries e where e.seller = p_seller;
  select to_jsonb(u) - 'previous_entries' - 'previous_upload' - 'has_snapshot' into v_previous_upload
    from public.billing_uploads u where u.seller = p_seller;

  -- Keep server-side notes, tags and placement, even for an outdated browser.
  with incoming as (
    select * from jsonb_to_recordset(p_rows) as r(id text, seller text, row_key text, row_data jsonb, notes text, order_index integer, created_at timestamptz, updated_at timestamptz)
  ), matched as (
    select r.*, e.id as existing_id, e.notes as saved_notes, e.created_at as saved_created_at, e.is_pending, e.tag_ids
      from incoming r left join lateral (
        select * from public.billing_entries e where e.seller = p_seller and (e.id = r.id or e.row_key = r.row_key)
        order by (e.id = r.id) desc limit 1
      ) e on true
  ), next_rows as (
    select coalesce(r.existing_id, r.id) as id, p_seller as seller, r.row_key, r.row_data,
      coalesce(r.saved_notes, r.notes, '') as notes, coalesce(r.order_index, 0) as order_index,
      coalesce(r.saved_created_at, r.created_at, now()) as created_at, now() as updated_at,
      coalesce(r.is_pending, false) as is_pending, false as pending_finalized, coalesce(r.tag_ids, '[]'::jsonb) as tag_ids
    from matched r
    union all
    select e.id, e.seller, e.row_key, e.row_data, e.notes, e.order_index, e.created_at, now(), true, true, e.tag_ids
    from public.billing_entries e where e.seller = p_seller and e.is_pending
      and not exists (select 1 from matched r where r.existing_id = e.id or r.id = e.id)
  ) select coalesce(jsonb_agg(to_jsonb(n)), '[]'::jsonb) into v_next from next_rows n;

  delete from public.billing_entries where seller = p_seller;
  insert into public.billing_entries (id, seller, row_key, row_data, notes, order_index, created_at, updated_at, is_pending, pending_finalized, tag_ids)
  select id, seller, row_key, row_data, notes, order_index, created_at, updated_at, is_pending, pending_finalized, tag_ids
  from jsonb_to_recordset(v_next) as r(id text, seller text, row_key text, row_data jsonb, notes text, order_index integer, created_at timestamptz, updated_at timestamptz, is_pending boolean, pending_finalized boolean, tag_ids jsonb);

  insert into public.billing_uploads (seller, file_name, user_id, user_email, user_name, entry_count, uploaded_at, previous_entries, previous_upload, has_snapshot)
  values (p_seller, coalesce(p_upload->>'file_name', ''), nullif(p_upload->>'user_id', '')::uuid,
    coalesce(p_upload->>'user_email', ''), coalesce(p_upload->>'user_name', ''), jsonb_array_length(p_rows),
    coalesce((p_upload->>'uploaded_at')::timestamptz, now()), v_previous_entries, v_previous_upload, true)
  on conflict (seller) do update set file_name = excluded.file_name, user_id = excluded.user_id,
    user_email = excluded.user_email, user_name = excluded.user_name, entry_count = excluded.entry_count,
    uploaded_at = excluded.uploaded_at, previous_entries = excluded.previous_entries, previous_upload = excluded.previous_upload, has_snapshot = true;
  return query select * from public.billing_entries where seller = p_seller order by order_index;
end $$;

create or replace function public.restore_last_billing_upload(p_seller text)
returns setof public.billing_entries language plpgsql security invoker set search_path = public as $$
declare v_previous_entries jsonb; v_previous_upload jsonb; v_has_snapshot boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('billing:' || p_seller, 0));
  select previous_entries, previous_upload, has_snapshot into v_previous_entries, v_previous_upload, v_has_snapshot
    from public.billing_uploads where seller = p_seller for update;
  if not found or not coalesce(v_has_snapshot, false) then raise exception 'Não há upload anterior disponível para restauração.'; end if;
  delete from public.billing_entries where seller = p_seller;
  insert into public.billing_entries (id, seller, row_key, row_data, notes, order_index, created_at, updated_at, is_pending, pending_finalized, tag_ids)
  select id, seller, row_key, row_data, notes, order_index, created_at, updated_at, coalesce(is_pending, false), coalesce(pending_finalized, false), coalesce(tag_ids, '[]'::jsonb)
    from jsonb_to_recordset(coalesce(v_previous_entries, '[]'::jsonb)) as r(id text, seller text, row_key text, row_data jsonb, notes text, order_index integer, created_at timestamptz, updated_at timestamptz, is_pending boolean, pending_finalized boolean, tag_ids jsonb);
  if v_previous_upload is null then delete from public.billing_uploads where seller = p_seller;
  else
    update public.billing_uploads set file_name = coalesce(v_previous_upload->>'file_name', ''),
      user_id = nullif(v_previous_upload->>'user_id', '')::uuid, user_email = coalesce(v_previous_upload->>'user_email', ''),
      user_name = coalesce(v_previous_upload->>'user_name', ''), entry_count = coalesce((v_previous_upload->>'entry_count')::integer, 0),
      uploaded_at = coalesce((v_previous_upload->>'uploaded_at')::timestamptz, now()), previous_entries = null, previous_upload = null, has_snapshot = false
      where seller = p_seller;
  end if;
  return query select * from public.billing_entries where seller = p_seller order by order_index;
end $$;

revoke all on function public.replace_billing_entries_with_snapshot(text,jsonb,jsonb) from public;
revoke all on function public.restore_last_billing_upload(text) from public;
grant execute on function public.replace_billing_entries_with_snapshot(text,jsonb,jsonb) to authenticated;
grant execute on function public.restore_last_billing_upload(text) to authenticated;
commit;
