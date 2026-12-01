-- Prediction ledger: every prediction the app and the Claude connector make,
-- saved with what actually happened once the games are played.
--
-- Additive and safe to run more than once: it only creates a new table, its
-- indexes and its policies if they don't exist. Nothing existing is changed.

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
