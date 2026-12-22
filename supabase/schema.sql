-- My Expenses — Multi-user Cloud Sync + Auto-SMS Schema for Supabase (Free Tier)
-- Paste this entire file into Supabase Dashboard -> SQL Editor -> Run.

create extension if not exists pgcrypto with schema extensions;

-- 1. Per-user profile with private secret Auto-SMS webhook token
create table if not exists public.user_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  webhook_token text unique not null default encode(extensions.gen_random_bytes(24), 'hex') check (webhook_token ~ '^[0-9a-f]{48}$'),
  created_at timestamptz not null default now()
);

alter table public.user_profiles enable row level security;

revoke all on table public.user_profiles from anon, public;
grant select, insert, update on table public.user_profiles to authenticated;

drop policy if exists "Users read own profile" on public.user_profiles;
create policy "Users read own profile"
  on public.user_profiles for select
  to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "Users insert own profile" on public.user_profiles;
create policy "Users insert own profile"
  on public.user_profiles for insert
  to authenticated
  with check ((select auth.uid()) = user_id);
drop policy if exists "Users update own profile" on public.user_profiles;
create policy "Users update own profile"
  on public.user_profiles for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Auto-create profile whenever a new user signs up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  insert into public.user_profiles (user_id)
  values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill profiles for any users that already existed before running this SQL
insert into public.user_profiles (user_id)
select id from auth.users
on conflict (user_id) do nothing;

-- Let a signed-in user fetch their profile (creating one if missing)
create or replace function public.get_my_webhook_token()
returns text
language plpgsql
security invoker
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_token text;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  insert into public.user_profiles (user_id)
  values (v_uid)
  on conflict (user_id) do nothing;

  select webhook_token into v_token
  from public.user_profiles
  where user_id = v_uid;

  return v_token;
end;
$$;

-- Let a signed-in user rotate their Auto-SMS link anytime if leaked
create or replace function public.regenerate_webhook_token()
returns text
language plpgsql
security invoker
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_token text;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  v_token := encode(extensions.gen_random_bytes(24), 'hex');

  insert into public.user_profiles (user_id, webhook_token)
  values (v_uid, v_token)
  on conflict (user_id) do update
    set webhook_token = excluded.webhook_token;

  return v_token;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.get_my_webhook_token() from public, anon;
revoke execute on function public.regenerate_webhook_token() from public, anon;
grant execute on function public.get_my_webhook_token() to authenticated;
grant execute on function public.regenerate_webhook_token() to authenticated;

-- 2. Expense groups per user
create table if not exists public.expense_groups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 40),
  created_at timestamptz not null default now()
);

create unique index if not exists expense_groups_user_name_idx
  on public.expense_groups (user_id, lower(name));

alter table public.expense_groups enable row level security;

revoke all on table public.expense_groups from anon, public;
grant select, insert, update, delete on table public.expense_groups to authenticated;

drop policy if exists "Users manage own groups" on public.expense_groups;
drop policy if exists "Users select own groups" on public.expense_groups;
drop policy if exists "Users insert own groups" on public.expense_groups;
drop policy if exists "Users update own groups" on public.expense_groups;
drop policy if exists "Users delete own groups" on public.expense_groups;
create policy "Users select own groups"
  on public.expense_groups for select
  to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users insert own groups"
  on public.expense_groups for insert
  to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Users update own groups"
  on public.expense_groups for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "Users delete own groups"
  on public.expense_groups for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- 3. Expenses per user (supports manual, pasted SMS, and auto-SMS)
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  client_id text,
  amount numeric(12,2) not null check (amount > 0),
  category text not null check (category in (
    'Food','Transport','Shopping','Rent & Bills','Entertainment','Health','Travel','Other'
  )),
  note text not null default '',
  group_name text not null default '',
  date date not null default current_date,
  source text not null default 'manual' check (source in ('manual','sms','paste')),
  bank text not null default '',
  merchant text not null default '',
  sms_hash text,
  created_at timestamptz not null default now()
);

create index if not exists expenses_user_date_idx
  on public.expenses (user_id, date desc, created_at desc);

create unique index if not exists expenses_user_client_id_idx
  on public.expenses (user_id, client_id)
  where client_id is not null;

create unique index if not exists expenses_user_sms_hash_idx
  on public.expenses (user_id, sms_hash)
  where sms_hash is not null;

alter table public.expenses enable row level security;

revoke all on table public.expenses from anon, public;
grant select, insert, update, delete on table public.expenses to authenticated;

drop policy if exists "Users manage own expenses" on public.expenses;
drop policy if exists "Users select own expenses" on public.expenses;
drop policy if exists "Users insert own expenses" on public.expenses;
drop policy if exists "Users update own expenses" on public.expenses;
drop policy if exists "Users delete own expenses" on public.expenses;
create policy "Users select own expenses"
  on public.expenses for select
  to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users insert own expenses"
  on public.expenses for insert
  to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Users update own expenses"
  on public.expenses for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "Users delete own expenses"
  on public.expenses for delete
  to authenticated
  using ((select auth.uid()) = user_id);
