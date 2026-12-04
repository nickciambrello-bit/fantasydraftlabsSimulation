"use client";

import { useMemo, useState } from "react";
import { buildProposal, MAX_RULEBOOK_CHARS, type RawReading } from "@/lib/rulebook";
import type { LeagueRules } from "@/lib/leagueRules";

// "Paste your rulebook": Claude reads the league's written rules and this
// shows what it understood, next to the rulebook's own words. Nothing changes
// until the person presses "Use these settings", and nothing is saved until
// they press Save on the form below.
export default function RulebookReader({
  leagueId,
  current,
  keepersEnabled,
  initialReading,
  onApply,
}: {
  leagueId: string;
  current: LeagueRules;
  keepersEnabled: boolean;
  /** A reading passed in a link (from the Claude connector). */
  initialReading?: RawReading | null;
  onApply: (rules: LeagueRules, keepersEnabled: boolean) => void;
}) {
  const [open, setOpen] = useState(Boolean(initialReading));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState<RawReading | null>(initialReading ?? null);
  const [applied, setApplied] = useState(false);
  // Compared with the rules as they were when the reading came back.
  const [base, setBase] = useState({ rules: current, keepersEnabled });
  const proposal = useMemo(() => (reading ? buildProposal(reading, base.rules, base.keepersEnabled) : null), [reading, base]);

  async function read() {
    setBusy(true);
    setError(null);
    setApplied(false);
    try {
      const res = await fetch(`/api/leagues/${leagueId}/read-rulebook`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const data = (await res.json().catch(() => ({}))) as { reading?: RawReading; error?: string };
      if (!res.ok || !data.reading) throw new Error(data.error || "Couldn't read the rulebook. Try again.");
      setBase({ rules: current, keepersEnabled });
      setReading(data.reading);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className="rounded-lg border border-accent-400/30 bg-accent-400/5 p-4">
        <p className="font-medium text-fg">Have your rules written down?</p>
        <p className="mt-1 text-fg-muted">Paste your league&apos;s rulebook and Claude fills in these settings for you. You check everything before it&apos;s saved.</p>
        <button type="button" onClick={() => setOpen(true)} className="btn-primary mt-3">
          Paste your rulebook
        </button>
      </div>
    );
  }

  if (!proposal) {
    return (
      <div className="space-y-3 rounded-lg border border-accent-400/30 bg-accent-400/5 p-4">
        <p className="font-medium text-fg">Paste your league&apos;s rules</p>
        <p className="text-fg-muted">The whole constitution is fine. Scoring and roster spots come from Sleeper, so the parts that matter here are keepers, next year&apos;s draft order and playoffs.</p>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={10}
          maxLength={MAX_RULEBOOK_CHARS}
          placeholder="e.g. Each team may keep 1 player. A keeper costs the round he was drafted in. Undrafted players cost their ADP round + 2..."
          className="w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 outline-none focus:border-white/30"
        />
        {error && <p className="text-warn-300">{error}</p>}
        <div className="flex gap-2">
          <button type="button" onClick={read} disabled={busy || text.trim().length < 20} className="btn-primary disabled:opacity-50">
            {busy ? "Claude is reading it (up to a minute)..." : "Read my rules"}
          </button>
          <button type="button" onClick={() => setOpen(false)} className="rounded-md px-3 py-2 text-fg-subtle hover:text-fg">
            Cancel
          </button>
        </div>
      </div>
    );
  }

  const nothing = !proposal.changes.length && !proposal.unsupported.length && !proposal.unclear.length;
  return (
    <div className="space-y-4 rounded-lg border border-accent-400/30 bg-accent-400/5 p-4">
      <p className="font-medium text-fg">Here&apos;s what I understood</p>
      {nothing && <p className="text-fg-muted">I didn&apos;t find any keeper, draft order or playoff rules in that text.</p>}

      {proposal.changes.length > 0 && (
        <ul className="space-y-3">
          {proposal.changes.map((c) => (
            <li key={c.key} className="rounded-md border border-white/10 bg-black/20 p-3">
              <p className="text-fg">
                <span className="text-fg-muted">{c.label}:</span> {c.to}
                {c.from !== c.to && <span className="text-xs text-fg-subtle"> (was {c.from})</span>}
              </p>
              <p className="mt-1 text-xs italic text-fg-subtle">&ldquo;{c.quote}&rdquo;</p>
            </li>
          ))}
        </ul>
      )}

      {proposal.unclear.length > 0 && (
        <div>
          <p className="mb-2 font-medium text-warn-300">Check these: I wasn&apos;t sure</p>
          <ul className="space-y-2">
            {proposal.unclear.map((u, i) => (
              <li key={i} className="rounded-md border border-warn-300/30 bg-black/20 p-3">
                <p className="text-fg">{u.question}</p>
                <p className="mt-1 text-xs italic text-fg-subtle">&ldquo;{u.quote}&rdquo;</p>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-fg-subtle">Set these yourself in the form below.</p>
        </div>
      )}

      {proposal.unsupported.length > 0 && (
        <div>
          <p className="mb-2 font-medium text-fg">Rules the app can&apos;t model yet</p>
          <ul className="space-y-2">
            {proposal.unsupported.map((u, i) => (
              <li key={i} className="rounded-md border border-white/10 bg-black/20 p-3">
                <p className="text-fg-muted">{u.why}</p>
                <p className="mt-1 text-xs italic text-fg-subtle">&ldquo;{u.quote}&rdquo;</p>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-fg-subtle">The simulations will ignore these, so treat results near those rules with care. Tell us which ones matter most and we&apos;ll add them.</p>
        </div>
      )}

      {proposal.rejected.length > 0 && (
        <div>
          <p className="mb-2 font-medium text-fg">Skipped (didn&apos;t fit a setting)</p>
          <ul className="list-disc space-y-1 pl-5 text-fg-muted">
            {proposal.rejected.map((r, i) => (
              <li key={i}>
                {r.key}: {r.reason}. <span className="italic text-fg-subtle">&ldquo;{r.quote}&rdquo;</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {applied ? (
        <p className="text-good-400">Loaded into the form below. Look it over, then press Save league rules.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {proposal.changes.length > 0 && (
            <button
              type="button"
              onClick={() => {
                onApply(proposal.rules, proposal.keepersEnabled);
                setApplied(true);
              }}
              className="btn-primary"
            >
              Use these settings
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setReading(null);
              setApplied(false);
            }}
            className="rounded-md border border-white/15 px-3 py-2 hover:border-white/30"
          >
            Paste different text
          </button>
        </div>
      )}
    </div>
  );
}
