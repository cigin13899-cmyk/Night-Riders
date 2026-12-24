-- NIGHT RIDERS SOCIAL — pokrenuti jednom u Supabase SQL Editor-u.
-- Fotografije koriste postojeći javni bucket member-media.

create table if not exists public.social_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  body text not null default '' check (char_length(body) <= 1000),
  image_path text,
  created_at timestamptz not null default now(),
  constraint social_posts_content_check check (
    char_length(trim(body)) > 0 or image_path is not null
  )
);

create table if not exists public.social_post_likes (
  post_id uuid not null references public.social_posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table if not exists public.social_post_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.social_posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(trim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);

create index if not exists social_posts_created_at_idx
  on public.social_posts(created_at desc);
create index if not exists social_post_comments_post_created_idx
  on public.social_post_comments(post_id, created_at);

alter table public.social_posts enable row level security;
alter table public.social_post_likes enable row level security;
alter table public.social_post_comments enable row level security;

drop policy if exists "social posts public read" on public.social_posts;
create policy "social posts public read" on public.social_posts
  for select using (true);
drop policy if exists "social posts member create" on public.social_posts;
create policy "social posts member create" on public.social_posts
  for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists "social posts owner delete" on public.social_posts;
create policy "social posts owner delete" on public.social_posts
  for delete to authenticated using (auth.uid() = user_id);

drop policy if exists "social likes public read" on public.social_post_likes;
create policy "social likes public read" on public.social_post_likes
  for select using (true);
drop policy if exists "social likes self insert" on public.social_post_likes;
create policy "social likes self insert" on public.social_post_likes
  for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists "social likes self delete" on public.social_post_likes;
create policy "social likes self delete" on public.social_post_likes
  for delete to authenticated using (auth.uid() = user_id);

drop policy if exists "social comments public read" on public.social_post_comments;
create policy "social comments public read" on public.social_post_comments
  for select using (true);
drop policy if exists "social comments member create" on public.social_post_comments;
create policy "social comments member create" on public.social_post_comments
  for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists "social comments owner delete" on public.social_post_comments;
create policy "social comments owner delete" on public.social_post_comments
  for delete to authenticated using (auth.uid() = user_id);

-- Bucket je već korišćen za fotografije profila i NIGHT GARAGE.
insert into storage.buckets (id, name, public)
values ('member-media', 'member-media', true)
on conflict (id) do update set public = true;

drop policy if exists "social media public read" on storage.objects;
create policy "social media public read" on storage.objects
  for select using (bucket_id = 'member-media');

drop policy if exists "social media member upload" on storage.objects;
create policy "social media member upload" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'member-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "social media owner delete" on storage.objects;
create policy "social media owner delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'member-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
