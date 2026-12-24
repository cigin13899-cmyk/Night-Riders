-- NIGHT RIDERS SOCIAL NOTIFICATIONS
-- Pokrenuti jednom u Supabase SQL Editor-u nakon social_features.sql.
-- Automatski šalje obaveštenje vlasniku objave kada drugi član lajkuje ili komentariše.

create or replace function public.nr_notify_social_like()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  post_owner uuid;
  actor_name text;
begin
  select user_id into post_owner from public.social_posts where id = new.post_id;
  if post_owner is null or post_owner = new.user_id then return new; end if;
  select coalesce(display_name, 'NIGHT RIDERS član') into actor_name from public.profiles where id = new.user_id;
  insert into public.notifications (user_id, actor_id, type, title, body, reference_id, is_read, created_at)
  values (post_owner, new.user_id, 'social_like', 'Nova reakcija na tvoju objavu',
    coalesce(actor_name, 'NIGHT RIDERS član') || ' je lajkovao/la tvoju objavu.', new.post_id, false, now());
  return new;
end;
$$;

create or replace function public.nr_notify_social_comment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  post_owner uuid;
  actor_name text;
  comment_preview text;
begin
  select user_id into post_owner from public.social_posts where id = new.post_id;
  if post_owner is null or post_owner = new.user_id then return new; end if;
  select coalesce(display_name, 'NIGHT RIDERS član') into actor_name from public.profiles where id = new.user_id;
  comment_preview := left(trim(new.body), 120);
  insert into public.notifications (user_id, actor_id, type, title, body, reference_id, is_read, created_at)
  values (post_owner, new.user_id, 'social_comment', 'Novi komentar na tvoju objavu',
    coalesce(actor_name, 'NIGHT RIDERS član') || ': ' || comment_preview, new.post_id, false, now());
  return new;
end;
$$;

drop trigger if exists nr_social_like_notification on public.social_post_likes;
create trigger nr_social_like_notification after insert on public.social_post_likes
for each row execute function public.nr_notify_social_like();

drop trigger if exists nr_social_comment_notification on public.social_post_comments;
create trigger nr_social_comment_notification after insert on public.social_post_comments
for each row execute function public.nr_notify_social_comment();
