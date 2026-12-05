// Public download of our own rankings: /api/expert-rankings?view=weekly|draft&pos=QB|RB|WR|TE&format=tsv|csv|json
// No sign-in (FantasyPros' feed reader and anyone else can fetch it). Ours only: see lib/expertRankings.ts.
import { ourProjections } from "@fantasy-labs/engine/our-projections";
import { draftList, parsePos, parseView, toCsv, toTsv, weeklyList } from "@/lib/expertRankings";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const u = new URL(req.url);
  const pos = parsePos(u.searchParams.get("pos"));
  const view = parseView(u.searchParams.get("view"));
  const format = u.searchParams.get("format") ?? "tsv";
  const list = view === "weekly" ? weeklyList(ourProjections, pos) : draftList(ourProjections, pos);
  if (!list) return new Response("No weekly rankings right now (offseason).\n", { status: 404 });
  const name = `fantasy-draft-labs-${view}-${list.week ? `week${list.week}-` : ""}${pos.toLowerCase()}`;
  if (format === "json") return Response.json(list);
  const csv = format === "csv";
  return new Response(csv ? toCsv(list) : toTsv(list), {
    headers: {
      "content-type": `${csv ? "text/csv" : "text/tab-separated-values"}; charset=utf-8`,
      "content-disposition": `inline; filename="${name}.${csv ? "csv" : "txt"}"`,
      "cache-control": "public, max-age=300",
    },
  });
}
