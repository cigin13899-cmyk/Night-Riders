-- NIGHT RIDERS: FRIENDS + PRIVATE MESSAGES
-- Pokrenuti jednom u Supabase SQL Editor-u. Ne menja postojeći javni NIGHT CHAT.

create table if not exists public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted','declined','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint friend_requests_no_self check (requester_id <> recipient_id)
);

create unique index if not exists friend_requests_one_pending_direction
  on public.friend_requests(requester_id, recipient_id) where status = 'pending';
create index if not exists friend_requests_recipient_pending
  on public.friend_requests(recipient_id, created_at desc) where status = 'pending';

create table if not exists public.friendships (
  user_low uuid not null references auth.users(id) on delete cascade,
  user_high uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_low, user_high),
  constraint friendships_canonical_pair check (user_low < user_high)
);

create table if not exists public.private_conversations (
  id uuid primary key default gen_random_uuid(),
  user_low uuid not null references auth.users(id) on delete cascade,
  user_high uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint private_conversations_canonical_pair check (user_low < user_high),
  unique (user_low, user_high)
);

create table if not exists public.private_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.private_conversations(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists private_messages_conversation_created
  on public.private_messages(conversation_id, created_at desc);

alter table public.friend_requests enable row level security;
alter table public.friendships enable row level security;
alter table public.private_conversations enable row level security;
alter table public.private_messages enable row level security;

drop policy if exists "friend requests participants read" on public.friend_requests;
create policy "friend requests participants read" on public.friend_requests
  for select to authenticated
  using (auth.uid() = requester_id or auth.uid() = recipient_id);

drop policy if exists "friend requests requester insert" on public.friend_requests;
create policy "friend requests requester insert" on public.friend_requests
  for insert to authenticated
  with check (
    auth.uid() = requester_id
    and requester_id <> recipient_id
    and not exists (
      select 1 from public.blocked_users b
      where (b.blocker_id = requester_id and b.blocked_user_id = recipient_id)
         or (b.blocker_id = recipient_id and b.blocked_user_id = requester_id)
    )
    and not exists (
      select 1 from public.friendships f
      where f.user_low = least(requester_id, recipient_id)
        and f.user_high = greatest(requester_id, recipient_id)
    )
  );

drop policy if exists "recipient can respond to friend request" on public.friend_requests;
create policy "recipient can respond to friend request" on public.friend_requests
  for update to authenticated
  using (auth.uid() = recipient_id and status = 'pending')
  with check (auth.uid() = recipient_id and status in ('accepted','declined'));

drop policy if exists "requester can cancel pending request" on public.friend_requests;
create policy "requester can cancel pending request" on public.friend_requests
  for update to authenticated
  using (auth.uid() = requester_id and status = 'pending')
  with check (auth.uid() = requester_id and status = 'cancelled');

create or replace function public.nr_friend_request_sync()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.requester_id <> old.requester_id or new.recipient_id <> old.recipient_id then
    raise exception 'Učesnici zahteva ne mogu biti promenjeni.';
  end if;
  if new.status not in ('accepted','declined','cancelled') then
    raise exception 'Nedozvoljena promena statusa zahteva.';
  end if;
  if new.status = 'accepted' and old.status = 'pending' then
    insert into public.friendships(user_low, user_high)
    values (least(new.requester_id, new.recipient_id), greatest(new.requester_id, new.recipient_id))
    on conflict do nothing;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists nr_friend_request_sync_trigger on public.friend_requests;
create trigger nr_friend_request_sync_trigger
before update of status on public.friend_requests
for each row execute function public.nr_friend_request_sync();

drop policy if exists "members can read own friendships" on public.friendships;
create policy "members can read own friendships" on public.friendships
  for select to authenticated
  using (auth.uid() = user_low or auth.uid() = user_high);

drop policy if exists "friends can create private conversation" on public.private_conversations;
create policy "friends can create private conversation" on public.private_conversations
  for insert to authenticated
  with check (
    (auth.uid() = user_low or auth.uid() = user_high)
    and exists (
      select 1 from public.friendships f
      where f.user_low = private_conversations.user_low and f.user_high = private_conversations.user_high
    )
    and not exists (
      select 1 from public.blocked_users b
      where (b.blocker_id = user_low and b.blocked_user_id = user_high)
         or (b.blocker_id = user_high and b.blocked_user_id = user_low)
    )
  );

drop policy if exists "conversation participants read" on public.private_conversations;
create policy "conversation participants read" on public.private_conversations
  for select to authenticated
  using (auth.uid() = user_low or auth.uid() = user_high);

drop policy if exists "conversation participants read messages" on public.private_messages;
create policy "conversation participants read messages" on public.private_messages
  for select to authenticated
  using (
    exists (
      select 1 from public.private_conversations c
      where c.id = conversation_id
        and (auth.uid() = c.user_low or auth.uid() = c.user_high)
    )
  );

drop policy if exists "friends send private messages" on public.private_messages;
create policy "friends send private messages" on public.private_messages
  for insert to authenticated
  with check (
    auth.uid() = sender_id
    and exists (
      select 1 from public.private_conversations c
      join public.friendships f
        on f.user_low = c.user_low and f.user_high = c.user_high
      where c.id = conversation_id
        and (auth.uid() = c.user_low or auth.uid() = c.user_high)
    )
    and not exists (
      select 1 from public.private_conversations c
      join public.blocked_users b
        on (b.blocker_id = c.user_low and b.blocked_user_id = c.user_high)
        or (b.blocker_id = c.user_high and b.blocked_user_id = c.user_low)
      where c.id = conversation_id
    )
  );

-- Realtime za privatne poruke (bez javnog pristupa sadržaju).
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'private_messages'
  ) then
    alter publication supabase_realtime add table public.private_messages;
  end if;
exception when undefined_object then
  raise notice 'supabase_realtime publication nije dostupna; privatne poruke mogu raditi bez realtime-a.';
end $$;
