# Our projections: data sources, their terms, and what changes if we go public

Written December 2026 for Fantasy Draft Labs. **This is not legal advice.** It is our reading of each source's published terms on the date above. Terms change; check them again, and get a short review from a lawyer, before charging money or launching publicly.

## The short version

- **The formulas are ours.** The projection model (`packages/projections`) is our own code and can be shown, shared or sold as it is.
- **The data sources are the question.** Each source sits behind its own plug-in, so a licensed feed can replace a free one without touching the formulas.
- **Today (personal use):** everything we use is allowed.
- **Free public site:** fine if we show only our own derived numbers (projections, ranges, values) with credit to nflverse, and don't redistribute Sleeper's raw numbers. Sleeper's API terms say non-commercial; a free public tool is not obviously commercial, but ask Sleeper if it grows.
- **Paid product:** needs (1) a commercial license for whatever replaces Sleeper (live status, ADP, league data) and (2) a decision on the stats feed. nflverse is free, but the underlying NFL stats are owned by others, so a paid product should either license a stats feed or get comfortable with that grey area.

## Sources we use

| Source | What we use it for | Personal | Free public tool | Paid product | Show raw numbers publicly? |
|---|---|---|---|---|---|
| **nflverse** (stats, rosters, depth charts, injury reports, schedules + Vegas lines) | All projection inputs | Yes | Yes, with credit | Unclear (grey area) | No: show our derived numbers |
| **Sleeper API** (ADP, league data, live status) | Blending with the market, grading, the app's league features | Yes | Unclear (non-commercial terms) | No, without Sleeper's license | No |
| **FantasyPros** (not connected) | Nothing today | Yes with a Premium key ($8.99/mo) | No, without a license | No, without a license | No |

The same facts live in code: each plug-in in `packages/projections/fdl_proj/sources/` declares a `SourceInfo` (terms, link, attribution, and our yes/no/unclear reading). A test fails if a source is added without them.

### nflverse

- Where: https://github.com/nflverse/nflverse-data (stats, rosters, depth charts, injuries) and https://github.com/nflverse/nfldata (schedules, Vegas lines, coaches).
- Terms as published: the nflverse code is MIT-licensed open source. nflverse also says the NFL data it serves "belong to their respective owners, and are governed by their terms of use."
- What that means for us: free to use and to build on, with credit ("Data: nflverse"). Showing our own projections made from it is the normal, accepted use. Republishing nflverse's raw tables, or selling them, is the grey part, because the stats themselves come from the NFL and its data partners.
- Licensed replacements if needed: Sportradar, SportsDataIO, Stats Perform, FTN Data.

### Sleeper

- Where: https://docs.sleeper.com/
- Terms as published: "free to use for non-commercial purposes"; for commercial use, "reach out to us directly ... to discuss licensing." Stay under 1,000 calls a minute (or risk an IP block); fetch the full players list at most once a day; credit Sleeper when using trending data. Sleeper's general terms of use also limit automated access and commercial use of the service, so stick to the documented API.
- How we use it: ADP to blend with and to grade against; our daily snapshots store Sleeper's numbers in a private table (`projection_snapshots`) for grading only. The app's league features (rosters, matchups, drafts) also come from Sleeper.
- What changes for a paid product: Sleeper would need to agree to a license, or the app would need another league-data path. ADP can come from a licensed feed or from our own users' drafts.

### FantasyPros (not connected)

- Where: https://www.fantasypros.com/api-data/ and https://api.fantasypros.com/public/v2/terms-of-use
- Terms as published: API keys by request. The pricing page lists a free key for non-production use, a Premium key ($8.99/month, included with their HOF plan) for "personal & non-commercial apps", and a custom Commercial license with redistribution rights. Their API terms (2020) also forbid redistributing the data and using it to compete with FantasyPros.
- Why it's here: expert consensus is the classic thing to blend with. If we ever want it, the Premium key is the cheap personal option. A public or paid product needs their Commercial license.

### Injury status and practice reports (December 2026)

- **Game status, body part, notes:** Sleeper's player database (fetched at most twice a day per server, same as before) and Sleeper's weekly projections (live status). Same Sleeper terms as above: fine for personal use, needs Sleeper's license for a paid product. Swap point: `fetchInjuryReport` in `apps/web/lib/players.ts`.
- **Practice participation (DNP / limited / full):** nflverse's copy of the NFL's official practice report (`injuries_<season>.csv`, nflverse-data releases). Sleeper's free API has no practice data. Credit nflverse wherever it is shown (the tag's tooltip does). It lags the real report by a day or two, so every tag names the week.
- **Licensed replacements:** SportsDataIO, Sportradar or Rotowire injury feeds. The app only needs `InjuryInfo` from `apps/web/lib/injuries.ts`, so a new feed is one function.
- Injury tags are display only. They do not change any projection, value or board order; the old rule (Out / IR / suspended project 0 this week) is unchanged.

### Rankings people import themselves (FantasyPros, Footballguys, any site)

- The person uploads a file they exported, or pastes a table they copied, from their own account. We store it privately in their account (row-level security) and use it only for their own boards. We never scrape FantasyPros or Footballguys, never fetch their pages with someone's login, and never show one person's imported rankings to anyone else.
- That matches both sites' terms for personal use. A public "consensus from FantasyPros" feature would need FantasyPros' Commercial license; Footballguys has no public API.
- Code: `apps/web/lib/rankingImport.ts` (recognizes FantasyPros cheat sheet, rankings and ADP exports, Footballguys exports and plain lists), page `/rankings/upload`.

## Rules the code follows so going public doesn't need a rebuild

1. **One plug-in per source, same shape every time.** Stats, rosters, schedules and market (ADP) each have a small module. A licensed feed is a new module with the same functions and columns; the model doesn't change.
2. **Public outputs carry only our derived numbers.** `packages/engine/data/our-projections.json` (committed to this public repo) holds our projections, ranges and opportunity estimates, plus a credits line. No raw rows from any source.
3. **Third-party raw numbers stay private.** Sleeper ADP and projections are saved only in the private Supabase table `projection_snapshots` (no public read access) and used only for grading.
4. **Credits travel with the data.** The projection file has a `credits` field; any page that shows our projections should show it.
5. **Terms are in code and in this doc.** `describe_sources()` lists every source with its terms.

## What would change, step by step

### To share it as a free public site

1. Keep showing only our derived projections and ranges, with "Data: nflverse" credited on the page.
2. Don't show Sleeper ADP or Sleeper projections; show our "value" numbers instead. (The draft tools already compute their own values.)
3. Email Sleeper to confirm a free public tool built on their API is OK, since their terms say non-commercial.
4. Add a short terms/privacy page for the site.

### To charge money

1. **League data and live status:** license Sleeper's API, or connect leagues through platforms that offer commercial APIs.
2. **ADP / market:** replace the Sleeper market plug-in with a licensed feed (e.g. FantasyPros Commercial) or build ADP from our own users' drafts.
3. **Stats:** decide between staying on nflverse (free, grey area for paid use) and licensing a stats feed (Sportradar, SportsDataIO, Stats Perform, FTN). Swapping is one new plug-in.
4. Get a short legal review of the terms above and of our own terms of service.

## How to swap in a licensed feed

1. Add a module in `packages/projections/fdl_proj/sources/` (copy `nflverse.py` or `sleeper.py` for the shape).
2. Register its `SourceInfo` with the terms.
3. Return the same columns: for stats, the `STAT_COLS` in `nflverse.py`; for rosters, the roster columns (team, position, status, ids, birth date, draft pick); for market, `{sleeper_id: {"adp_half_ppr": ...}}`.
4. Point `dataset.py` (stats/rosters) or the blend step (market) at the new module.
5. Run `scripts/backtest_season.py` and `scripts/backtest_weekly.py` and compare with the results in `docs/projections/README.md` before switching.
