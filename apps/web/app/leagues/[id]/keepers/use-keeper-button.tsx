"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

// Saves a ranked keeper to the league's Keepers list (same table the Keepers page uses).
export default function UseKeeperButton({
  leagueId,
  sleeperUserId,
  managerName,
  playerName,
  position,
  round,
  alreadyKept,
  disabled,
}: {
  leagueId: string;
  sleeperUserId: string | null;
  managerName: string;
  playerName: string;
  position: string | null;
  round: number;
  alreadyKept: boolean;
  disabled?: boolean;
}) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">(alreadyKept ? "saved" : "idle");

  async function save() {
    setState("saving");
    const supabase = createClient();
    const { error } = await supabase.from("keepers").insert({
      league_id: leagueId,
      sleeper_user_id: sleeperUserId,
      manager_name: managerName,
      player_name: playerName,
      player_position: position,
      round,
    });
    setState(error ? "error" : "saved");
    if (!error) router.refresh();
  }

  if (state === "saved") return <span className="rounded bg-keeper-500/20 px-2 py-1 text-xs text-keeper-300">Keeping</span>;
  return (
    <span className="inline-flex items-center gap-2">
      {state === "error" && <span className="text-xs text-bad-300">Couldn&apos;t save.</span>}
    <button
      type="button"
      onClick={save}
      disabled={disabled || state === "saving"}
      className="rounded bg-accent-500 px-2 py-1 text-xs font-medium text-black hover:bg-accent-400 disabled:opacity-40"
    >
      {state === "saving" ? "..." : state === "error" ? "Retry" : "Use keeper"}
    </button>
    </span>
  );
}
