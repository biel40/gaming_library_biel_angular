begin;

-- Permite compartir una Tier List concreta mediante enlace público de solo lectura sin exponer el resto de tablas.
alter table public.user_tier_lists
  add column if not exists is_public boolean not null default false;

create or replace function public.get_public_tier_list(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_list record;
  v_owner jsonb;
  v_game_ids text[];
  v_games jsonb;
begin
  select id, user_id, year, title, tiers, updated_at
    into v_list
  from public.user_tier_lists
  where id = p_id
    and is_public = true;

  if not found then
    return null;
  end if;

  select jsonb_build_object(
    'name', p.name,
    'image_url', p.image_url
  )
    into v_owner
  from public.profiles p
  where p.id = v_list.user_id;

  select coalesce(array_agg(distinct game_id_text), '{}'::text[])
    into v_game_ids
  from jsonb_array_elements(coalesce(v_list.tiers, '[]'::jsonb)) as tier_row,
       jsonb_array_elements_text(coalesce(tier_row -> 'gameIds', '[]'::jsonb)) as game_id_text;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', v.id::text,
        'name', v.name,
        'description', v.description,
        'image_url', v.image_url,
        'genre', v.genre,
        'platform', v.platform,
        'release_date', v.release_date,
        'score', ugl.score,
        'review', ugl.review,
        'hall_of_fame', coalesce(ugl.hall_of_fame, false),
        'platinum_target', coalesce(ugl.platinum_target, false)
      )
    ),
    '[]'::jsonb
  )
    into v_games
  from public.videogames v
  left join public.user_game_library ugl
    on ugl.user_id = v_list.user_id
   and ugl.game_id = v.id
  where v.id::text = any(v_game_ids);

  return jsonb_build_object(
    'tier_list', jsonb_build_object(
      'id', v_list.id,
      'year', v_list.year,
      'title', v_list.title,
      'tiers', v_list.tiers,
      'updated_at', v_list.updated_at
    ),
    'owner', coalesce(v_owner, '{}'::jsonb),
    'games', v_games
  );
end;
$$;

revoke all on function public.get_public_tier_list(uuid) from public;
grant execute on function public.get_public_tier_list(uuid) to anon, authenticated;

commit;
