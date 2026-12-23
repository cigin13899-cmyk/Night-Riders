-- NIGHT RIDERS database schema for Supabase (PostgreSQL)
create extension if not exists pgcrypto;
create table if not exists public.profiles (
 id uuid primary key references auth.users(id) on delete cascade,
 display_name text not null default 'Novi član' check (char_length(display_name) <= 40),
 city text not null default '' check (char_length(city) <= 60),
 bio text not null default '' check (char_length(bio) <= 500),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.cars (
 user_id uuid primary key references auth.users(id) on delete cascade,
 make_model text not null default '' check (char_length(make_model) <= 80),
 year int check (year between 1950 and 2100),
 engine text not null default '' check (char_length(engine) <= 80),
 updated_at timestamptz not null default now()
);
create table if not exists public.events (
 id uuid primary key default gen_random_uuid(),
 organizer_id uuid not null references auth.users(id) on delete cascade,
 organizer_name text not null default 'Član NIGHT RIDERS',
 title text not null check (char_length(title) between 2 and 90),
 city text not null check (char_length(city) between 2 and 120),
 starts_at timestamptz not null,
 description text not null default '' check (char_length(description) <= 800),
 status text not null default 'published' check (status in ('published','cancelled')),
 created_at timestamptz not null default now()
);
create table if not exists public.event_attendees (
 event_id uuid not null references public.events(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now(), primary key(event_id,user_id)
);
create table if not exists public.live_locations (
 user_id uuid primary key references auth.users(id) on delete cascade,
 lat_approx double precision not null check(lat_approx between 35 and 48),
 lon_approx double precision not null check(lon_approx between 15 and 25),
 updated_at timestamptz not null default now(), expires_at timestamptz not null
);
create index if not exists events_starts_at_idx on public.events(starts_at);
create index if not exists live_locations_expiry_idx on public.live_locations(expires_at);

alter table public.profiles enable row level security;
alter table public.cars enable row level security;
alter table public.events enable row level security;
alter table public.event_attendees enable row level security;
alter table public.live_locations enable row level security;

-- Public read-only browsing for profiles, cars and published events.
drop policy if exists "profiles public read" on public.profiles;
create policy "profiles public read" on public.profiles for select using (true);
drop policy if exists "profiles owner insert" on public.profiles;
create policy "profiles owner insert" on public.profiles for insert to authenticated with check (auth.uid()=id);
drop policy if exists "profiles owner update" on public.profiles;
create policy "profiles owner update" on public.profiles for update to authenticated using (auth.uid()=id) with check (auth.uid()=id);
drop policy if exists "cars public read" on public.cars;
create policy "cars public read" on public.cars for select using (true);
drop policy if exists "cars owner write" on public.cars;
create policy "cars owner write" on public.cars for all to authenticated using (auth.uid()=user_id) with check (auth.uid()=user_id);
drop policy if exists "events public read" on public.events;
create policy "events public read" on public.events for select using (status='published');
drop policy if exists "events member create" on public.events;
create policy "events member create" on public.events for insert to authenticated with check (auth.uid()=organizer_id);
drop policy if exists "events owner update" on public.events;
create policy "events owner update" on public.events for update to authenticated using (auth.uid()=organizer_id) with check (auth.uid()=organizer_id);
drop policy if exists "events owner delete" on public.events;
create policy "events owner delete" on public.events for delete to authenticated using (auth.uid()=organizer_id);
-- Only signed-in members can view attendees and join.
drop policy if exists "attendees member read" on public.event_attendees;
create policy "attendees member read" on public.event_attendees for select to authenticated using (true);
drop policy if exists "attendees self join" on public.event_attendees;
create policy "attendees self join" on public.event_attendees for insert to authenticated with check (auth.uid()=user_id);
drop policy if exists "attendees self leave" on public.event_attendees;
create policy "attendees self leave" on public.event_attendees for delete to authenticated using (auth.uid()=user_id);
-- Approximate LIVE locations are visible only to authenticated members; users can only manage their own.
drop policy if exists "live member read" on public.live_locations;
create policy "live member read" on public.live_locations for select to authenticated using (expires_at>now());
drop policy if exists "live owner write" on public.live_locations;
create policy "live owner write" on public.live_locations for all to authenticated using (auth.uid()=user_id) with check (auth.uid()=user_id and expires_at <= now()+interval '5 minutes' and expires_at > now());

-- Create a profile row automatically after sign-up.
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path=public as $$
begin insert into public.profiles(id,display_name) values(new.id,coalesce(new.raw_user_meta_data->>'display_name','Novi član')); return new; end; $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute procedure public.handle_new_user();
