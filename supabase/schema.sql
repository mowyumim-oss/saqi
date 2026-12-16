-- Applied to the Supabase project as migrations saqi_profiles_and_matches + lock_rls_auto_enable_rpc.
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null check (char_length(btrim(nickname)) between 1 and 16),
  wins integer not null default 0,
  losses integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
create policy "profiles are public" on public.profiles for select using (true);
create policy "insert own profile" on public.profiles for insert to authenticated with check ((select auth.uid()) = id);
create policy "update own profile" on public.profiles for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
revoke insert, update on public.profiles from anon, authenticated;
grant insert (id, nickname) on public.profiles to authenticated;
grant update (nickname) on public.profiles to authenticated;

create table public.matches (
  id bigint generated always as identity primary key,
  winner uuid references public.profiles(id) on delete set null,
  loser uuid references public.profiles(id) on delete set null,
  winner_char text, loser_char text, duration_s integer,
  created_at timestamptz not null default now()
);
alter table public.matches enable row level security;
create policy "matches are public" on public.matches for select using (true);
revoke insert, update, delete on public.matches from anon, authenticated;
create index matches_winner_idx on public.matches(winner);
create index matches_loser_idx on public.matches(loser);

create or replace function public.record_match(p_winner uuid, p_loser uuid, p_wc text, p_lc text, p_dur integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.matches(winner, loser, winner_char, loser_char, duration_s) values (p_winner, p_loser, p_wc, p_lc, p_dur);
  update public.profiles set wins = wins + 1 where id = p_winner;
  update public.profiles set losses = losses + 1 where id = p_loser;
end $$;
revoke execute on function public.record_match(uuid, uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.record_match(uuid, uuid, text, text, integer) to service_role;

-- v0.6 (migration saqi_rating_and_bests): Elo rating, single-player bests, rating deltas on matches
alter table public.profiles
  add column rating integer not null default 1000,
  add column best_survival integer not null default 0 check (best_survival between 0 and 1000),
  add column best_trial integer not null default 0 check (best_trial between 0 and 100000),
  add column updated_at timestamptz not null default now();
create index profiles_rating_idx on public.profiles(rating desc);
create index profiles_wins_idx on public.profiles(wins desc);
create index profiles_survival_idx on public.profiles(best_survival desc);
create index profiles_trial_idx on public.profiles(best_trial desc);
grant update (nickname, best_survival, best_trial) on public.profiles to authenticated;
alter table public.matches add column winner_delta integer, add column loser_delta integer, add column rounds text;
drop function public.record_match(uuid, uuid, text, text, integer);
create function public.record_match(p_winner uuid, p_loser uuid, p_wc text, p_lc text, p_dur integer, p_rounds text default null)
returns json language plpgsql security definer set search_path = '' as $$
declare rw integer; rl integer; ew double precision; d integer;
begin
  select rating into rw from public.profiles where id = p_winner for update;
  select rating into rl from public.profiles where id = p_loser for update;
  if rw is null or rl is null then return null; end if;
  ew := 1.0 / (1.0 + power(10.0, (rl - rw) / 400.0));
  d := greatest(1, round(32 * (1 - ew)))::integer;
  update public.profiles set wins = wins + 1, rating = rating + d, updated_at = now() where id = p_winner;
  update public.profiles set losses = losses + 1, rating = greatest(0, rating - d), updated_at = now() where id = p_loser;
  insert into public.matches(winner, loser, winner_char, loser_char, duration_s, winner_delta, loser_delta, rounds)
    values (p_winner, p_loser, p_wc, p_lc, p_dur, d, -d, p_rounds);
  return json_build_object('winner_rating', rw + d, 'loser_rating', greatest(0, rl - d), 'delta', d);
end $$;
revoke execute on function public.record_match(uuid, uuid, text, text, integer, text) from public, anon, authenticated;
grant execute on function public.record_match(uuid, uuid, text, text, integer, text) to service_role;
