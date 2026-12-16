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
