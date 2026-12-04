# Boom and bust odds, and do risk tags change them?

932 player-seasons with Sleeper ADP 1-180, 2020-2025 (half-PPR, full regular season).
Boom = top-12 finish at his position (top-6 for QB and TE). Bust = under half of his draft-spot price (what players at his positional ADP rank scored in other seasons). Base odds use only position and ADP rank, fitted on the other seasons.

## 1. Base odds from draft position (held-out seasons)

| Outcome | Average odds | Happened | Brier (lower = better) | Brier of one flat rate | Calibration: predicted -> actual by fifths |
|---|---|---|---|---|---|
| boom | 21.5% | 21.5% | 0.1362 | 0.1686 | 6%->4% / 10%->11% / 15%->12% / 23%->24% / 53%->57% |
| bust | 15.2% | 15.2% | 0.1273 | 0.1294 | 7%->11% / 12%->10% / 15%->12% / 19%->20% / 24%->23% |

Base odds by position and positional ADP rank (all seasons pooled):

| Position | Rank | Boom | Bust |
|---|---|---|---|
| QB | QB1 | 70% | 6% |
| QB | QB3 | 46% | 8% |
| QB | QB6 | 31% | 10% |
| QB | QB12 | 19% | 12% |
| QB | QB18 | 14% | 13% |
| QB | QB24 | 11% | 14% |
| RB | RB1 | 90% | 6% |
| RB | RB6 | 50% | 12% |
| RB | RB12 | 30% | 15% |
| RB | RB24 | 15% | 20% |
| RB | RB36 | 10% | 23% |
| RB | RB48 | 7% | 25% |
| RB | RB60 | 5% | 27% |
| WR | WR1 | 89% | 3% |
| WR | WR6 | 48% | 7% |
| WR | WR12 | 28% | 10% |
| WR | WR24 | 14% | 14% |
| WR | WR36 | 9% | 17% |
| WR | WR48 | 7% | 19% |
| WR | WR60 | 5% | 21% |
| TE | TE1 | 76% | 2% |
| TE | TE3 | 48% | 4% |
| TE | TE6 | 30% | 7% |
| TE | TE12 | 17% | 11% |
| TE | TE18 | 11% | 14% |
| TE | TE24 | 8% | 17% |

## 2. Risk tags: tagged players vs their base odds, season by season

Gap = actual rate minus base odds for tagged players (percentage points). A tag counts if the gap has the same sign in 5+ of 6 seasons.

| Tag | Players | Boom gap (avg) | Boom gap by season | Same sign | Bust gap (avg) | Bust gap by season | Same sign |
|---|---|---|---|---|---|---|---|
| age | 137 | -1.2 | -7 / +8 / -8 / +2 / -1 / -2 | 4/6 | +1.4 | +3 / +1 / -15 / -3 / +1 / +13 | 4/6 |
| injury history | 182 | +1.7 | -6 / -0 / -1 / +7 / +5 / +6 | 3/6 | +2.7 | +8 / -1 / -8 / +12 / -2 / +4 | 3/6 |
| new team | 124 | -0.2 | -7 / +0 / +12 / -7 / -2 / +5 | 3/6 | +3.1 | -2 / +1 / -6 / +18 / +2 / +3 | 4/6 |
| new coach | 203 | -0.6 | -2 / -5 / +2 / -5 / +2 / +4 | 3/6 | -2.6 | +4 / -10 / -2 / +0 / -5 / +0 | 3/6 |
| short season | 95 | -4.8 | -8 / -5 / -7 / -4 / -13 / +8 | 5/6 | +8.1 | +15 / +3 / +1 / +15 / +16 / -1 | 5/6 |
| rookie | 114 | -0.0 | +9 / -2 / -8 / +2 / +9 / -8 | 3/6 | +4.4 | +1 / -3 / -3 / +2 / +27 / +0 | 4/6 |

Tags that held (5+ of 6 seasons): short_season (boom/bust)

## 3. Held-out test: base odds vs base odds + tags

For each season, tag shifts are fitted on the other five seasons (all tags, and only the tags that held), then scored on the held-out season.

| Outcome | Base Brier | + all tags | + tags that held | Seasons better (all / held) |
|---|---|---|---|---|
| boom | 0.1362 | 0.1372 | 0.1363 | 1/6 / 4/6 |
| bust | 0.1274 | 0.1288 | 0.1272 | 3/6 / 3/6 |

## 4. Shipped table

Log-odds shifts (all seasons) per tag; only 'held' outcomes are applied in the app:

| Tag | Boom shift | Bust shift | Held | Tagged boom (base) | Tagged bust (base) |
|---|---|---|---|---|---|
| age | -0.09 | +0.10 | - | 20% (21%) | 17% (15%) |
| injury history | +0.13 | +0.19 | - | 20% (18%) | 19% (17%) |
| new team | -0.02 | +0.20 | - | 13% (13%) | 21% (18%) |
| new coach | -0.05 | -0.21 | - | 17% (18%) | 14% (16%) |
| short season | -0.49 | +0.50 | boom, bust | 12% (16%) | 25% (17%) |
| rookie | -0.00 | +0.27 | - | 11% (11%) | 24% (19%) |
