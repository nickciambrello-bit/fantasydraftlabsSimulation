import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { simulateRestOfSeason } from "@fantasy-labs/engine";
import { createClient } from "@/lib/supabase/server";
import { buildKeeperRankings, loadSeasonModel, type KeeperRankingItem } from "@/lib/seasonModel";
import { fetchTradedPicks } from "@/lib/sleeperSeason";
import { normalizePlayerName } from "@/lib/players";
import UseKeeperButton from "./use-keeper-button";
import { describeKeeperRules, fetchSavedRules } from "@/lib/leagueRules";

export const dynamic = "force-dynamic";

const fmt = (n: number) => (Math.round(n * 10) / 10).toFixed(1);

// Draft > Prep > Keepers. Keeper Rankings: the original app's keeper rankings (best option, ranked
// pool, top 5 options per team with band, reason, keep round, cost slot and
// "Use keeper"), rebuilt on the simulation engine and the league's real rules.
export default async function KeeperRankingsPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { team?: string };
}) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: league } = await supabase
    .from("leagues")
    .select("id, name, sleeper_league_id, sleeper_username")
    .eq("id", params.id)
    .eq("user_id", user.id)
    .single();
  if (!league) notFound();

  const [model, tradedPicks, { data: savedKeepers }] = await Promise.all([
    fetchSavedRules(supabase, league.id).then((saved) => loadSeasonModel(league.sleeper_league_id, `${league.id}|keepers`, saved)),
    fetchTradedPicks(league.sleeper_league_id),
    supabase.from("keepers").select("sleeper_user_id, manager_name, player_name, player_position, round").eq("league_id", league.id).order("round"),
  ]);
  const { rosters, names, draftSeason, keepers, keptThisYear } = model;
  const n = rosters.length;

  const outlooks = model.inSeason ? simulateRestOfSeason(model.teams, model.simOptions) : null;
  const uniform = Array.from({ length: n }, () => 1 / n);
  const oddsFor = (rosterId: number) => outlooks?.find((o) => o.id === String(rosterId))?.slotOdds ?? uniform;
  const pickOwner = new Map<string, number>();
  for (const t of tradedPicks) if (Number(t.season) === draftSeason) pickOwner.set(`${t.round}-${t.roster_id}`, t.owner_id);
  const ownsRound = (rosterId: number, round: number) => (pickOwner.get(`${round}-${rosterId}`) ?? rosterId) === rosterId;

  const rankings = buildKeeperRankings(model, oddsFor, ownsRound);
  const all = [...rankings.values()].flat().sort((a, b) => b.surplus - a.surplus);
  const best = all[0] && all[0].surplus > 0 ? all[0] : null;
  const pool = all.filter((i) => i.surplus > 0).length;

  const ownerOf = (rosterId: number) => rosters.find((r) => r.roster_id === rosterId)?.owner_id ?? null;
  const teamName = (rosterId: number) => names[rosterId]?.name ?? `Team ${rosterId}`;
  const kept = new Set(
    (savedKeepers ?? []).map((k) => `${k.sleeper_user_id ?? k.manager_name}|${normalizePlayerName(k.player_name)}`)
  );
  const selected = Number(searchParams.team) || null;
  const shownTeams = rosters.map((r) => r.roster_id).filter((id) => !selected || id === selected);
  const pickLabel = (pick: number) => {
    const round = Math.floor((pick - 0.5) / n) + 1;
    const inRound = Math.min(n, Math.max(1, Math.round(pick - (round - 1) * n)));
    return `${round}.${String(inRound).padStart(2, "0")}`;
  };

  const row = (item: KeeperRankingItem, rank: number) => {
    const owner = ownerOf(item.rosterId);
    const alreadyKept = kept.has(`${owner ?? teamName(item.rosterId)}|${normalizePlayerName(item.name)}`);
    return (
      <article key={item.playerId} className="grid grid-cols-[2rem_1fr] gap-3 border-t border-white/10 py-3 sm:grid-cols-[2rem_1fr_repeat(4,5.5rem)_6.5rem]">
        <div className="text-lg font-semibold text-fg-subtle">{rank}</div>
        <div>
          <strong>{item.name}</strong>
          <span className="block text-xs text-fg-subtle">
            {item.position} - {item.team ?? "FA"}
            {item.age !== null && ` - age ${Math.floor(item.age)}`} - {item.band}
            {item.undrafted && " - undrafted"}
          </span>
          <p className="mt-1 text-xs text-fg-muted">{item.reason}</p>
          <span className="mt-1 block text-xs text-fg-subtle sm:hidden">
            Keep R{item.costRound} · {item.costPick ? `≈ ${pickLabel(item.costPick)}` : "pick missing"} · {draftSeason} value {fmt(item.value)} (likely R{item.roundRange[0]}-{item.roundRange[1]}) ·
            surplus {item.surplus > 0 ? `+${fmt(item.surplus)}` : "0"}
          </span>
        </div>
        <Stat label="Keep" value={`R${item.costRound}`} />
        <Stat label="Cost slot" value={item.costPick ? `≈ ${pickLabel(item.costPick)}` : `R${item.costRound} missing`} warn={!item.ownsPick} />
        <Stat
          label={`${draftSeason} value`}
          value={fmt(item.value)}
          hint={item.roundRange[0] === item.roundRange[1] ? `plays like R${item.valueRound}` : `likely R${item.roundRange[0]}-${item.roundRange[1]}`}
        />
        <Stat label="Surplus" value={item.surplus > 0 ? `+${fmt(item.surplus)}` : "0"} good={item.surplus > 0} />
        <div className="col-span-2 flex items-center gap-2 sm:col-span-1 sm:flex-col sm:items-end">
          <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs">{item.band}</span>
          <UseKeeperButton
            leagueId={league.id}
            sleeperUserId={owner}
            managerName={teamName(item.rosterId)}
            playerName={item.name}
            position={item.position}
            round={item.costRound}
            alreadyKept={alreadyKept}
            disabled={!item.ownsPick}
          />
        </div>
      </article>
    );
  };

  return (
    <main className="mx-auto max-w-5xl px-4 py-10">
      <Link href={`/leagues/${league.id}`} className="text-sm text-fg-subtle hover:underline">
        &larr; Prep
      </Link>
      <div className="mb-2 mt-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wide text-fg-subtle">Keepers</p>
          <h1 className="text-xl font-semibold">Keeper Rankings for {draftSeason}</h1>
        </div>
        <form className="flex items-center gap-2 text-sm">
          <select name="team" defaultValue={selected ?? ""} className="rounded-md border border-white/10 bg-black/30 px-3 py-2 outline-none">
            <option value="">All teams</option>
            {rosters.map((r) => (
              <option key={r.roster_id} value={r.roster_id}>
                {teamName(r.roster_id)}
              </option>
            ))}
          </select>
          <button className="rounded-md border border-white/10 bg-white/5 px-3 py-2 hover:border-white/30">Show</button>
        </form>
      </div>
      <p className="mb-6 text-sm text-fg-muted">
        Your rules: {describeKeeperRules(model.rules, keepers)}{" "}
        <Link href={`/leagues/${league.id}/settings`} className="text-accent-300 hover:underline">
          Change
        </Link>
        . Values look ahead to {draftSeason}: running backs and receivers
        are adjusted for age, from how players like them have actually aged since 2018.
      </p>

      <div className="mb-6 flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-white/5 p-3 text-sm">
        <span className="text-fg-subtle">Saved keepers:</span>
        {(savedKeepers ?? []).length === 0 && <span className="text-fg-subtle">none yet</span>}
        {(savedKeepers ?? []).map((k) => (
          <span key={`${k.manager_name}-${k.player_name}`} className="rounded-full border border-keeper-500/30 bg-keeper-500/10 px-2.5 py-0.5 text-xs">
            {k.player_name} <span className="text-fg-subtle">· {k.manager_name} · R{k.round}</span>
          </span>
        ))}
        <Link href={`/leagues/${league.id}/keepers/log`} className="ml-auto text-xs text-accent-300 hover:underline">
          Log or remove keepers &rarr;
        </Link>
      </div>

      <div className="mb-8 grid gap-3 sm:grid-cols-3">
        <Card eyebrow="Best option" title={best ? best.name : "No keeper beats its pick"}>
          {best
            ? `${teamName(best.rosterId)} can keep him in round ${best.costRound} for about +${fmt(best.surplus)} points of surplus.`
            : "No roster player projects to be worth more than the pick he'd cost."}
        </Card>
        <Card eyebrow="Formula" title="Projected value minus pick cost">
          {`${draftSeason} points above a replacement starter at his position, minus what the pick he costs is worth at that team's likely draft slot (season simulated, then your league's draft order${model.rules.lottery === "royal-rumble" ? " and Royal Rumble" : model.rules.lottery !== "none" ? " and lottery" : ""}).`}
        </Card>
        <Card eyebrow="Ranked pool" title={String(pool)}>
          {`Roster players worth more than their keeper cost. ${keptThisYear.size} players kept this year aren't eligible again.`}
        </Card>
      </div>

      <div className="space-y-5">
        {shownTeams.map((rosterId) => {
          const items = (rankings.get(rosterId) ?? []).slice(0, 5);
          const odds = oddsFor(rosterId);
          const slot = odds.reduce((s, p, i) => s + p * (i + 1), 0);
          return (
            <section key={rosterId} className="rounded-xl border border-white/10 bg-white/5 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <p className="text-xs uppercase tracking-wide text-fg-subtle">Top 5 keeper options</p>
                  <h2 className="font-medium">{teamName(rosterId)}</h2>
                </div>
                <span className="text-xs text-fg-subtle">Expected draft slot {fmt(slot)}</span>
              </div>
              {items.length ? items.map((item, i) => row(item, i + 1)) : <p className="mt-2 text-sm text-fg-subtle">No eligible players found.</p>}
            </section>
          );
        })}
      </div>

      <p className="mt-6 text-xs text-fg-subtle">
        {draftSeason} value: average weekly projection for the rest of this season (Sleeper, your scoring) above a replacement starter at
        his position (with 12 teams and 1 QB, the 13th-best QB; about the 30th RB and WR, 13th TE), times 17 games, times 0.85 for games
        typically missed. Running backs and receivers are then adjusted for age: from 2018-2025, a 30-year-old RB kept about 84% of a typical
        starter&apos;s production the next year and a 24-year-old about 107% (tested on past seasons; QBs and TEs showed no reliable age effect, so
        they aren&apos;t adjusted). &quot;Likely R#-#&quot; is the middle half of outcomes for players like him. Team changes and rookies come with our own
        projections later. Cost slot is the expected pick, snake order. Pick values: what players taken there have scored the next season (2018-2025),
        shifted for keepers. {model.inSeason ? "" : "The season is over, so draft slots are treated as equally likely until the order is set."}
      </p>
    </main>
  );
}

function Card({ eyebrow, title, children }: { eyebrow: string; title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-4">
      <p className="text-xs uppercase tracking-wide text-fg-subtle">{eyebrow}</p>
      <h3 className="mt-1 font-medium">{title}</h3>
      <p className="mt-1 text-sm text-fg-muted">{children}</p>
    </div>
  );
}

function Stat({ label, value, hint, warn, good }: { label: string; value: string; hint?: string; warn?: boolean; good?: boolean }) {
  return (
    <div className="hidden text-right sm:block">
      <span className="block text-xs text-fg-subtle">{label}</span>
      <b className={warn ? "text-warn-300" : good ? "text-good-300" : ""}>{value}</b>
      {hint && <span className="block text-xs text-fg-subtle">{hint}</span>}
    </div>
  );
}
