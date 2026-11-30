# Fantasy Labs

Simulation-first fantasy football. One engine powers an MCP server (Claude and
other AI assistants), a web app, and a mobile app.

## Layout

| Path | What it is |
|---|---|
| `packages/engine` | Pure TypeScript simulation engine. Seeded RNG (`createRng`) so every sim is reproducible. Draft sims (mock, strategy, league, pick lab); **player outlooks** built from 1,500 real drafted player-seasons (2018-2025, nflverse stats + historical ADP) with calibrated ranges; a **player-level season simulator** with playoff brackets and paired A/B comparisons; a **weekly matchup simulator** and start/sit optimizer that picks the lineup with the best win probability. Backtest: [docs/backtests/player-outlooks.md](docs/backtests/player-outlooks.md). |
| `apps/web` | Next.js 14 + Supabase web app. Each league has three sections: **Draft** (pre-draft tools), **Season** (in-season tools; start/sit is live) and **Playoffs** (the playoff race tracker, served from `apps/web/public/playoff-tracker`). |
| `apps/mcp` | MCP server for Claude Desktop: odds, weather, ESPN injuries/news/depth charts, nflverse usage + Next Gen Stats, and a local SQLite store of your Sleeper league's full history. See [apps/mcp/README.md](apps/mcp/README.md). |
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
