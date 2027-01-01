// "Signal or noise?" on the player pop-up (lib/signalNoise.ts). Explanation only.

import type { SignalNoise } from "@/lib/signalNoise";
import { Hint } from "./hint";

const fmt = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmt(Math.abs(n))}`;
const pct = (n: number) => `${Math.round(Math.min(1, Math.max(0, n)) * 100)}%`;

const TAG: Record<SignalNoise["verdict"], { text: string; cls: string }> = {
  usage: { text: "Signal", cls: "bg-good-500/20 text-good-200" },
  touchdowns: { text: "Noise", cls: "bg-warn-500/20 text-warn-200" },
  mixed: { text: "Mixed", cls: "bg-white/10 text-fg-muted" },
  "on track": { text: "On track", cls: "bg-white/10 text-fg-muted" },
};

export function SignalNoiseView({ s, name }: { s: SignalNoise; name: string }) {
  const tag = TAG[s.verdict];
  const label: Record<string, { title: string; detail: string }> = {
    usage: { title: "Workload", detail: `${fmt(s.usage.actual)} ${s.usage.label} a game vs ${fmt(s.usage.expected)} expected` },
    efficiency: { title: "Efficiency", detail: "yards and catches per opportunity" },
    touchdowns: { title: "Touchdowns", detail: `${s.tds.actual.toFixed(2)} a game vs ${s.tds.expected.toFixed(2)} expected` },
  };
  const first = name.split(" ")[0];
  return (
    <section className="mt-5" aria-label="Signal or noise">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <h3 className="text-xs font-medium uppercase tracking-wide text-fg-subtle">Signal or noise?</h3>
        <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${tag.cls}`}>{tag.text}</span>
      </div>
      <p className="text-sm text-fg">{s.headline}</p>

      <div className="mt-2 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-lg bg-white/5 px-2 py-1.5">
          <p className="text-[11px] text-fg-subtle">Expected</p>
          <p className="text-base font-semibold tabular-nums">{fmt(s.expected)}</p>
        </div>
        <div className="rounded-lg bg-white/5 px-2 py-1.5">
          <p className="text-[11px] text-fg-subtle">So far ({s.games} g)</p>
          <p className="text-base font-semibold tabular-nums">{fmt(s.actual)}</p>
        </div>
        <div className="rounded-lg bg-accent-500/15 px-2 py-1.5">
          <p className="text-[11px] text-fg-subtle">
            <Hint text="Points a game to expect the rest of the way: what we expected, plus the share of each part below that carried over in past seasons at this point of the season.">Believe now</Hint>
          </p>
          <p className="text-base font-semibold tabular-nums text-accent-100">{fmt(s.believe)}</p>
        </div>
      </div>
      <p className="mt-1 text-center text-[11px] text-fg-subtle">points a game</p>

      <table className="mt-2 w-full text-xs">
        <tbody>
          {s.parts.map((p) => (
            <tr key={p.key} className="border-b border-white/[0.06] align-top">
              <td className="py-1.5 pr-2">
                <span className="font-medium text-fg">{label[p.key].title}</span>
                <span className="block text-fg-subtle">{label[p.key].detail}</span>
              </td>
              <td className={`py-1.5 pr-2 text-right tabular-nums ${p.points > 0 ? "text-good-200" : p.points < 0 ? "text-bad-200" : "text-fg-muted"}`}>{signed(p.points)}</td>
              <td className="whitespace-nowrap py-1.5 text-right text-fg-subtle">{pct(p.keeps)} sticks</td>
            </tr>
          ))}
        </tbody>
      </table>
      {s.snaps.season !== null && (
        <p className="mt-2 text-xs text-fg-muted">
          {first} is playing {pct(s.snaps.season)} of the snaps
          {s.snaps.last3 !== null && Math.abs(s.snaps.last3 - s.snaps.season) >= 0.05 ? ` (${pct(s.snaps.last3)} over the last three)` : ""}.
        </p>
      )}
      <p className="mt-2 text-[11px] leading-snug text-fg-subtle">
        Expected = his week {s.expectedWeek} projection. &quot;Sticks&quot; = how much of that part usually carried into the rest of the season for {s.position}s at this point in 2021-2026. Explanation only: it doesn&apos;t change any projection or ranking. This week&apos;s projection above also counts the matchup and the latest news.
      </p>
    </section>
  );
}
