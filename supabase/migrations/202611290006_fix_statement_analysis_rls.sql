-- ============================================================================
-- SRS Financial Solutions — Fix statement_analysis INSERT RLS for anon uploads
-- Migration: 202611290006_fix_statement_analysis_rls.sql
--
-- Because anon intentionally has NO SELECT access to public.statement_uploads,
-- statement_analysis_insert's EXISTS subquery must run inside a tightly-scoped
-- SECURITY DEFINER helper so anon can attach analysis only to a fresh (<15m)
-- anonymous upload without ever being able to SELECT statement_uploads rows.
-- ============================================================================

grant usage on schema private to anon, authenticated;

create or replace function private.can_attach_statement_analysis(
  p_upload_id uuid,
  p_uid uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.statement_uploads u
    where u.id = p_upload_id
      and (
        (p_uid is null and u.user_id is null)
        or (p_uid is not null and (u.user_id is null or u.user_id = p_uid))
      )
      and u.created_at > now() - interval '15 minutes'
  );
$$;

revoke all on function private.can_attach_statement_analysis(uuid, uuid) from public;
grant execute on function private.can_attach_statement_analysis(uuid, uuid) to anon, authenticated;

drop policy if exists statement_analysis_insert on public.statement_analysis;
create policy statement_analysis_insert on public.statement_analysis
  for insert to anon, authenticated
  with check (
    private.can_attach_statement_analysis(upload_id, (select auth.uid()))
  );
