# Consistency rating: pre-draft test

## 1. Is consistency a lasting trait?

Players with 6+ games in both seasons and 5+ points a game last season. Correlation between last season's number and this season's (1 = perfectly repeatable, 0 = pure luck). For comparison: how repeatable plain points per game are.

| Position | Players | Points per game | Raw week-to-week swing (sd/avg) | Consistency rating (steadiness vs similar scorers) |
|---|---|---|---|---|
| QB | 162 | 0.52 | 0.16 | 0.12 |
| RB | 299 | 0.66 | 0.39 | 0.13 |
| WR | 467 | 0.64 | 0.25 | 0.08 |
| TE | 175 | 0.56 | 0.08 | -0.00 |
| All | 1103 | 0.75 | 0.37 | 0.08 |

Consistency rating repeatability by season: 2020: 0.09, 2021: 0.13, 2022: 0.03, 2023: 0.05, 2024: 0.02, 2025: 0.18

## 2. Did steadier players beat their draft price?

800 drafted player-seasons (ADP top 180, half-PPR) with 6+ games last season. Result = points in weeks 1-14 compared with what players drafted at the same positional spot scored in other seasons (+10% = scored 10% more than his price).

| Group (last season) | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | All |
|---|---|---|---|---|---|---|---|
| steadiest third by consistency rating | -1% | -0% | -1% | +8% | +5% | +1% | +2.0% |
| middle third by consistency rating | -6% | +7% | +10% | +17% | +18% | -2% | +7.3% |
| streakiest third by consistency rating | +2% | +14% | +8% | +3% | +7% | -2% | +5.2% |
| **steadiest minus streakiest (consistency rating)** | -3 | -14 | -9 | +5 | -2 | +2 | -3.3 (same sign 4/6) |
| steadiest third by raw swing | -2% | -2% | +2% | +5% | +5% | -1% | +1.2% |
| middle third by raw swing | -4% | +9% | +9% | +16% | +15% | -0% | +7.4% |
| streakiest third by raw swing | +1% | +13% | +5% | +8% | +10% | -1% | +6.1% |
| **steadiest minus streakiest (raw swing)** | -4 | -15 | -3 | -3 | -5 | -0 | -4.9 (same sign 6/6) |

By position (steadiest minus streakiest third by consistency rating, all seasons):

| Position | Gap | Seasons steadier did better |
|---|---|---|
| QB | +8.0 | 5/6 |
| RB | -0.2 | 5/6 |
| WR | -3.7 | 2/6 |
| TE | -22.8 | 1/6 |

Fitted price change per 1 sd of steadiness (fitted on the other seasons, used by the 'fitted' bot): 2020: +0.3%, 2021: +1.7%, 2022: +1.0%, 2023: +0.0%, 2024: -0.2%, 2025: -0.4%

## 3. Draft replay: real drafts, bot takes a seat

8,404 team-seasons from real Sleeper drafts 2022-2025 (2 seats per league). Points = best weekly lineup, weeks 1-14. All-play = share of the other teams' weekly scores the team beat (50% = average). Compared with the current board in the same seat.

| Board | Points vs current | 95% range (by season) | Seasons better | All-play win % | All-play vs current (pts of %) | 95% range | Weeks over league median |
|---|---|---|---|---|---|---|---|
| Plain ADP | -25.5 | -48.9 to -3.7 | 0/4 | 60.0% | -2.01 | -3.86 to -0.31 | 62.8% |
| Current board (ADP price + lineup need) | +0.0 | +0.0 to +0.0 | - | 62.0% | +0.00 | +0.00 to +0.00 | 65.3% |
| Control: zero-strength (must be +0) | +0.0 | +0.0 to +0.0 | 0/4 | 62.0% | +0.00 | +0.00 to +0.00 | 65.3% |
| Control: random nudges, same size as light | -25.8 | -95.6 to +38.8 | 1/4 | 59.9% | -2.14 | -7.30 to +2.63 | 62.4% |
| + consistency, light (up to +-20%) | -112.3 | -186.6 to -34.5 | 0/4 | 53.1% | -8.94 | -15.53 to -2.06 | 53.8% |
| + consistency, very strong (up to +-50%) | -171.1 | -298.7 to -35.7 | 0/4 | 48.5% | -13.52 | -24.35 to -2.04 | 48.1% |
| + consistency, strength fitted on other seasons | -6.8 | -56.6 to +45.1 | 2/4 | 61.4% | -0.60 | -4.44 to +3.41 | 64.4% |
| + raw swing (sd/avg), light | -66.5 | -86.5 to -46.2 | 0/4 | 56.7% | -5.31 | -7.03 to -3.55 | 58.6% |
| Consistency first: order 50% ADP / 50% consistency | -175.5 | -315.8 to -29.3 | 0/4 | 48.2% | -13.86 | -25.21 to -2.00 | 47.2% |
| + consistency, strong (up to +-40%) | -156.1 | -263.1 to -43.2 | 0/4 | 49.7% | -12.36 | -21.55 to -2.67 | 49.5% |
| + consistency, light, QBs only | -31.2 | -71.7 to +7.4 | 1/4 | 59.5% | -2.47 | -5.90 to +0.80 | 62.2% |

Points vs current, by season: Control: zero-strength (must be +0): 2022 +0, 2023 +0, 2024 +0, 2025 +0; Control: random nudges, same size as light: 2022 +16, 2023 -60, 2024 -1, 2025 -68; + consistency, light (up to +-20%): 2022 -120, 2023 -172, 2024 -90, 2025 -60; + consistency, very strong (up to +-50%): 2022 -210, 2023 -256, 2024 -133, 2025 -69; + consistency, strength fitted on other seasons: 2022 -33, 2023 -34, 2024 +27, 2025 +17; + raw swing (sd/avg), light: 2022 -60, 2023 -85, 2024 -65, 2025 -56; Consistency first: order 50% ADP / 50% consistency: 2022 -177, 2023 -292, 2024 -143, 2025 -77; + consistency, strong (up to +-40%): 2022 -164, 2023 -238, 2024 -141, 2025 -70; + consistency, light, QBs only: 2022 -27, 2023 -54, 2024 +1, 2025 -48

