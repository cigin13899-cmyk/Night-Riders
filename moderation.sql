-- NIGHT RIDERS — prijava sadržaja i blokiranje članova
-- Pokrenuti jednom u Supabase SQL Editor-u.

create table if not exists public.user_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reported_user_id uuid references auth.users(id) on delete set null,
  content_type text not null check (content_type in ('profile','social_post','chat_message','comment','meetup')),
  content_id text,
  reason text not null check (char_length(trim(reason)) between 3 and 500),
  status text not null default 'open' check (status in ('open','reviewing','resolved','dismissed')),
  created_at timestamptz not null default now()
);
create index if not exists user_reports_created_at_idx on public.user_reports(created_at desc);
create index if not exists user_reports_status_idx on public.user_reports(status);

create table if not exists public.blocked_users (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_user_id),
  constraint blocked_users_no_self_block check (blocker_id <> blocked_user_id)
);

alter table public.user_reports enable row level security;
alter table public.blocked_users enable row level security;

drop policy if exists "users can submit reports" on public.user_reports;
create policy "users can submit reports" on public.user_reports
  for insert to authenticated with check (auth.uid() = reporter_id);

drop policy if exists "users can read own reports" on public.user_reports;
create policy "users can read own reports" on public.user_reports
  for select to authenticated using (auth.uid() = reporter_id);

drop policy if exists "users can read own blocks" on public.blocked_users;
create policy "users can read own blocks" on public.blocked_users
  for select to authenticated using (auth.uid() = blocker_id);

drop policy if exists "users can block others" on public.blocked_users;
create policy "users can block others" on public.blocked_users
  for insert to authenticated with check (auth.uid() = blocker_id and auth.uid() <> blocked_user_id);

drop policy if exists "users can unblock others" on public.blocked_users;
create policy "users can unblock others" on public.blocked_users
  for delete to authenticated using (auth.uid() = blocker_id);
