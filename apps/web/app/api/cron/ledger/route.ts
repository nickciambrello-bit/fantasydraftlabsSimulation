import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { snapshotLeague, type SnapshotResult } from "@/lib/ledger/snapshot";
import { scoreLedger } from "@/lib/ledger/score";
import { snapshotProjections } from "@/lib/ledger/projectionSnapshot";

// Daily job (vercel.json "crons"): save this week's predictions for every
// connected league, then score every finished week, then save the day's
// projection snapshot (market + ours, see lib/ledger/projectionSnapshot.ts). Needs
// SUPABASE_SERVICE_ROLE_KEY; protected by CRON_SECRET when that is set
// (Vercel sends it automatically on scheduled runs).

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  }
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY is not set, so the prediction ledger can't run." }, { status: 503 });

  const { data, error } = await admin.from("leagues").select("sleeper_league_id");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const leagueIds = [...new Set((data ?? []).map((l) => l.sleeper_league_id as string).filter(Boolean))];

  const snapshots: (SnapshotResult | { league: string; error: string })[] = [];
  for (const id of leagueIds) {
    try {
      snapshots.push(await snapshotLeague(admin, id));
    } catch (e) {
      snapshots.push({ league: id, error: (e as Error).message });
    }
  }
  const scoring = await scoreLedger(admin).catch((e) => ({ scored: 0, error: (e as Error).message }));
  const projections = await snapshotProjections(admin).catch((e) => ({ saved: 0, error: (e as Error).message }));
  return NextResponse.json({ ranAt: new Date().toISOString(), leagues: leagueIds.length, snapshots, scoring, projections });
}
