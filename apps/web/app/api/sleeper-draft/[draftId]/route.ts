import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Backup for Draft day's polling when the browser can't reach Sleeper directly: the draft, its picks and its traded picks. */
export async function GET(_request: Request, { params }: { params: { draftId: string } }) {
  if (!/^\d{5,25}$/.test(params.draftId)) return NextResponse.json({ error: "Not a Sleeper draft id." }, { status: 400 });
  const get = (path: string) => fetch(`https://api.sleeper.app/v1/draft/${params.draftId}${path}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null));
  const [draft, picks, tradedPicks] = await Promise.all([get(""), get("/picks"), get("/traded_picks")]);
  if (!draft) return NextResponse.json({ error: "Sleeper doesn't have that draft." }, { status: 404 });
  return NextResponse.json({ draft, picks: picks ?? [], tradedPicks: tradedPicks ?? [] });
}
