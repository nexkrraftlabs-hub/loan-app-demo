-- ============================================================================
-- SRS Financial Solutions — Initial Database Schema, Indexes, Triggers & RLS
-- Migration: 202611290001_initial_schema.sql
-- ============================================================================

create extension if not exists pgcrypto with schema extensions;

-- ----------------------------------------------------------------------------
-- 1. Shared Trigger Functions
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. Profiles (Linked to auth.users)
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  username text unique,
  full_name text,
  phone text,
  role text not null default 'customer' check (role in ('customer', 'admin')),
  avatar_url text,
  city text,
  monthly_income numeric(14,2),
  cibil_score int check (cibil_score is null or (cibil_score between 300 and 900)),
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_role on public.profiles (role);
create index if not exists idx_profiles_email on public.profiles (email);

create or replace function public.guard_profile_role_change()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  jwt_role text;
begin
  if new.role is distinct from old.role then
    jwt_role := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
    if current_user not in ('postgres', 'supabase_admin', 'service_role') and jwt_role <> 'admin' then
      raise exception 'Only administrators can change account roles';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists trg_profiles_guard_role on public.profiles;
create trigger trg_profiles_guard_role
  before update on public.profiles
  for each row execute function public.guard_profile_role_change();

-- Auto-create profile when a new auth user signs up
create or replace function public.handle_new_user()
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

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 3. Contact Leads
-- ----------------------------------------------------------------------------
create table if not exists public.contact_leads (
  id uuid primary key default extensions.gen_random_uuid(),
  lead_code text unique not null default ('LD-' || upper(substr(replace(extensions.gen_random_uuid()::text, '-', ''), 1, 6))),
  full_name text not null check (char_length(trim(full_name)) between 2 and 120),
  mobile text not null check (char_length(regexp_replace(mobile, '\D', '', 'g')) between 10 and 15),
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 180),
  service_interested text not null check (char_length(trim(service_interested)) between 2 and 120),
  message text not null check (char_length(trim(message)) between 5 and 2000),
  city text check (city is null or char_length(city) <= 100),
  requested_amount text check (requested_amount is null or char_length(requested_amount) <= 80),
  source text not null default 'popup' check (source in ('popup', 'contact_page', 'housing_loan', 'financial_work', 'statement_analyzer', 'calculator')),
  status text not null default 'New' check (status in ('New', 'Contacted', 'Follow-up', 'Converted', 'Closed')),
  internal_notes text,
  assigned_to uuid references public.profiles (id) on delete set null,
  consent_given boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_contact_leads_status on public.contact_leads (status);
create index if not exists idx_contact_leads_created_at on public.contact_leads (created_at desc);
create index if not exists idx_contact_leads_service on public.contact_leads (service_interested);

drop trigger if exists trg_contact_leads_updated_at on public.contact_leads;
create trigger trg_contact_leads_updated_at
  before update on public.contact_leads
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Statement Uploads & Analysis Records
-- ----------------------------------------------------------------------------
create table if not exists public.statement_uploads (
  id uuid primary key default extensions.gen_random_uuid(),
  upload_code text unique not null default ('UPL-' || upper(substr(replace(extensions.gen_random_uuid()::text, '-', ''), 1, 8))),
  user_id uuid references public.profiles (id) on delete set null,
  customer_name text check (customer_name is null or char_length(customer_name) <= 120),
  customer_contact text check (customer_contact is null or char_length(customer_contact) <= 180),
  contact_consent boolean not null default false,
  file_name text not null check (char_length(trim(file_name)) between 1 and 255),
  file_format text not null check (file_format in ('pdf', 'csv', 'xls', 'xlsx')),
  file_size_bytes bigint check (file_size_bytes is null or file_size_bytes >= 0),
  storage_bucket text,
  storage_path text,
  bank_name text check (bank_name is null or char_length(bank_name) <= 120),
  masked_account text check (masked_account is null or char_length(masked_account) <= 40),
  statement_period_start date,
  statement_period_end date,
  extraction_method text default 'client_parser' check (extraction_method in ('client_parser', 'pdf_text', 'pdf_ocr', 'csv_parser', 'excel_parser', 'sample_dataset')),
  processing_status text not null default 'processing' check (processing_status in ('processing', 'completed', 'partial', 'failed')),
  analysis_status text not null default 'pending' check (analysis_status in ('pending', 'success', 'warning', 'failed')),
  reconciliation_status text default 'unavailable' check (reconciliation_status in ('matched', 'mismatch', 'unavailable')),
  reconciliation_diff numeric(14,2),
  error_message text,
  retention_expires_at timestamptz not null default (now() + interval '30 days'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_statement_uploads_created_at on public.statement_uploads (created_at desc);
create index if not exists idx_statement_uploads_status on public.statement_uploads (analysis_status, processing_status);
create index if not exists idx_statement_uploads_user_id on public.statement_uploads (user_id);
create index if not exists idx_statement_uploads_retention on public.statement_uploads (retention_expires_at) where storage_path is not null;

drop trigger if exists trg_statement_uploads_updated_at on public.statement_uploads;
create trigger trg_statement_uploads_updated_at
  before update on public.statement_uploads
  for each row execute function public.set_updated_at();

create table if not exists public.statement_analysis (
  id uuid primary key default extensions.gen_random_uuid(),
  upload_id uuid not null unique references public.statement_uploads (id) on delete cascade,
  opening_balance numeric(14,2),
  closing_balance numeric(14,2),
  expected_closing_balance numeric(14,2),
  total_credit numeric(14,2) not null default 0,
  total_debit numeric(14,2) not null default 0,
  net_cash_flow numeric(14,2) not null default 0,
  total_transactions int not null default 0,
  credit_count int not null default 0,
  debit_count int not null default 0,
  other_count int not null default 0,
  min_balance numeric(14,2),
  max_balance numeric(14,2),
  abb_amount numeric(14,2),
  abb_method text,
  abb_days int,
  ach_count int not null default 0,
  ach_debit_total numeric(14,2) not null default 0,
  ach_credit_total numeric(14,2) not null default 0,
  return_count int not null default 0,
  return_amount numeric(14,2) not null default 0,
  ecs_count int not null default 0,
  ecs_debit_total numeric(14,2) not null default 0,
  ecs_credit_total numeric(14,2) not null default 0,
  self_transfer_count int not null default 0,
  repeated_group_count int not null default 0,
  monthly_summary jsonb not null default '[]'::jsonb,
  cash_flow_summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_statement_analysis_upload_id on public.statement_analysis (upload_id);

drop trigger if exists trg_statement_analysis_updated_at on public.statement_analysis;
create trigger trg_statement_analysis_updated_at
  before update on public.statement_analysis
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. Website Settings & Branding (Singleton id = 1)
-- ----------------------------------------------------------------------------
create table if not exists public.website_settings (
  id int primary key default 1 check (id = 1),
  website_name text not null,
  tagline text,
  website_description text,
  logo_url text,
  favicon_url text,
  primary_color text not null default '#0F2544',
  secondary_color text not null default '#1E40AF',
  accent_color text not null default '#059669',
  contact_number text not null default '+91 94520 00000',
  whatsapp_number text not null default '+91 94520 00000',
  business_email text not null default 'contact@srsfinancial.in',
  support_email text default 'support@srsfinancial.in',
  office_address text,
  footer_text text,
  disclaimer_text text,
  social_links jsonb not null default '{}'::jsonb,
  hero_heading text,
  hero_description text,
  hero_cta_primary_text text,
  hero_cta_primary_url text,
  hero_cta_secondary_text text,
  hero_cta_secondary_url text,
  partner_count_label text not null default '250+ Banking & Financial Partners',
  partner_disclaimer text not null default 'Banks & Financial Institutions We Work With / Support',
  seo_title text,
  seo_description text,
  statement_retention_days int not null default 30 check (statement_retention_days between 1 and 365),
  show_contact_popup boolean not null default true,
  popup_delay_ms int not null default 4500 check (popup_delay_ms between 1000 and 60000),
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_website_settings_updated_at on public.website_settings;
create trigger trg_website_settings_updated_at
  before update on public.website_settings
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. Financial Services & Products CMS
-- ----------------------------------------------------------------------------
create table if not exists public.services (
  id uuid primary key default extensions.gen_random_uuid(),
  slug text unique not null,
  title text not null check (char_length(trim(title)) >= 2),
  category text not null check (category in ('financial_work', 'housing_loan', 'loan_product', 'credit_card')),
  short_description text not null,
  full_description text,
  benefits jsonb not null default '[]'::jsonb,
  icon_class text default 'fa-solid fa-building-columns',
  cta_label text default 'Enquire Now',
  meta_json jsonb not null default '{}'::jsonb,
  display_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_services_category_active on public.services (category, is_active, display_order);

drop trigger if exists trg_services_updated_at on public.services;
create trigger trg_services_updated_at
  before update on public.services
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 7. FAQs
-- ----------------------------------------------------------------------------
create table if not exists public.faqs (
  id uuid primary key default extensions.gen_random_uuid(),
  category text not null check (char_length(trim(category)) >= 2),
  question text not null check (char_length(trim(question)) >= 5),
  answer text not null check (char_length(trim(answer)) >= 10),
  display_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_faqs_category_active on public.faqs (category, is_active, display_order);

drop trigger if exists trg_faqs_updated_at on public.faqs;
create trigger trg_faqs_updated_at
  before update on public.faqs
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 8. Lending Partners
-- ----------------------------------------------------------------------------
create table if not exists public.lending_partners (
  id uuid primary key default extensions.gen_random_uuid(),
  name text not null check (char_length(trim(name)) >= 2),
  short_name text,
  category text not null default 'Scheduled Commercial Bank',
  logo_url text not null,
  website_url text,
  relationship_label text not null default 'Banks & Financial Institutions We Work With / Support',
  is_verified_partner boolean not null default false,
  display_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_lending_partners_active_order on public.lending_partners (is_active, display_order);

drop trigger if exists trg_lending_partners_updated_at on public.lending_partners;
create trigger trg_lending_partners_updated_at
  before update on public.lending_partners
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 9. Loan Applications (Customer Portal & Admin Tracking)
-- ----------------------------------------------------------------------------
create table if not exists public.loan_applications (
  id uuid primary key default extensions.gen_random_uuid(),
  application_code text unique not null default ('SRS-' || floor(100000 + random() * 900000)::int::text),
  user_id uuid references public.profiles (id) on delete set null,
  applicant_name text not null check (char_length(trim(applicant_name)) >= 2),
  phone text not null check (char_length(regexp_replace(phone, '\D', '', 'g')) between 10 and 15),
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  lender text not null,
  product text not null,
  amount numeric(14,2) not null check (amount > 0),
  employment_type text,
  city text,
  status text not null default 'Under Review' check (status in ('Under Review', 'Approved', 'Disbursed', 'Rejected')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_loan_applications_user_id on public.loan_applications (user_id);
create index if not exists idx_loan_applications_created_at on public.loan_applications (created_at desc);

drop trigger if exists trg_loan_applications_updated_at on public.loan_applications;
create trigger trg_loan_applications_updated_at
  before update on public.loan_applications
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 10. Admin Activity Logs (Immutable Audit Trail)
-- ----------------------------------------------------------------------------
create table if not exists public.admin_activity_logs (
  id uuid primary key default extensions.gen_random_uuid(),
  admin_id uuid references public.profiles (id) on delete set null,
  admin_email text,
  action text not null,
  entity_type text not null,
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_admin_activity_logs_created_at on public.admin_activity_logs (created_at desc);
create index if not exists idx_admin_activity_logs_admin_id on public.admin_activity_logs (admin_id);

-- ----------------------------------------------------------------------------
-- 11. Explicit Privileges & Row Level Security (Least Privilege)
-- ----------------------------------------------------------------------------
grant usage on schema public to anon, authenticated;

-- Revoke broad defaults first
revoke all on all tables in schema public from anon, authenticated;

-- Table-specific SQL grants
grant select on public.website_settings, public.services, public.faqs, public.lending_partners to anon, authenticated;
grant insert, update, delete on public.website_settings, public.services, public.faqs, public.lending_partners to authenticated;

grant insert on public.contact_leads to anon, authenticated;
grant select, update, delete on public.contact_leads to authenticated;

grant insert on public.statement_uploads, public.statement_analysis to anon, authenticated;
grant select, update, delete on public.statement_uploads, public.statement_analysis to authenticated;

grant insert on public.loan_applications to anon, authenticated;
grant select, update, delete on public.loan_applications to authenticated;

grant select, update on public.profiles to authenticated;
grant select, insert on public.admin_activity_logs to authenticated;

-- Enable RLS on ALL tables in public schema
alter table public.profiles enable row level security;
alter table public.contact_leads enable row level security;
alter table public.statement_uploads enable row level security;
alter table public.statement_analysis enable row level security;
alter table public.website_settings enable row level security;
alter table public.services enable row level security;
alter table public.faqs enable row level security;
alter table public.lending_partners enable row level security;
alter table public.loan_applications enable row level security;
alter table public.admin_activity_logs enable row level security;

-- Helper expression used inline: ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin')

-- Profiles policies
create policy profiles_select_own_or_admin on public.profiles
  for select to authenticated
  using (
    id = (select auth.uid())
    or (select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin'
  );

create policy profiles_update_own_or_admin on public.profiles
  for update to authenticated
  using (
    id = (select auth.uid())
    or (select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin'
  )
  with check (
    id = (select auth.uid())
    or (select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin'
  );

-- Contact leads policies
create policy contact_leads_public_insert on public.contact_leads
  for insert to anon, authenticated
  with check (
    status = 'New'
    and internal_notes is null
    and assigned_to is null
    and consent_given = true
  );

create policy contact_leads_admin_select on public.contact_leads
  for select to authenticated
  using ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

create policy contact_leads_admin_update on public.contact_leads
  for update to authenticated
  using ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin')
  with check ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

create policy contact_leads_admin_delete on public.contact_leads
  for delete to authenticated
  using ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

-- Statement uploads policies (NEVER readable by anon!)
create policy statement_uploads_insert on public.statement_uploads
  for insert to anon, authenticated
  with check (
    (user_id is null or user_id = (select auth.uid()))
    and (contact_consent = true or (customer_name is null and customer_contact is null))
  );

create policy statement_uploads_select_own_or_admin on public.statement_uploads
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or (select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin'
  );

create policy statement_uploads_admin_update on public.statement_uploads
  for update to authenticated
  using ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin')
  with check ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

create policy statement_uploads_admin_delete on public.statement_uploads
  for delete to authenticated
  using ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

-- Statement analysis policies (NEVER readable by anon!)
create policy statement_analysis_insert on public.statement_analysis
  for insert to anon, authenticated
  with check (
    exists (
      select 1 from public.statement_uploads u
      where u.id = upload_id
        and (u.user_id is null or u.user_id = (select auth.uid()))
        and u.created_at > now() - interval '15 minutes'
    )
  );

create policy statement_analysis_select_own_or_admin on public.statement_analysis
  for select to authenticated
  using (
    exists (
      select 1 from public.statement_uploads u
      where u.id = upload_id
        and (
          u.user_id = (select auth.uid())
          or (select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin'
        )
    )
  );

create policy statement_analysis_admin_update on public.statement_analysis
  for update to authenticated
  using ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin')
  with check ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

create policy statement_analysis_admin_delete on public.statement_analysis
  for delete to authenticated
  using ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

-- Public CMS tables: website_settings, services, faqs, lending_partners
create policy website_settings_public_read on public.website_settings
  for select to anon, authenticated
  using (id = 1);

create policy website_settings_admin_insert on public.website_settings
  for insert to authenticated
  with check ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

create policy website_settings_admin_update on public.website_settings
  for update to authenticated
  using ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin')
  with check ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

create policy services_public_read on public.services
  for select to anon, authenticated
  using (is_active = true or (select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

create policy services_admin_write on public.services
  for insert to authenticated
  with check ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

create policy services_admin_update on public.services
  for update to authenticated
  using ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin')
  with check ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

create policy services_admin_delete on public.services
  for delete to authenticated
  using ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

create policy faqs_public_read on public.faqs
  for select to anon, authenticated
  using (is_active = true or (select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

create policy faqs_admin_write on public.faqs
  for insert to authenticated
  with check ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

create policy faqs_admin_update on public.faqs
  for update to authenticated
  using ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin')
  with check ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

create policy faqs_admin_delete on public.faqs
  for delete to authenticated
  using ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

create policy lending_partners_public_read on public.lending_partners
  for select to anon, authenticated
  using (is_active = true or (select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

create policy lending_partners_admin_write on public.lending_partners
  for insert to authenticated
  with check ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

create policy lending_partners_admin_update on public.lending_partners
  for update to authenticated
  using ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin')
  with check ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

create policy lending_partners_admin_delete on public.lending_partners
  for delete to authenticated
  using ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

-- Loan applications policies
create policy loan_applications_insert on public.loan_applications
  for insert to anon, authenticated
  with check (
    status = 'Under Review'
    and (user_id is null or user_id = (select auth.uid()))
  );

create policy loan_applications_select_own_or_admin on public.loan_applications
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or (select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin'
  );

create policy loan_applications_admin_update on public.loan_applications
  for update to authenticated
  using ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin')
  with check ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

create policy loan_applications_admin_delete on public.loan_applications
  for delete to authenticated
  using ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

-- Admin activity logs policies
create policy admin_activity_logs_admin_select on public.admin_activity_logs
  for select to authenticated
  using ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin');

create policy admin_activity_logs_admin_insert on public.admin_activity_logs
  for insert to authenticated
  with check (
    (select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin'
    and (admin_id is null or admin_id = (select auth.uid()))
  );

-- ----------------------------------------------------------------------------
-- 12. Admin Login Tracking & Username Lookup RPC (Minimal, Safe)
-- ----------------------------------------------------------------------------
create or replace function public.record_my_login()
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required';
  end if;
  update public.profiles
  set last_login_at = now()
  where id = (select auth.uid());
end;
$$;

grant execute on function public.record_my_login() to authenticated;
