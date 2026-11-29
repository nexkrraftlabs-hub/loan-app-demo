-- ============================================================================
-- SRS Financial Solutions — Sync app_metadata.role -> public.profiles.role
-- Migration: 202611290005_sync_admin_profile_role.sql
-- ============================================================================

create or replace function private.sync_profile_role_from_auth()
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

  update public.profiles
  set role = assigned_role,
      email = coalesce(new.email, email),
      updated_at = now()
  where id = new.id;

  return new;
end;
$$;

revoke execute on function private.sync_profile_role_from_auth() from public, anon, authenticated;

drop trigger if exists on_auth_user_updated_role on auth.users;
create trigger on_auth_user_updated_role
  after update of raw_app_meta_data, email on auth.users
  for each row execute function private.sync_profile_role_from_auth();

-- Backfill any existing users whose app_metadata role is admin
update public.profiles p
set role = 'admin',
    username = coalesce(p.username, 'admin'),
    updated_at = now()
from auth.users u
where p.id = u.id
  and coalesce(u.raw_app_meta_data ->> 'role', '') = 'admin';
