import type { RoomPlayer } from "@fantasy-labs/engine";
import { Hint } from "./hint";
import { InjuryTag } from "./injury-tag";

const pct = (x: number) => `${Math.round(x * 100)}%`;

// Tier badge, boom / bust odds and draft-board flags next to a player's name
// (engine draft/signals.ts, projections/boomBust.ts). None of them change the
// board order; hover or tap for the reason (see Hint).
export function PlayerTags({ player }: { player: Pick<RoomPlayer, "position" | "tier" | "signals" | "boomBust" | "injury"> }) {
  const bb = player.boomBust;
  const top = player.position === "QB" || player.position === "TE" ? 6 : 12;
  return (
    <>
      <InjuryTag injury={player.injury} />
      {player.tier !== undefined && (
        <Hint
          text={`Tier ${player.tier} at ${player.position}: players in a tier project about the same, so take the one your roster needs.`}
          className="ml-1 rounded bg-white/10 px-1 text-[10px] text-fg-muted"
        >
          {player.position} T{player.tier}
        </Hint>
      )}
      {bb && (
        <Hint
          text={
            `Boom = a top-${top} ${player.position} season; bust = under half the points players drafted at his spot usually score. ` +
            `From how players drafted at this spot really finished in 2020-2025` +
            (bb.movedBy.length ? `, adjusted for his risk tags (${bb.movedBy.join(", ").replace(/_/g, " ")}; usual for this spot: boom ${pct(bb.baseBoom)}, bust ${pct(bb.baseBust)}).` : ".") +
            " Nobody can reliably say which players will boom, so this shows the risk of the draft spot, not a prediction."
          }
          className="ml-1 rounded bg-white/5 px-1 text-[10px] text-fg-muted"
        >
          <span className="text-good-300/90">{pct(bb.boom)}</span> boom · <span className="text-bad-300/90">{pct(bb.bust)}</span> bust
        </Hint>
      )}
      {player.signals?.map((s) => (
        <Hint
          key={s.key}
          text={s.why}
          className={`ml-1 rounded px-1 text-[10px] ${s.tone === "good" ? "bg-good-500/15 text-good-300" : "bg-warn-500/15 text-warn-300"}`}
        >
          {s.tone === "good" ? "+" : "-"} {s.label}
        </Hint>
      ))}
    </>
  );
}
