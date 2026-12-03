# JandO backtest (step 3) results — own analysis, 2026-12-03

Data: JandO's Sleeper drafts 2022-2025 (12 teams, 15-16 rounds, half-PPR, 1 keeper/team), Sleeper preseason ADP, Sleeper week 1-3 projections rescored in JandO scoring, actual weekly points rescored in JandO scoring. 2026 left out (season unfinished).
Method: for every season and every draft slot (48 team-seasons), a bot replaces that team's non-keeper picks; opponents make their real picks (if gone, same-position best-ADP substitute). Team score = best weekly lineup from drafted players, weeks 1-14, no waivers. Compared with an ADP-only bot (paired, same slot) and with the real manager.

## Data checks
- Sleeper's past *season* projections were revised after the fact (e.g., 2023 Aaron Rodgers and Nick Chubb show 0) -> leaked; not used.
- Week 1-3 projections are a little after JandO's draft (they reflect camp news / injuries); treat projection-based gains as an upper bound.
- Sleeper preseason ADP is clean (Rodgers 2023 ADP 103, Puka Nacua 2023 ADP 248) and JandO picks track it closely (Spearman 0.91-0.94 each year).
- JandO picks stray from ADP a lot: sd of (pick - ADP rank) ~17-28 picks in every ADP band, vs ~1-12 in public 12-team drafts (Fantasy Football Calculator 2022).
- Season-points rank correlation for drafted players (2022-25): ADP 0.46-0.57, week1-3 projection 0.66-0.73 (partly leaked), last season's points 0.41-0.60, JandO pick order 0.41-0.48.
- Sleeper only flags 4-10 of the ~12 keepers per year as keepers, so keeper backtesting needs the app's own keeper records.

## Strategy results (points per season above an ADP-only bot, mean ± standard error, n=48; per-season 2025/2024/2023/2022)
- ADP only: 1716 pts/season; beats the real manager's team 92% of the time by +142 pts (real managers avg 1574).
- Market (ADP-implied points) + value over replacement: +6 ±12
- + lineup need: +9 ±12
- + availability at next pick (VONA, JandO spread): +12 ±11 (public-draft spread: +11 ±11)
- + age/years-in-league discount: +21 ±14 (positive all 4 seasons: +4 +19 +12 +48)
- + last season's points blended 25%: -18 ±17 (swings -81 to +55) -> no help
- Projections (week 1-3, partly leaked) raw: +96 ±22; + replacement + need + VONA + age: +126 ±17
- Average of projection and market: +90 ±16 with age (less than projection alone - consistent with leakage in the projection)
- Hindsight oracle: +504 (ceiling)
- Real managers: about -142 vs ADP bot.

## Manager behaviour
- Real picks that "reached" 2+ rounds ahead of ADP scored +8 pts (se 4) vs same-ADP same-position peers; near-ADP picks -3; fallers +1. Reaches are not bad players; the cost is the draft capital.
- JandO reaches most on RBs (avg 18 picks ahead of ADP), WRs 9, TEs 5, DEF 6; QBs go 5 picks later than ADP, kickers 25 later.

## Limits
- 48 team-seasons; ±12-20 pt standard errors; one projection source; no waivers/trades; best-ball scoring of the lineup.
- Could not replay Claude itself on past drafts: no API access in this sandbox, and research shows LLMs remember past seasons (leakage), so a fair LLM replay needs anonymized players or live/next-season drafts.
