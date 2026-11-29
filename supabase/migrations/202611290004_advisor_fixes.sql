-- ============================================================================
-- SRS Financial Solutions — Security & Performance Advisor Hardening
-- Migration: 202611290004_advisor_fixes.sql
-- ============================================================================

-- 1. Move SECURITY DEFINER auth trigger function out of exposed public schema
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
drop function if exists public.handle_new_user();

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  assigned_role text;
begin
  assigned_role := case
    when coalesce(new.raw_app_meta_data ->> 'role', '') = 'admin' then 'admin'
    else 'customer'
  end;

  insert into public.profiles (id, email, full_name, phone, role, city, monthly_income, last_login_at)
  values (
    new.id,
    coalesce(new.email, ''),
    nullif(trim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), ''),
    nullif(trim(coalesce(new.raw_user_meta_data ->> 'phone', '')), ''),
    assigned_role,
    nullif(trim(coalesce(new.raw_user_meta_data ->> 'city', '')), ''),
    case
      when (new.raw_user_meta_data ->> 'monthly_income') ~ '^\d+(\.\d+)?$'
      then (new.raw_user_meta_data ->> 'monthly_income')::numeric(14,2)
      else null
    end,
    now()
  )
  on conflict (id) do update
    set email = excluded.email,
        role = assigned_role,
        updated_at = now();

  return new;
end;
$$;

revoke execute on function private.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- 2. Cover remaining foreign keys with indexes
create index if not exists idx_contact_leads_assigned_to on public.contact_leads (assigned_to);
create index if not exists idx_website_settings_updated_by on public.website_settings (updated_by);

-- 3. Optimize auth.jwt() initplan calls in RLS policies across all tables
drop policy if exists profiles_select_own_or_admin on public.profiles;
create policy profiles_select_own_or_admin on public.profiles
  for select to authenticated
  using (
    id = (select auth.uid())
    or coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin'
  );

drop policy if exists profiles_update_own_or_admin on public.profiles;
create policy profiles_update_own_or_admin on public.profiles
  for update to authenticated
  using (
    id = (select auth.uid())
    or coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin'
  )
  with check (
    id = (select auth.uid())
    or coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin'
  );

drop policy if exists contact_leads_admin_select on public.contact_leads;
create policy contact_leads_admin_select on public.contact_leads
  for select to authenticated
  using (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists contact_leads_admin_update on public.contact_leads;
create policy contact_leads_admin_update on public.contact_leads
  for update to authenticated
  using (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin')
  with check (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists contact_leads_admin_delete on public.contact_leads;
create policy contact_leads_admin_delete on public.contact_leads
  for delete to authenticated
  using (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists statement_uploads_select_own_or_admin on public.statement_uploads;
create policy statement_uploads_select_own_or_admin on public.statement_uploads
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin'
  );

drop policy if exists statement_uploads_admin_update on public.statement_uploads;
create policy statement_uploads_admin_update on public.statement_uploads
  for update to authenticated
  using (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin')
  with check (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists statement_uploads_admin_delete on public.statement_uploads;
create policy statement_uploads_admin_delete on public.statement_uploads
  for delete to authenticated
  using (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists statement_analysis_select_own_or_admin on public.statement_analysis;
create policy statement_analysis_select_own_or_admin on public.statement_analysis
  for select to authenticated
  using (
    exists (
      select 1 from public.statement_uploads u
      where u.id = upload_id
        and (
          u.user_id = (select auth.uid())
          or coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin'
        )
    )
  );

drop policy if exists statement_analysis_admin_update on public.statement_analysis;
create policy statement_analysis_admin_update on public.statement_analysis
  for update to authenticated
  using (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin')
  with check (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists statement_analysis_admin_delete on public.statement_analysis;
create policy statement_analysis_admin_delete on public.statement_analysis
  for delete to authenticated
  using (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists website_settings_admin_insert on public.website_settings;
create policy website_settings_admin_insert on public.website_settings
  for insert to authenticated
  with check (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists website_settings_admin_update on public.website_settings;
create policy website_settings_admin_update on public.website_settings
  for update to authenticated
  using (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin')
  with check (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists services_public_read on public.services;
create policy services_public_read on public.services
  for select to anon, authenticated
  using (is_active = true or coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists services_admin_write on public.services;
create policy services_admin_write on public.services
  for insert to authenticated
  with check (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists services_admin_update on public.services;
create policy services_admin_update on public.services
  for update to authenticated
  using (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin')
  with check (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists services_admin_delete on public.services;
create policy services_admin_delete on public.services
  for delete to authenticated
  using (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists faqs_public_read on public.faqs;
create policy faqs_public_read on public.faqs
  for select to anon, authenticated
  using (is_active = true or coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists faqs_admin_write on public.faqs;
create policy faqs_admin_write on public.faqs
  for insert to authenticated
  with check (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists faqs_admin_update on public.faqs;
create policy faqs_admin_update on public.faqs
  for update to authenticated
  using (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin')
  with check (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists faqs_admin_delete on public.faqs;
create policy faqs_admin_delete on public.faqs
  for delete to authenticated
  using (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists lending_partners_public_read on public.lending_partners;
create policy lending_partners_public_read on public.lending_partners
  for select to anon, authenticated
  using (is_active = true or coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists lending_partners_admin_write on public.lending_partners;
create policy lending_partners_admin_write on public.lending_partners
  for insert to authenticated
  with check (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists lending_partners_admin_update on public.lending_partners;
create policy lending_partners_admin_update on public.lending_partners
  for update to authenticated
  using (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin')
  with check (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists lending_partners_admin_delete on public.lending_partners;
create policy lending_partners_admin_delete on public.lending_partners
  for delete to authenticated
  using (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists loan_applications_select_own_or_admin on public.loan_applications;
create policy loan_applications_select_own_or_admin on public.loan_applications
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin'
  );

drop policy if exists loan_applications_admin_update on public.loan_applications;
create policy loan_applications_admin_update on public.loan_applications
  for update to authenticated
  using (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin')
  with check (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists loan_applications_admin_delete on public.loan_applications;
create policy loan_applications_admin_delete on public.loan_applications
  for delete to authenticated
  using (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists admin_activity_logs_admin_select on public.admin_activity_logs;
create policy admin_activity_logs_admin_select on public.admin_activity_logs
  for select to authenticated
  using (coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin');

drop policy if exists admin_activity_logs_admin_insert on public.admin_activity_logs;
create policy admin_activity_logs_admin_insert on public.admin_activity_logs
  for insert to authenticated
  with check (
    coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin'
    and (admin_id is null or admin_id = (select auth.uid()))
  );

-- Also optimize storage policies
drop policy if exists "statements_admin_select" on storage.objects;
create policy "statements_admin_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'statements'
    and coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin'
  );

drop policy if exists "statements_admin_delete" on storage.objects;
create policy "statements_admin_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'statements'
    and coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin'
  );

drop policy if exists "branding_admin_insert" on storage.objects;
create policy "branding_admin_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'branding'
    and coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin'
  );

drop policy if exists "branding_admin_update" on storage.objects;
create policy "branding_admin_update" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'branding'
    and coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin'
  )
  with check (
    bucket_id = 'branding'
    and coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin'
  );

drop policy if exists "branding_admin_delete" on storage.objects;
create policy "branding_admin_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'branding'
    and coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role'), '') = 'admin'
  );
