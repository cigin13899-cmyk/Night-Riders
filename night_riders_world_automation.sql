-- NIGHT RIDERS WORLD automation migration
-- Idempotent: run once in Supabase SQL Editor after the WORLD tables exist.

create index if not exists event_attendees_user_event_idx
  on public.event_attendees(user_id,event_id);

create or replace function public.nr_award_achievement(p_user_id uuid,p_achievement_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_user_id is null then return; end if;
  insert into public.nr_user_achievements(user_id,achievement_id)
  values(p_user_id,p_achievement_id)
  on conflict(user_id,achievement_id) do nothing;
end;
$$;

create or replace function public.nr_award_world_achievement()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if tg_table_name='nr_builds' then
    perform public.nr_award_achievement(new.user_id,'first_build');
  elsif tg_table_name='nr_routes' then
    perform public.nr_award_achievement(new.user_id,'first_route');
  elsif tg_table_name='nr_battle_entries' then
    perform public.nr_award_achievement(new.user_id,'first_battle');
  elsif tg_table_name='nr_clubs' then
    perform public.nr_award_achievement(new.owner_id,'crew_founder');
  elsif tg_table_name='event_attendees' then
    select count(*) into v_count
    from public.event_attendees
    where user_id=new.user_id;
    if v_count >= 1 then
      perform public.nr_award_achievement(new.user_id,'first_meet');
    end if;
    if v_count >= 10 then
      perform public.nr_award_achievement(new.user_id,'meet_10');
    end if;
  end if;
  return new;
end;
$$;

-- Trigger-only functions: prevent direct RPC calls that could award arbitrary badges.
revoke all on function public.nr_award_achievement(uuid,text) from public, anon, authenticated;
revoke all on function public.nr_award_world_achievement() from public, anon, authenticated;

drop trigger if exists nr_award_build on public.nr_builds;
create trigger nr_award_build after insert on public.nr_builds
for each row execute function public.nr_award_world_achievement();

drop trigger if exists nr_award_route on public.nr_routes;
create trigger nr_award_route after insert on public.nr_routes
for each row execute function public.nr_award_world_achievement();

drop trigger if exists nr_award_battle on public.nr_battle_entries;
create trigger nr_award_battle after insert on public.nr_battle_entries
for each row execute function public.nr_award_world_achievement();

drop trigger if exists nr_award_club on public.nr_clubs;
create trigger nr_award_club after insert on public.nr_clubs
for each row execute function public.nr_award_world_achievement();

drop trigger if exists nr_award_meet_attendance on public.event_attendees;
create trigger nr_award_meet_attendance after insert on public.event_attendees
for each row execute function public.nr_award_world_achievement();

-- Backfill first-time achievements for existing contributions.
insert into public.nr_user_achievements(user_id,achievement_id)
select distinct user_id,'first_build' from public.nr_builds
on conflict do nothing;
insert into public.nr_user_achievements(user_id,achievement_id)
select distinct user_id,'first_route' from public.nr_routes
on conflict do nothing;
insert into public.nr_user_achievements(user_id,achievement_id)
select distinct user_id,'first_battle' from public.nr_battle_entries
on conflict do nothing;
insert into public.nr_user_achievements(user_id,achievement_id)
select distinct owner_id,'crew_founder' from public.nr_clubs
on conflict do nothing;
insert into public.nr_user_achievements(user_id,achievement_id)
select user_id,'first_meet' from public.event_attendees group by user_id having count(*)>=1
on conflict do nothing;
insert into public.nr_user_achievements(user_id,achievement_id)
select user_id,'meet_10' from public.event_attendees group by user_id having count(*)>=10
on conflict do nothing;
