-- Tier Lists anuales de juegos por usuario (una tier list por año y usuario).

create table if not exists public.user_tier_lists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  year integer not null check (year between 1970 and 2100),
  title text not null default '',
  tiers jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_tier_lists_user_year_unique unique (user_id, year)
);

create index if not exists user_tier_lists_user_year_idx
  on public.user_tier_lists (user_id, year desc);

alter table public.user_tier_lists enable row level security;

drop policy if exists "user_tier_lists_select_authenticated" on public.user_tier_lists;
create policy "user_tier_lists_select_authenticated"
  on public.user_tier_lists
  for select
  to authenticated
  using (true);

drop policy if exists "user_tier_lists_insert_own" on public.user_tier_lists;
create policy "user_tier_lists_insert_own"
  on public.user_tier_lists
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "user_tier_lists_update_own" on public.user_tier_lists;
create policy "user_tier_lists_update_own"
  on public.user_tier_lists
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "user_tier_lists_delete_own" on public.user_tier_lists;
create policy "user_tier_lists_delete_own"
  on public.user_tier_lists
  for delete
  to authenticated
  using (auth.uid() = user_id);
