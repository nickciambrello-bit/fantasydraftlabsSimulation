-- Fantasy Labs: full database setup for the web app (apps/web).
-- Paste this whole file into Supabase > SQL Editor > New query, then click Run.
-- Only ADDS things: tables, columns and security policies are created only if
-- they don't exist yet. Nothing is dropped, changed or deleted, so it is safe
-- on a project that already has some of these tables and data.
-- Generated from supabase/legacy/*.sql (in the order they were first applied)
-- plus the historical ADP tables the mock draft and simulate pages read.

-- ===== supabase-schema.sql =====
-- Fantasy Draft Labs — Phase 1 schema
-- Run this once in the Supabase dashboard: SQL Editor > New query > paste > Run

create table if not exists public.leagues (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  sleeper_league_id text not null,
  name text not null,
  season text not null,
  created_at timestamptz not null default now(),
  unique (user_id, sleeper_league_id)
);

-- Row Level Security: each user can only see/edit their own leagues.
alter table public.leagues enable row level security;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'leagues' and policyname = 'Users can view their own leagues') then
    execute $policy$create policy "Users can view their own leagues"
  on public.leagues for select
  using (auth.uid() = user_id)$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'leagues' and policyname = 'Users can insert their own leagues') then
    execute $policy$create policy "Users can insert their own leagues"
  on public.leagues for insert
  with check (auth.uid() = user_id)$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'leagues' and policyname = 'Users can update their own leagues') then
    execute $policy$create policy "Users can update their own leagues"
  on public.leagues for update
  using (auth.uid() = user_id)$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'leagues' and policyname = 'Users can delete their own leagues') then
    execute $policy$create policy "Users can delete their own leagues"
  on public.leagues for delete
  using (auth.uid() = user_id)$policy$;
  end if;
end $guard$;

-- ===== supabase-schema-league-username.sql =====
-- Fantasy Draft Labs — store the Sleeper username on the league
-- so draft-slot detection never needs to ask for it again.
-- Run this in Supabase SQL Editor.

alter table public.leagues
  add column if not exists sleeper_username text;

-- ===== supabase-schema-phase2.sql =====
-- Fantasy Draft Labs — Phase 2 schema addition
-- Run this in Supabase SQL Editor (New query > paste > Run).
-- Safe to run even though Phase 1's leagues table already exists.

create table if not exists public.league_settings (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues (id) on delete cascade unique,
  scoring_type text not null,
  scoring_settings jsonb not null,
  roster_positions jsonb not null,
  league_size int not null,
  draft_type text,
  keeper_enabled boolean not null default false,
  keeper_count int not null default 0,
  keeper_cost_rule text not null default 'same_round',
  keeper_cost_adjustment int not null default 0,
  keeper_notes text,
  confirmed boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.league_settings enable row level security;

-- These policies check ownership through the parent leagues row,
-- since league_settings itself has no user_id column.
do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'league_settings' and policyname = 'Users can view settings for their own leagues') then
    execute $policy$create policy "Users can view settings for their own leagues"
  on public.league_settings for select
  using (
    exists (
      select 1 from public.leagues
      where leagues.id = league_settings.league_id
      and leagues.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'league_settings' and policyname = 'Users can insert settings for their own leagues') then
    execute $policy$create policy "Users can insert settings for their own leagues"
  on public.league_settings for insert
  with check (
    exists (
      select 1 from public.leagues
      where leagues.id = league_settings.league_id
      and leagues.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'league_settings' and policyname = 'Users can update settings for their own leagues') then
    execute $policy$create policy "Users can update settings for their own leagues"
  on public.league_settings for update
  using (
    exists (
      select 1 from public.leagues
      where leagues.id = league_settings.league_id
      and leagues.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

-- ===== supabase-schema-phase3.sql =====
-- Fantasy Draft Labs — Phase 3 schema addition
-- Run this in Supabase SQL Editor (New query > paste > Run).

create table if not exists public.league_history_seasons (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues (id) on delete cascade,
  sleeper_league_id text not null,
  season text not null,
  synced_at timestamptz not null default now(),
  unique (league_id, season)
);

create table if not exists public.draft_picks (
  id uuid primary key default gen_random_uuid(),
  history_season_id uuid not null references public.league_history_seasons (id) on delete cascade,
  round int not null,
  pick_no int not null,
  draft_slot int,
  roster_id int not null,
  sleeper_user_id text,
  manager_name text not null,
  player_id text,
  player_name text not null,
  player_position text,
  player_team text,
  is_keeper boolean not null default false
);

create table if not exists public.season_standings (
  id uuid primary key default gen_random_uuid(),
  history_season_id uuid not null references public.league_history_seasons (id) on delete cascade,
  roster_id int not null,
  sleeper_user_id text,
  manager_name text not null,
  wins int not null default 0,
  losses int not null default 0,
  ties int not null default 0,
  points_for numeric not null default 0,
  points_against numeric not null default 0,
  regular_season_rank int
);

alter table public.league_history_seasons enable row level security;
alter table public.draft_picks enable row level security;
alter table public.season_standings enable row level security;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'league_history_seasons' and policyname = 'Users can view their own league history') then
    execute $policy$create policy "Users can view their own league history"
  on public.league_history_seasons for select
  using (
    exists (
      select 1 from public.leagues
      where leagues.id = league_history_seasons.league_id
      and leagues.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'league_history_seasons' and policyname = 'Users can insert their own league history') then
    execute $policy$create policy "Users can insert their own league history"
  on public.league_history_seasons for insert
  with check (
    exists (
      select 1 from public.leagues
      where leagues.id = league_history_seasons.league_id
      and leagues.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'draft_picks' and policyname = 'Users can view their own draft picks') then
    execute $policy$create policy "Users can view their own draft picks"
  on public.draft_picks for select
  using (
    exists (
      select 1 from public.league_history_seasons
      join public.leagues on leagues.id = league_history_seasons.league_id
      where league_history_seasons.id = draft_picks.history_season_id
      and leagues.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'draft_picks' and policyname = 'Users can insert their own draft picks') then
    execute $policy$create policy "Users can insert their own draft picks"
  on public.draft_picks for insert
  with check (
    exists (
      select 1 from public.league_history_seasons
      join public.leagues on leagues.id = league_history_seasons.league_id
      where league_history_seasons.id = draft_picks.history_season_id
      and leagues.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'season_standings' and policyname = 'Users can view their own standings') then
    execute $policy$create policy "Users can view their own standings"
  on public.season_standings for select
  using (
    exists (
      select 1 from public.league_history_seasons
      join public.leagues on leagues.id = league_history_seasons.league_id
      where league_history_seasons.id = season_standings.history_season_id
      and leagues.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'season_standings' and policyname = 'Users can insert their own standings') then
    execute $policy$create policy "Users can insert their own standings"
  on public.season_standings for insert
  with check (
    exists (
      select 1 from public.league_history_seasons
      join public.leagues on leagues.id = league_history_seasons.league_id
      where league_history_seasons.id = season_standings.history_season_id
      and leagues.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

-- ===== supabase-schema-phase4.sql =====
-- Fantasy Draft Labs — Phase 4 schema addition
-- Run this in Supabase SQL Editor (New query > paste > Run).

create table if not exists public.ranking_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  source_type text not null default 'upload', -- 'upload' | 'sleeper_default'
  created_at timestamptz not null default now()
);

create table if not exists public.ranking_entries (
  id uuid primary key default gen_random_uuid(),
  ranking_source_id uuid not null references public.ranking_sources (id) on delete cascade,
  rank int,
  adp numeric,
  player_name_raw text not null,
  player_name_clean text not null,
  position text,
  team text,
  bye_week int,
  sleeper_player_id text
);

alter table public.ranking_sources enable row level security;
alter table public.ranking_entries enable row level security;

-- ranking_sources: full CRUD for the owning user, including DELETE
-- (learned this the hard way in Phase 3 — without an explicit DELETE
-- policy, delete calls silently affect zero rows instead of erroring).
do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ranking_sources' and policyname = 'Users can view their own ranking sources') then
    execute $policy$create policy "Users can view their own ranking sources"
  on public.ranking_sources for select
  using (auth.uid() = user_id)$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ranking_sources' and policyname = 'Users can insert their own ranking sources') then
    execute $policy$create policy "Users can insert their own ranking sources"
  on public.ranking_sources for insert
  with check (auth.uid() = user_id)$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ranking_sources' and policyname = 'Users can delete their own ranking sources') then
    execute $policy$create policy "Users can delete their own ranking sources"
  on public.ranking_sources for delete
  using (auth.uid() = user_id)$policy$;
  end if;
end $guard$;

-- ranking_entries: ownership checked through the parent ranking_sources row.
do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ranking_entries' and policyname = 'Users can view their own ranking entries') then
    execute $policy$create policy "Users can view their own ranking entries"
  on public.ranking_entries for select
  using (
    exists (
      select 1 from public.ranking_sources
      where ranking_sources.id = ranking_entries.ranking_source_id
      and ranking_sources.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ranking_entries' and policyname = 'Users can insert their own ranking entries') then
    execute $policy$create policy "Users can insert their own ranking entries"
  on public.ranking_entries for insert
  with check (
    exists (
      select 1 from public.ranking_sources
      where ranking_sources.id = ranking_entries.ranking_source_id
      and ranking_sources.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ranking_entries' and policyname = 'Users can delete their own ranking entries') then
    execute $policy$create policy "Users can delete their own ranking entries"
  on public.ranking_entries for delete
  using (
    exists (
      select 1 from public.ranking_sources
      where ranking_sources.id = ranking_entries.ranking_source_id
      and ranking_sources.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

-- ===== supabase-schema-keepers.sql =====
-- Fantasy Draft Labs — Keepers schema addition
-- Run this in Supabase SQL Editor (New query > paste > Run).

create table if not exists public.keepers (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues (id) on delete cascade,
  sleeper_user_id text,
  manager_name text not null,
  player_name text not null,
  player_position text,
  round int not null,
  created_at timestamptz not null default now()
);

alter table public.keepers enable row level security;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'keepers' and policyname = 'Users can view their own keepers') then
    execute $policy$create policy "Users can view their own keepers"
  on public.keepers for select
  using (
    exists (
      select 1 from public.leagues
      where leagues.id = keepers.league_id
      and leagues.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'keepers' and policyname = 'Users can insert their own keepers') then
    execute $policy$create policy "Users can insert their own keepers"
  on public.keepers for insert
  with check (
    exists (
      select 1 from public.leagues
      where leagues.id = keepers.league_id
      and leagues.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'keepers' and policyname = 'Users can update their own keepers') then
    execute $policy$create policy "Users can update their own keepers"
  on public.keepers for update
  using (
    exists (
      select 1 from public.leagues
      where leagues.id = keepers.league_id
      and leagues.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'keepers' and policyname = 'Users can delete their own keepers') then
    execute $policy$create policy "Users can delete their own keepers"
  on public.keepers for delete
  using (
    exists (
      select 1 from public.leagues
      where leagues.id = keepers.league_id
      and leagues.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

-- ===== supabase-schema-phase6.sql =====
-- Fantasy Draft Labs — Phase 6 schema addition
-- Run this in Supabase SQL Editor (New query > paste > Run).

create table if not exists public.draft_plans (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  draft_slot int,
  ranking_source_id uuid references public.ranking_sources (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.draft_plan_rounds (
  id uuid primary key default gen_random_uuid(),
  draft_plan_id uuid not null references public.draft_plans (id) on delete cascade,
  round int not null,
  primary_target_name text,
  primary_target_position text,
  pivot_notes text,
  notes text,
  unique (draft_plan_id, round)
);

alter table public.draft_plans enable row level security;
alter table public.draft_plan_rounds enable row level security;

-- Full CRUD for the owning user on draft_plans, including UPDATE and DELETE
-- from the start this time — a missing policy silently no-ops instead of
-- erroring, which cost real debugging time back in Phase 3.
do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'draft_plans' and policyname = 'Users can view their own draft plans') then
    execute $policy$create policy "Users can view their own draft plans"
  on public.draft_plans for select
  using (auth.uid() = user_id)$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'draft_plans' and policyname = 'Users can insert their own draft plans') then
    execute $policy$create policy "Users can insert their own draft plans"
  on public.draft_plans for insert
  with check (auth.uid() = user_id)$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'draft_plans' and policyname = 'Users can update their own draft plans') then
    execute $policy$create policy "Users can update their own draft plans"
  on public.draft_plans for update
  using (auth.uid() = user_id)$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'draft_plans' and policyname = 'Users can delete their own draft plans') then
    execute $policy$create policy "Users can delete their own draft plans"
  on public.draft_plans for delete
  using (auth.uid() = user_id)$policy$;
  end if;
end $guard$;

-- draft_plan_rounds: ownership checked through the parent draft_plans row.
do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'draft_plan_rounds' and policyname = 'Users can view their own draft plan rounds') then
    execute $policy$create policy "Users can view their own draft plan rounds"
  on public.draft_plan_rounds for select
  using (
    exists (
      select 1 from public.draft_plans
      where draft_plans.id = draft_plan_rounds.draft_plan_id
      and draft_plans.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'draft_plan_rounds' and policyname = 'Users can insert their own draft plan rounds') then
    execute $policy$create policy "Users can insert their own draft plan rounds"
  on public.draft_plan_rounds for insert
  with check (
    exists (
      select 1 from public.draft_plans
      where draft_plans.id = draft_plan_rounds.draft_plan_id
      and draft_plans.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'draft_plan_rounds' and policyname = 'Users can update their own draft plan rounds') then
    execute $policy$create policy "Users can update their own draft plan rounds"
  on public.draft_plan_rounds for update
  using (
    exists (
      select 1 from public.draft_plans
      where draft_plans.id = draft_plan_rounds.draft_plan_id
      and draft_plans.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'draft_plan_rounds' and policyname = 'Users can delete their own draft plan rounds') then
    execute $policy$create policy "Users can delete their own draft plan rounds"
  on public.draft_plan_rounds for delete
  using (
    exists (
      select 1 from public.draft_plans
      where draft_plans.id = draft_plan_rounds.draft_plan_id
      and draft_plans.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

-- ===== supabase-schema-live-draft.sql =====
-- Fantasy Draft Labs — Live Draft Room
-- Persistent draft sessions, unlike Mock Draft which is ephemeral/client-only.
-- A real draft can span hours, so state needs to survive reloads.
-- Run this in Supabase SQL Editor.

create table if not exists public.draft_sessions (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  ranking_source_id uuid references public.ranking_sources (id) on delete set null,
  draft_plan_id uuid references public.draft_plans (id) on delete set null,
  draft_slot int not null,
  status text not null default 'in_progress', -- 'in_progress' | 'completed'
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.draft_session_picks (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.draft_sessions (id) on delete cascade,
  round int not null,
  overall_pick int not null,
  seat int not null,
  player_name text not null,
  position text,
  is_user_pick boolean not null default false,
  created_at timestamptz not null default now(),
  unique (session_id, overall_pick)
);

alter table public.draft_sessions enable row level security;
alter table public.draft_session_picks enable row level security;

-- All 4 policy types from the start on both tables.
do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'draft_sessions' and policyname = 'Users can view their own draft sessions') then
    execute $policy$create policy "Users can view their own draft sessions"
  on public.draft_sessions for select
  using (auth.uid() = user_id)$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'draft_sessions' and policyname = 'Users can insert their own draft sessions') then
    execute $policy$create policy "Users can insert their own draft sessions"
  on public.draft_sessions for insert
  with check (auth.uid() = user_id)$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'draft_sessions' and policyname = 'Users can update their own draft sessions') then
    execute $policy$create policy "Users can update their own draft sessions"
  on public.draft_sessions for update
  using (auth.uid() = user_id)$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'draft_sessions' and policyname = 'Users can delete their own draft sessions') then
    execute $policy$create policy "Users can delete their own draft sessions"
  on public.draft_sessions for delete
  using (auth.uid() = user_id)$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'draft_session_picks' and policyname = 'Users can view their own draft session picks') then
    execute $policy$create policy "Users can view their own draft session picks"
  on public.draft_session_picks for select
  using (
    exists (
      select 1 from public.draft_sessions
      where draft_sessions.id = draft_session_picks.session_id
      and draft_sessions.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'draft_session_picks' and policyname = 'Users can insert their own draft session picks') then
    execute $policy$create policy "Users can insert their own draft session picks"
  on public.draft_session_picks for insert
  with check (
    exists (
      select 1 from public.draft_sessions
      where draft_sessions.id = draft_session_picks.session_id
      and draft_sessions.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'draft_session_picks' and policyname = 'Users can update their own draft session picks') then
    execute $policy$create policy "Users can update their own draft session picks"
  on public.draft_session_picks for update
  using (
    exists (
      select 1 from public.draft_sessions
      where draft_sessions.id = draft_session_picks.session_id
      and draft_sessions.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'draft_session_picks' and policyname = 'Users can delete their own draft session picks') then
    execute $policy$create policy "Users can delete their own draft session picks"
  on public.draft_session_picks for delete
  using (
    exists (
      select 1 from public.draft_sessions
      where draft_sessions.id = draft_session_picks.session_id
      and draft_sessions.user_id = auth.uid()
    )
  )$policy$;
  end if;
end $guard$;

-- ===== supabase-schema-live-draft-trades.sql =====
-- Fantasy Draft Labs — mid-draft trade recording for Live Draft Room
-- Run this in Supabase SQL Editor.

alter table public.draft_sessions
  add column if not exists manual_trade_overrides jsonb not null default '[]'::jsonb;

-- ===== historical ADP (read by mock draft and simulate; no schema file existed) =====
create table if not exists public.historical_adp_seasons (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  season int not null,
  source text,
  created_at timestamptz not null default now()
);

create table if not exists public.historical_adp_players (
  id uuid primary key default gen_random_uuid(),
  adp_season_id uuid not null references public.historical_adp_seasons (id) on delete cascade,
  player_name text not null,
  position text,
  adp numeric
);

alter table public.historical_adp_seasons enable row level security;
alter table public.historical_adp_players enable row level security;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'historical_adp_seasons' and policyname = 'Users manage their own ADP seasons') then
    execute $policy$create policy "Users manage their own ADP seasons"
  on public.historical_adp_seasons for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id)$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'historical_adp_players' and policyname = 'Users manage their own ADP players') then
    execute $policy$create policy "Users manage their own ADP players"
  on public.historical_adp_players for all
  using (exists (select 1 from public.historical_adp_seasons s where s.id = adp_season_id and s.user_id = auth.uid()))
  with check (exists (select 1 from public.historical_adp_seasons s where s.id = adp_season_id and s.user_id = auth.uid()))$policy$;
  end if;
end $guard$;

-- ---------------------------------------------------------------- prediction ledger
create table if not exists public.prediction_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  -- Who asked. Empty for the app's own scheduled snapshot of every team.
  user_id uuid references auth.users (id) on delete cascade,
  -- 'web' (a page in the app), 'connector' (Claude / MCP) or 'schedule'.
  source text not null,
  -- 'matchup', 'start_sit', 'player_points', 'playoff_odds', 'title_odds',
  -- 'waiver_add', 'faab_bid' or 'trade'.
  tool text not null,
  sleeper_league_id text not null,
  season int not null,
  week int not null,
  -- What the call is about: a roster id, a player id, a trade.
  subject text not null,
  label text,
  -- The prediction: a probability (0-1) for yes/no calls, points for the rest.
  prob double precision,
  expected double precision,
  details jsonb not null default '{}'::jsonb,
  -- One row per call per day (or per week for scheduled snapshots).
  snapshot_key text unique,
  -- Filled in after the games.
  actual double precision,
  happened boolean,
  outcome jsonb,
  scored_at timestamptz
);

create index if not exists prediction_log_league_week on public.prediction_log (sleeper_league_id, season, week);
create index if not exists prediction_log_unscored on public.prediction_log (sleeper_league_id) where scored_at is null;

alter table public.prediction_log enable row level security;

-- People see their own calls, plus the scheduled snapshot for leagues they've connected.
do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'prediction_log' and policyname = 'Users see their predictions and their leagues snapshots') then
    execute $policy$create policy "Users see their predictions and their leagues snapshots"
  on public.prediction_log for select
  using (
    auth.uid() = user_id
    or (user_id is null and exists (
      select 1 from public.leagues l where l.user_id = auth.uid() and l.sleeper_league_id = prediction_log.sleeper_league_id
    ))
  )$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'prediction_log' and policyname = 'Users save their own predictions') then
    execute $policy$create policy "Users save their own predictions"
  on public.prediction_log for insert
  with check (auth.uid() = user_id)$policy$;
  end if;
end $guard$;

do $guard$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'prediction_log' and policyname = 'Users update their own predictions') then
    execute $policy$create policy "Users update their own predictions"
  on public.prediction_log for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id)$policy$;
  end if;
end $guard$;

-- League rules (Dec 2026): see supabase/league-rules.sql.
alter table public.league_settings add column if not exists rules jsonb;

-- Projection snapshots (Dec 2026): see supabase/projection-snapshots.sql.
create table if not exists public.projection_snapshots (
  id bigint generated always as identity primary key,
  taken_on date not null,
  season int not null,
  kind text not null,
  week int not null default 0,
  sleeper_id text not null,
  source text not null,
  value jsonb not null,
  created_at timestamptz not null default now(),
  unique (taken_on, season, kind, week, sleeper_id, source)
);
create index if not exists projection_snapshots_lookup on public.projection_snapshots (season, kind, week, taken_on);
alter table public.projection_snapshots enable row level security;
