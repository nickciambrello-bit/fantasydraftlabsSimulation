-- Projection snapshots: what the market (Sleeper ADP) and our own projections
-- said on each day, saved on that day. This is what makes grading fair later:
-- a draft on Aug 28 is graded against the Aug 27 snapshot, never against
-- numbers that were revised after the draft.
--
-- Private: row level security is on and there are no read policies, so only
-- the server (service key) can read or write it. Sleeper's numbers are kept
-- for our own grading and are never shown publicly.
--
-- Additive and safe to run more than once: it only creates a new table and an
-- index if they don't exist. Nothing existing is changed.

create table if not exists public.projection_snapshots (
  id bigint generated always as identity primary key,
  taken_on date not null,
  season int not null,
  -- 'preseason' (season-long numbers) or 'week' (one week's numbers).
  kind text not null,
  week int not null default 0,
  sleeper_id text not null,
  -- 'ours' (packages/projections), 'sleeper_adp', 'sleeper_proj', 'espn_proj', 'espn_rank'.
  source text not null,
  -- ours: {"line": [std, rec, pass_td], "p10": .., "p50": .., "p90": .., "games": ..}
  -- sleeper_adp: {"adp_half_ppr": .., "adp_ppr": .., ...}
  -- sleeper_proj / espn_proj: {"line": [std, rec, pass_td]} (espn_* also carry espn_id)
  -- espn_rank: {"rank_ppr": .., "rank_std": .., "adp": ..} (ESPN's default draft ranks that day)
  value jsonb not null,
  created_at timestamptz not null default now(),
  unique (taken_on, season, kind, week, sleeper_id, source)
);

create index if not exists projection_snapshots_lookup on public.projection_snapshots (season, kind, week, taken_on);

alter table public.projection_snapshots enable row level security;
