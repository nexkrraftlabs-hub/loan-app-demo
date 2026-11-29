-- ============================================================================
-- SRS Financial Solutions — Storage Buckets, Strict RLS & Retention Policy
-- Migration: 202611290002_storage_and_retention.sql
-- ============================================================================

-- 1. Private Bank Statements Bucket (NEVER public!)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'statements',
  'statements',
  false,
  20971520, -- 20 MB limit
  array[
    'application/pdf',
    'text/csv',
    'application/csv',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]
)
on conflict (id) do update
  set public = false,
      file_size_limit = 20971520,
      allowed_mime_types = excluded.allowed_mime_types;

-- 2. Public Website Branding & Partner Logos Bucket (Read public, Admin write)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'branding',
  'branding',
  true,
  2097152, -- 2 MB limit
  array[
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/svg+xml',
    'image/x-icon',
    'image/vnd.microsoft.icon'
  ]
)
on conflict (id) do update
  set public = true,
      file_size_limit = 2097152,
      allowed_mime_types = excluded.allowed_mime_types;

-- ----------------------------------------------------------------------------
-- Storage Object Policies (Clean idempotent drop & create)
-- ----------------------------------------------------------------------------
drop policy if exists "statements_visitor_insert" on storage.objects;
drop policy if exists "statements_admin_select" on storage.objects;
drop policy if exists "statements_admin_delete" on storage.objects;
drop policy if exists "branding_public_select" on storage.objects;
drop policy if exists "branding_admin_insert" on storage.objects;
drop policy if exists "branding_admin_update" on storage.objects;
drop policy if exists "branding_admin_delete" on storage.objects;

-- Visitors/customers may ONLY upload (INSERT, no upsert/overwrite, no SELECT!) to consented folder
create policy "statements_visitor_insert" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'statements'
    and (storage.foldername(name))[1] = 'consented'
  );

-- Only authenticated admins may read / generate short-lived signed URLs for statements
create policy "statements_admin_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'statements'
    and (select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin'
  );

-- Only authenticated admins may delete statement files
create policy "statements_admin_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'statements'
    and (select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin'
  );

-- Branding assets: anyone can view public logos/favicons; only admins can upload/replace/delete
create policy "branding_public_select" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'branding');

create policy "branding_admin_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'branding'
    and (select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin'
  );

create policy "branding_admin_update" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'branding'
    and (select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin'
  )
  with check (
    bucket_id = 'branding'
    and (select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin'
  );

create policy "branding_admin_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'branding'
    and (select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin'
  );

-- ----------------------------------------------------------------------------
-- Retention Cleanup Helper (Admin-Triggered or Scheduled Purge)
-- ----------------------------------------------------------------------------
create or replace function public.purge_expired_statement_records()
returns table(deleted_uploads int, expired_storage_paths text[])
language plpgsql
security invoker
set search_path = ''
as $$
declare
  paths text[];
  del_count int;
begin
  if (select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) <> 'admin' then
    raise exception 'Administrator privileges required to purge expired records';
  end if;

  select coalesce(array_agg(storage_path), '{}')
    into paths
  from public.statement_uploads
  where retention_expires_at <= now()
    and storage_path is not null;

  delete from public.statement_uploads
  where retention_expires_at <= now();

  get diagnostics del_count = row_count;
  return query select del_count, paths;
end;
$$;

grant execute on function public.purge_expired_statement_records() to authenticated;
