import type { RoomPlayer } from "@fantasy-labs/engine";

const pct = (x: number) => `${Math.round(x * 100)}%`;

// Tier badge, boom / bust odds and draft-board flags next to a player's name
// (engine draft/signals.ts, projections/boomBust.ts). None of them change the
// board order; hover (or tap) for the reason.
export function PlayerTags({ player }: { player: Pick<RoomPlayer, "position" | "tier" | "signals" | "boomBust"> }) {
  const bb = player.boomBust;
  const top = player.position === "QB" || player.position === "TE" ? 6 : 12;
  return (
    <>
      {player.tier !== undefined && (
        <span title={`Tier ${player.tier} at ${player.position}: players in a tier project about the same, so take the one your roster needs.`} className="ml-1 rounded bg-white/10 px-1 text-[10px] text-white/60">
          {player.position} T{player.tier}
        </span>
      )}
      {bb && (
        <span
          title={
            `Boom = a top-${top} ${player.position} season; bust = under half the points players drafted at his spot usually score. ` +
            `From how players drafted at this spot really finished in 2020-2025` +
            (bb.movedBy.length ? `, adjusted for his risk tags (${bb.movedBy.join(", ").replace(/_/g, " ")}; usual for this spot: boom ${pct(bb.baseBoom)}, bust ${pct(bb.baseBust)}).` : ".") +
            " Nobody can reliably say which players will boom, so this shows the risk of the draft spot, not a prediction."
          }
          className="ml-1 cursor-help rounded bg-white/5 px-1 text-[10px] text-white/60"
        >
          <span className="text-emerald-300/90">{pct(bb.boom)}</span> boom · <span className="text-rose-300/90">{pct(bb.bust)}</span> bust
        </span>
      )}
      {player.signals?.map((s) => (
        <span
          key={s.key}
          title={s.why}
          className={`ml-1 cursor-help rounded px-1 text-[10px] ${s.tone === "good" ? "bg-sky-500/15 text-sky-300" : "bg-amber-500/15 text-amber-300"}`}
        >
          {s.tone === "good" ? "+" : "-"} {s.label}
        </span>
      ))}
    </>
  );
}
