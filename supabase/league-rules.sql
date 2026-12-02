-- League rules: one new column on league_settings holding the rules Sleeper
-- doesn't know (draft order, lottery, undrafted keeper penalty, keeper years,
-- playoff seeds by points). See apps/web/lib/leagueRules.ts.
--
-- Additive and safe to run more than once: it only adds a column if it isn't
-- there. Nothing existing is changed or deleted.

alter table public.league_settings add column if not exists rules jsonb;
