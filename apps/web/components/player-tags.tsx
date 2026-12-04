import type { RoomPlayer } from "@fantasy-labs/engine";

// Tier badge and draft-board flags next to a player's name (engine draft/signals.ts).
// Flags never change the board order; hover (or tap) a flag for the reason.
export function PlayerTags({ player }: { player: Pick<RoomPlayer, "position" | "tier" | "signals"> }) {
  return (
    <>
      {player.tier !== undefined && (
        <span title={`Tier ${player.tier} at ${player.position}: players in a tier project about the same, so take the one your roster needs.`} className="ml-1 rounded bg-white/10 px-1 text-[10px] text-white/60">
          {player.position} T{player.tier}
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
