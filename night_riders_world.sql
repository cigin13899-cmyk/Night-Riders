-- NIGHT RIDERS WORLD: dodatni moduli platforme
-- Pokrenuti jednom u Supabase SQL Editor-u nakon objavljivanja ove verzije.
-- Sve tabele imaju RLS; javno čitanje sadržaja, pisanje samo prijavljenih vlasnika.

create table if not exists public.nr_clubs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 3 and 60),
  city text not null default '' check (char_length(city) <= 80),
  category text not null default 'general' check (category in ('general','brand','model','city','tuning')),
  description text not null default '' check (char_length(description) <= 1000),
  created_at timestamptz not null default now()
);
create table if not exists public.nr_club_members (
  club_id uuid not null references public.nr_clubs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (club_id,user_id)
);
create table if not exists public.nr_builds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 3 and 80),
  make_model text not null default '' check (char_length(make_model) <= 100),
  description text not null default '' check (char_length(description) <= 1500),
  created_at timestamptz not null default now()
);
create table if not exists public.nr_build_updates (
  id uuid primary key default gen_random_uuid(),
  build_id uuid not null references public.nr_builds(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 2 and 100),
  details text not null default '' check (char_length(details) <= 1500),
  cost numeric(12,2) check (cost is null or cost >= 0),
  created_at timestamptz not null default now()
);
create table if not exists public.nr_battle_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 3 and 80),
  make_model text not null default '' check (char_length(make_model) <= 100),
  image_path text not null,
  description text not null default '' check (char_length(description) <= 800),
  status text not null default 'open' check (status in ('open','closed')),
  created_at timestamptz not null default now()
);
create table if not exists public.nr_battle_votes (
  entry_id uuid not null references public.nr_battle_entries(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (entry_id,user_id)
);
create table if not exists public.nr_routes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 3 and 100),
  city text not null default '' check (char_length(city) <= 80),
  start_point text not null check (char_length(trim(start_point)) between 2 and 120),
  end_point text not null check (char_length(trim(end_point)) between 2 and 120),
  description text not null default '' check (char_length(description) <= 1200),
  distance_km numeric(8,1) check (distance_km is null or distance_km between 0 and 10000),
  created_at timestamptz not null default now()
);
create table if not exists public.nr_help_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  city text not null default '' check (char_length(city) <= 80),
  category text not null default 'other' check (category in ('breakdown','mechanic','parts','advice','other')),
  title text not null check (char_length(trim(title)) between 3 and 100),
  details text not null check (char_length(trim(details)) between 5 and 1500),
  status text not null default 'open' check (status in ('open','resolved','closed')),
  created_at timestamptz not null default now()
);
create table if not exists public.nr_market_listings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  listing_type text not null check (listing_type in ('car','part','wheels','tyres','accessory','service')),
  title text not null check (char_length(trim(title)) between 3 and 100),
  description text not null default '' check (char_length(description) <= 1500),
  price numeric(12,2) check (price is null or price >= 0),
  city text not null default '' check (char_length(city) <= 80),
  contact text not null default '' check (char_length(contact) <= 120),
  status text not null default 'active' check (status in ('active','sold','closed')),
  created_at timestamptz not null default now()
);
create table if not exists public.nr_stories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  body text not null default '' check (char_length(body) <= 300),
  image_path text,
  expires_at timestamptz not null default (now() + interval '24 hours'),
  created_at timestamptz not null default now(),
  constraint nr_story_content check (char_length(trim(body)) > 0 or image_path is not null)
);
create table if not exists public.nr_achievements (
  id text primary key,
  title text not null,
  description text not null default '',
  icon text not null default '🏁'
);
create table if not exists public.nr_user_achievements (
  user_id uuid not null references auth.users(id) on delete cascade,
  achievement_id text not null references public.nr_achievements(id) on delete cascade,
  awarded_at timestamptz not null default now(),
  primary key (user_id,achievement_id)
);

create index if not exists nr_clubs_created_idx on public.nr_clubs(created_at desc);
create index if not exists nr_builds_created_idx on public.nr_builds(created_at desc);
create index if not exists nr_battles_created_idx on public.nr_battle_entries(created_at desc);
create index if not exists nr_routes_created_idx on public.nr_routes(created_at desc);
create index if not exists nr_help_created_idx on public.nr_help_requests(created_at desc);
create index if not exists nr_market_created_idx on public.nr_market_listings(created_at desc);
create index if not exists nr_stories_expiry_idx on public.nr_stories(expires_at);

alter table public.nr_clubs enable row level security;
alter table public.nr_club_members enable row level security;
alter table public.nr_builds enable row level security;
alter table public.nr_build_updates enable row level security;
alter table public.nr_battle_entries enable row level security;
alter table public.nr_battle_votes enable row level security;
alter table public.nr_routes enable row level security;
alter table public.nr_help_requests enable row level security;
alter table public.nr_market_listings enable row level security;
alter table public.nr_stories enable row level security;
alter table public.nr_achievements enable row level security;
alter table public.nr_user_achievements enable row level security;

drop policy if exists nr_clubs_read on public.nr_clubs;
create policy nr_clubs_read on public.nr_clubs for select using (true);
drop policy if exists nr_clubs_insert on public.nr_clubs;
create policy nr_clubs_insert on public.nr_clubs for insert to authenticated with check (auth.uid() = owner_id);
drop policy if exists nr_clubs_update on public.nr_clubs;
create policy nr_clubs_update on public.nr_clubs for update to authenticated using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
drop policy if exists nr_clubs_delete on public.nr_clubs;
create policy nr_clubs_delete on public.nr_clubs for delete to authenticated using (auth.uid() = owner_id);

drop policy if exists nr_club_members_read on public.nr_club_members;
create policy nr_club_members_read on public.nr_club_members for select using (true);
drop policy if exists nr_club_members_join on public.nr_club_members;
create policy nr_club_members_join on public.nr_club_members for insert to authenticated with check (auth.uid() = user_id and exists(select 1 from public.nr_clubs c where c.id=club_id));
drop policy if exists nr_club_members_leave on public.nr_club_members;
create policy nr_club_members_leave on public.nr_club_members for delete to authenticated using (auth.uid() = user_id);

-- Za sadržaje korisnika omogućeno je javno čitanje, ali samo vlasnik može da menja/uklanja.
do $$
declare t text;
begin
 foreach t in array array['nr_builds','nr_battle_entries','nr_routes','nr_help_requests','nr_market_listings','nr_stories'] loop
   execute format('drop policy if exists %I on public.%I', t||'_read', t);
   execute format('create policy %I on public.%I for select using (true)', t||'_read', t);
   execute format('drop policy if exists %I on public.%I', t||'_insert', t);
   execute format('create policy %I on public.%I for insert to authenticated with check (auth.uid() = user_id)', t||'_insert', t);
   execute format('drop policy if exists %I on public.%I', t||'_update', t);
   execute format('create policy %I on public.%I for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id)', t||'_update', t);
   execute format('drop policy if exists %I on public.%I', t||'_delete', t);
   execute format('create policy %I on public.%I for delete to authenticated using (auth.uid() = user_id)', t||'_delete', t);
 end loop;
end $$;

drop policy if exists nr_build_updates_read on public.nr_build_updates;
create policy nr_build_updates_read on public.nr_build_updates for select using (true);
drop policy if exists nr_build_updates_insert on public.nr_build_updates;
create policy nr_build_updates_insert on public.nr_build_updates for insert to authenticated with check (
 auth.uid() = user_id and exists(select 1 from public.nr_builds b where b.id=build_id and b.user_id=auth.uid())
);
drop policy if exists nr_build_updates_delete on public.nr_build_updates;
create policy nr_build_updates_delete on public.nr_build_updates for delete to authenticated using (auth.uid() = user_id);

drop policy if exists nr_battle_votes_read on public.nr_battle_votes;
create policy nr_battle_votes_read on public.nr_battle_votes for select using (true);
drop policy if exists nr_battle_votes_insert on public.nr_battle_votes;
create policy nr_battle_votes_insert on public.nr_battle_votes for insert to authenticated with check (
 auth.uid() = user_id and exists(select 1 from public.nr_battle_entries e where e.id=entry_id and e.user_id <> auth.uid() and e.status='open')
);
drop policy if exists nr_battle_votes_delete on public.nr_battle_votes;
create policy nr_battle_votes_delete on public.nr_battle_votes for delete to authenticated using (auth.uid() = user_id);

drop policy if exists nr_achievements_read on public.nr_achievements;
create policy nr_achievements_read on public.nr_achievements for select using (true);
drop policy if exists nr_user_achievements_read on public.nr_user_achievements;
create policy nr_user_achievements_read on public.nr_user_achievements for select using (true);

insert into public.nr_achievements(id,title,description,icon) values
 ('first_meet','Prvi susret','Prisustvovao prvom okupljanju','🏁'),
 ('meet_10','Veteran okupljanja','Prisustvovao na 10 okupljanja','🏆'),
 ('first_build','Prvi projekat','Objavio prvi NIGHT BUILD projekat','🔧'),
 ('first_route','Road Captain','Podelio prvu vozačku rutu','🗺️'),
 ('first_battle','Show & Shine','Učestvovao u NIGHT BATTLE','⚡'),
 ('crew_founder','Osnivač ekipe','Osnovao NIGHT CLUB','👑')
on conflict (id) do update set title=excluded.title,description=excluded.description,icon=excluded.icon;

-- Automatsko uklanjanje isteka storija radi se pri čitanju u aplikaciji; ne traži cron.
