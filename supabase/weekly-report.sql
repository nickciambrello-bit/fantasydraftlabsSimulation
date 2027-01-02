-- Weekly Matchup Report, shared layer (step 2). Calculated once per update for every league.
--
-- Additive and safe to run more than once: it only creates new tables, views, indexes and policies if they don't
-- exist. Nothing existing is changed or deleted.
--
-- Rules:
-- * Players are linked by Sleeper player id (player_id), never by name.
-- * Past weeks are kept. When a number changes, a NEW row is saved with version + 1; old versions stay.
--   The *_latest views show the newest version of each row.
-- * Signed-in users can read. Only the server (service role key, used by the scheduled job) can write:
--   there are no insert / update / delete policies, and the service role skips row level security.

-- ---------------------------------------------------------------- defense vs position
create table if not exists public.weekly_defense_ranks (
  id bigint generated always as identity primary key,
  season int not null,
  week int not null,                -- the report week these ranks are FOR (built from games before it)
  defense text not null,            -- team abbreviation, e.g. 'CIN'
  position text not null,           -- QB / RB / WR / TE
  split text not null,              -- QB, QB_pass, QB_rush, RB, RB_rush, RB_rec, WR, TE
  scoring text not null,            -- std / half / ppr (custom leagues re-score data->components)
  rank int not null,                -- 1 = best matchup for the fantasy player
  rank_last5 int,
  games int not null,
  data jsonb not null,              -- every number behind the rank (see packages/projections/fdl_proj/report.py)
  version int not null default 1,
  content_hash text not null,
  model_version text not null,
  data_as_of text,                  -- newest source timestamp used
  computed_at timestamptz not null default now(),
  unique (season, week, defense, split, scoring, version)
);
create index if not exists weekly_defense_ranks_week on public.weekly_defense_ranks (season, week, scoring);

-- ---------------------------------------------------------------- player usage and trends
create table if not exists public.weekly_player_usage (
  id bigint generated always as identity primary key,
  season int not null,
  week int not null,                -- report week (usage from games before it)
  player_id text not null,          -- Sleeper player id
  position text not null,
  team text not null,
  data jsonb not null,              -- last game / last 3 / season, trend, teammate out, good vs bad matchups
  version int not null default 1,
  content_hash text not null,
  model_version text not null,
  data_as_of text,
  computed_at timestamptz not null default now(),
  unique (season, week, player_id, version)
);
create index if not exists weekly_player_usage_week on public.weekly_player_usage (season, week, team);

-- ---------------------------------------------------------------- game environment
create table if not exists public.weekly_game_environment (
  id bigint generated always as identity primary key,
  season int not null,
  week int not null,
  game_id text not null,            -- nflverse game id, e.g. '2026_17_BAL_CIN'
  data jsonb not null,              -- total, spread, implied points, recent scoring, kickoff (ET)
  version int not null default 1,
  content_hash text not null,
  model_version text not null,
  data_as_of text,
  computed_at timestamptz not null default now(),
  unique (season, week, game_id, version)
);
create index if not exists weekly_game_environment_week on public.weekly_game_environment (season, week);

-- ---------------------------------------------------------------- report notes
create table if not exists public.weekly_report_notes (
  id bigint generated always as identity primary key,
  season int not null,
  week int not null,
  section text not null,            -- high_totals, qb, wr, te, rb
  scoring text not null,            -- std / half / ppr
  template boolean not null default true,  -- true = plain template sentences, false = AI-written and checked
  player_ids text[] not null default '{}', -- Sleeper ids mentioned
  team_ids text[] not null default '{}',
  data jsonb not null,              -- { items: [ { text, facts, players: [ { text, facts } ] } ] }
  version int not null default 1,
  content_hash text not null,
  model_version text not null,
  data_as_of text,
  computed_at timestamptz not null default now(),
  unique (season, week, section, scoring, version)
);
create index if not exists weekly_report_notes_week on public.weekly_report_notes (season, week, scoring);

-- ---------------------------------------------------------------- run log
create table if not exists public.weekly_report_runs (
  id bigint generated always as identity primary key,
  job text not null,                -- e.g. 'tuesday', 'manual'
  season int not null,
  weeks int[] not null,
  status text not null,             -- running / success / failed
  model_version text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  summary jsonb                     -- rows written per table, source timestamps, unlinked players, or the error
);
create index if not exists weekly_report_runs_started on public.weekly_report_runs (started_at desc);

-- ---------------------------------------------------------------- newest version of each row
create or replace view public.weekly_defense_ranks_latest with (security_invoker = true) as
  select distinct on (season, week, defense, split, scoring) *
  from public.weekly_defense_ranks
  order by season, week, defense, split, scoring, version desc;

create or replace view public.weekly_player_usage_latest with (security_invoker = true) as
  select distinct on (season, week, player_id) *
  from public.weekly_player_usage
  order by season, week, player_id, version desc;

create or replace view public.weekly_game_environment_latest with (security_invoker = true) as
  select distinct on (season, week, game_id) *
  from public.weekly_game_environment
  order by season, week, game_id, version desc;

create or replace view public.weekly_report_notes_latest with (security_invoker = true) as
  select distinct on (season, week, section, scoring) *
  from public.weekly_report_notes
  order by season, week, section, scoring, version desc;

-- ---------------------------------------------------------------- row level security
alter table public.weekly_defense_ranks enable row level security;
alter table public.weekly_player_usage enable row level security;
alter table public.weekly_game_environment enable row level security;
alter table public.weekly_report_notes enable row level security;
alter table public.weekly_report_runs enable row level security;

do $guard$
declare t text;
begin
  foreach t in array array['weekly_defense_ranks', 'weekly_player_usage', 'weekly_game_environment', 'weekly_report_notes', 'weekly_report_runs'] loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'Signed-in users can read') then
      execute format('create policy "Signed-in users can read" on public.%I for select to authenticated using (true)', t);
    end if;
  end loop;
end $guard$;

grant select on public.weekly_defense_ranks_latest, public.weekly_player_usage_latest,
  public.weekly_game_environment_latest, public.weekly_report_notes_latest to authenticated;
