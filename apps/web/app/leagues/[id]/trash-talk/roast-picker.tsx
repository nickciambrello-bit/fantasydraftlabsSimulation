"use client";

import { useState } from "react";
import ShareTile from "./share-tile";

type RoastCard = { id: string; team: string; caption: string; src: string };

/** Pick a team, get its roast card. Hottest material first in the list. */
export default function RoastPicker({ cards }: { cards: RoastCard[] }) {
  const [pick, setPick] = useState(cards[0]?.id ?? "");
  const card = cards.find((c) => c.id === pick);
  if (!cards.length) return <p className="text-sm text-fg-muted">Not enough games yet to roast anyone.</p>;
  return (
    <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div>
        <label className="text-xs text-fg-subtle" htmlFor="roast-team">
          Team to roast
        </label>
        <div className="mt-1 flex flex-wrap gap-2" id="roast-team" role="radiogroup">
          {cards.map((c) => (
            <button
              key={c.id}
              role="radio"
              aria-checked={c.id === pick}
              onClick={() => setPick(c.id)}
              className={`rounded-full px-3 py-1.5 text-sm ${c.id === pick ? "bg-accent-500/20 text-accent-200" : "bg-white/5 text-fg-muted hover:text-fg"}`}
            >
              {c.team}
            </button>
          ))}
        </div>
      </div>
      {card && <ShareTile key={card.id} id={card.id} title={`Roast: ${card.team}`} caption={card.caption} src={card.src} />}
    </div>
  );
}
