# League rules: what the app supports

Goal: any home league can describe its own rules, and every simulation, keeper value and trade check follows them. Rules live in `apps/web/lib/leagueRules.ts` (saved per league in `league_settings.rules`), and the season simulation in `packages/engine/src/season/trade.ts` plays them out.

## Supported now

| Area | Choices |
| --- | --- |
| Keeper cost | Round drafted; round drafted minus N; his ADP round minus N; always round N |
| Undrafted (waiver) keepers | ADP round plus N; last round; a set round |
| Keeper limits | Keepers per team; years in a row (0 = no limit); extra rounds earlier each time he's kept again; no keeping players drafted in rounds 1 to N |
| Draft order | Reverse standings with playoff finish (champion last); reverse regular-season standings only; fewest points first; consolation bracket winner first; JandO loser bracket; random |
| Lottery | None; weighted drawing (choose teams in it, picks drawn, chances per team); equal-odds drawing; Royal Rumble |
| Playoffs | Teams and byes (from Sleeper); division winners get nothing extra / a guaranteed seed / the top seeds; last N seeds by most points; weekly game against the league median (read from Sleeper automatically) |

Presets: Standard, JandO, Lottery for non-playoff teams, No tanking (consolation winner first), Escalating keepers.

## Common home-league rules not supported yet

Ranked by how often they come up and how much they change the numbers:

1. **Auction keepers** (keep at last year's price plus $X). Needs auction drafts, which the app doesn't model yet.
2. **Keeper limits by position or round** (for example "no more than one first-round keeper", "no QBs").
3. **Draft pick forfeits beyond the keeper's round** (keeping two players who cost the same round).
4. **Head-to-head tiebreakers** (the sim breaks ties by points, which is Sleeper's default).
5. **Taxi squads and rookie drafts** (dynasty), and multi-year keeper histories from earlier seasons (only this year's keepers are read from Sleeper, so a 2-or-more-year limit can't yet check years before that).
6. **Playoff reseeding and two-week championship games** (Sleeper settings; the sim reseeds every round and plays one week per round).

Next step after this: let a commissioner paste the league's rulebook and have Claude fill in these settings, with a "here's what I understood" check, and flag anything that doesn't fit.
