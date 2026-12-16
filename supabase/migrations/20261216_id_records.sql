create table if not exists public.id_records (
  id uuid primary key,
  part_number text not null,
  id_code text not null,
  creation_date date not null,
  quote_number text,
  order_number text,
  created_at timestamptz not null default now(),
  constraint id_records_quote_or_order_check check (
    nullif(trim(coalesce(quote_number, '')), '') is not null
    or nullif(trim(coalesce(order_number, '')), '') is not null
  )
);

alter table public.id_records enable row level security;
drop policy if exists "Authenticated users can read I.D records" on public.id_records;
drop policy if exists "Authenticated users can insert I.D records" on public.id_records;
drop policy if exists "Authenticated users can update I.D records" on public.id_records;
drop policy if exists "Authenticated users can delete I.D records" on public.id_records;
create policy "Authenticated users can read I.D records" on public.id_records for select to authenticated using (true);
create policy "Authenticated users can insert I.D records" on public.id_records for insert to authenticated with check (true);
create policy "Authenticated users can update I.D records" on public.id_records for update to authenticated using (true) with check (true);
create policy "Authenticated users can delete I.D records" on public.id_records for delete to authenticated using (true);
grant select, insert, update, delete on public.id_records to authenticated;
alter table public.id_records replica identity full;

do $$ begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'id_records'
  ) then
    alter publication supabase_realtime add table public.id_records;
  end if;
end $$;
