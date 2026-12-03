# Fantasy Labs

Simulation-first fantasy football. One engine powers an MCP server (Claude and
other AI assistants), a web app, and a mobile app.

## Use it from Claude (or any AI with MCP connectors)

Connector link: **https://fantasydraftlabs-simulation.vercel.app/api/mcp**

1. Make a free account on the site and connect your Sleeper league.
2. In Claude: **Settings > Connectors > Add custom connector**, paste the link, click **Add**, then **Connect** and sign in with your site account.
3. Ask things like "who should I start this week?", "is this trade good for me?" or "who's my best keeper?".

The AI only reads, and only the leagues, uploaded rankings and saved keepers of the account that signed in.
Server owners: set `MCP_AUTH_SECRET` (any long random text) in the Vercel project's environment variables.

## Layout

| Path | What it is |
|---|---|
| `packages/engine` | Pure TypeScript simulation engine. Seeded RNG (`createRng`) so every sim is reproducible. Draft sims (mock, strategy, league, pick lab); **player outlooks** built from 1,500 real drafted player-seasons (2018-2025, nflverse stats + historical ADP) with calibrated ranges; a **player-level season simulator** with playoff brackets and paired A/B comparisons; a **weekly matchup simulator** and start/sit optimizer that picks the lineup with the best win probability. Backtest: [docs/backtests/player-outlooks.md](docs/backtests/player-outlooks.md). |
| `packages/projections` | **Our own projections** (Python, free nflverse data): season + weekly, with floors/ceilings. Rebuilt daily by the "Projections" workflow into `packages/engine/data/our-projections.json`. Method and results: [docs/projections](docs/projections/README.md); data sources, their terms and what changes to go public: [docs/projections/data-sources-and-going-public.md](docs/projections/data-sources-and-going-public.md). |
| `apps/web` | Next.js 14 + Supabase web app. Each league has three sections: **Draft** (pre-draft tools), **Season** (in-season tools; start/sit is live) and **Playoffs** (the playoff race tracker, served from `apps/web/public/playoff-tracker`). |
| `apps/web/app/api/mcp` | Remote MCP connector (tools in `apps/web/lib/ai/tools.ts`, sign-in in `apps/web/lib/ai/oauth.ts` + `app/oauth`). |
| `apps/mcp` | Local MCP server for Claude Desktop: odds, weather, ESPN injuries/news/depth charts, nflverse usage + Next Gen Stats, and a local SQLite store of your Sleeper league's full history. See [apps/mcp/README.md](apps/mcp/README.md). |
| `supabase/legacy` | SQL schema files from the original app, in the order they were applied. |

Coming next: `packages/data` (nflverse + Sleeper ingest), `apps/api` (REST),
`apps/mobile` (Expo).

## Develop

```bash
pnpm install
pnpm test        # engine tests
pnpm typecheck
pnpm --filter @fantasy-labs/web dev
```

## Database setup (Supabase)

In your Supabase project, open **SQL Editor > New query**, paste all of [`supabase/setup.sql`](supabase/setup.sql) and click **Run**. It only adds missing tables, columns and policies (nothing is dropped or changed), so it is safe on an existing project and safe to run again. Then under **Authentication > URL Configuration**, set **Site URL** to your Vercel URL so sign-up confirmation links work.

## Deploying the web app on Vercel

Set the project's **Root Directory** to `apps/web`. Vercel detects pnpm
workspaces and installs from the repo root. Environment variables are the same
as before (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`).
