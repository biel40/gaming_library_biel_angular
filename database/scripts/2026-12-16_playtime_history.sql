begin;

-- Los totales previos quedan sin año hasta que el usuario los distribuya.
create table if not exists public.playtime_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  game_id text not null,
  recorded_at timestamptz not null default now(),
  kind text not null check (kind in ('play', 'correct', 'allocate')),
  play_year integer check (play_year between 1970 and 2100),
  total_delta numeric not null,
  year_delta numeric not null,
  check ((play_year is null) = (kind = 'correct'))
);

create index if not exists playtime_events_lookup
  on public.playtime_events (user_id, game_id, play_year);
alter table public.playtime_events enable row level security;
revoke all on public.playtime_events from public, anon, authenticated;
grant select on public.playtime_events to authenticated;
drop policy if exists read_own_playtime on public.playtime_events;
create policy read_own_playtime on public.playtime_events for select
  to authenticated using (user_id = auth.uid());

-- Una nueva entrada de biblioteca comienza con su propio total e historial.
create or replace function public.clear_library_playtime()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.playtime_events
    where user_id = old.user_id and game_id = old.game_id::text;
  return old;
end;
$$;
revoke all on function public.clear_library_playtime() from public, anon, authenticated;
drop trigger if exists clear_library_playtime on public.user_game_library;
create trigger clear_library_playtime after delete on public.user_game_library
  for each row execute function public.clear_library_playtime();

create or replace function public.playtime_by_year(p_game text default null)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select coalesce(jsonb_object_agg(game_id, years), '{}'::jsonb)
  from (
    select game_id, jsonb_object_agg(play_year, hours) as years
    from (
      select game_id, play_year, sum(year_delta) as hours
      from public.playtime_events
      where user_id = auth.uid() and play_year is not null
        and (p_game is null or game_id = p_game)
      group by game_id, play_year
      having sum(year_delta) > 0
    ) annual group by game_id
  ) games;
$$;

-- El bloqueo y los valores esperados evitan sobrescribir otra edición.
create or replace function public.save_playtime(
  p_game text, p_kind text, p_hours numeric, p_expected_total numeric,
  p_year integer default null, p_expected_year numeric default null
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  this_year integer := extract(year from now() at time zone 'Europe/Madrid');
  target_year integer;
  previous numeric;
  assigned numeric;
  previous_year numeric;
  total_change numeric := 0;
  year_change numeric := 0;
  saved numeric;
begin
  if owner_id is null or p_hours is null or p_hours < 0 or p_hours >= 'Infinity'::numeric
    or p_kind is null or p_kind not in ('play','correct','allocate') then
    raise exception 'invalid_playtime';
  end if;

  select coalesce(hours_played, 0) into strict previous
    from public.user_game_library
    where user_id = owner_id and game_id::text = p_game for update;
  if previous is distinct from p_expected_total then raise exception 'stale_playtime'; end if;

  if p_kind = 'allocate' then
    if p_year is null or p_year not between 1970 and this_year then
      raise exception 'invalid_playtime_year';
    end if;
    target_year := p_year;
  elsif p_kind = 'play' then
    target_year := this_year;
  end if;

  select coalesce(sum(year_delta),0),
         coalesce(sum(year_delta) filter (where play_year = target_year),0)
    into assigned, previous_year from public.playtime_events
    where user_id = owner_id and game_id = p_game;

  if p_kind = 'allocate' then
    if previous_year is distinct from p_expected_year then raise exception 'stale_playtime'; end if;
    year_change := p_hours - previous_year;
  else
    total_change := p_hours - previous;
    if p_kind = 'play' then
      if total_change < 0 then raise exception 'invalid_playtime'; end if;
      year_change := total_change;
    end if;
  end if;
  if assigned + year_change > previous + total_change then
    raise exception 'playtime_exceeds_total';
  end if;

  if total_change <> 0 then
    update public.user_game_library set hours_played = p_hours
      where user_id = owner_id and game_id::text = p_game
      returning hours_played into strict saved;
    if saved is distinct from p_hours then raise exception 'playtime_precision'; end if;
  end if;
  if total_change <> 0 or year_change <> 0 then
    insert into public.playtime_events(user_id, game_id, kind, play_year, total_delta, year_delta)
      values (owner_id, p_game, p_kind, target_year, total_change, year_change);
  end if;
  return coalesce(public.playtime_by_year(p_game) -> p_game, '{}'::jsonb);
end;
$$;

revoke all on function public.save_playtime(text,text,numeric,numeric,integer,numeric) from public, anon;
grant execute on function public.save_playtime(text,text,numeric,numeric,integer,numeric) to authenticated;
revoke all on function public.playtime_by_year(text) from public, anon;
grant execute on function public.playtime_by_year(text) to authenticated;
commit;
