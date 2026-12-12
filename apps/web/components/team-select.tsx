"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

export type TeamOption = { rosterId: number; name: string };

/**
 * One dropdown for picking a team, instead of a row of every team in the
 * league. Your own team is listed first and marked "(you)". Changing it keeps
 * the other query values (week, position...) and swaps `param`.
 */
export function TeamSelect({
  teams,
  value,
  myRosterId,
  label = "Team",
  param = "team",
  placeholder,
}: {
  teams: TeamOption[];
  value: number | null;
  myRosterId?: number | null;
  label?: string;
  param?: string;
  placeholder?: string;
}) {
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const searchParams = useSearchParams();
  const ordered = [...teams].sort((a, b) => (a.rosterId === myRosterId ? -1 : b.rosterId === myRosterId ? 1 : a.name.localeCompare(b.name)));
  return (
    <label className="flex items-center gap-2 text-sm text-fg-muted">
      <span>{label}</span>
      <select
        className="max-w-[16rem] rounded-md border border-white/10 bg-ink-900 px-2 py-1.5 text-sm text-fg focus:border-accent-400/60 focus:outline-none"
        value={value ?? ""}
        onChange={(e) => {
          const q = new URLSearchParams(searchParams?.toString() ?? "");
          q.set(param, e.target.value);
          router.push(`${pathname}?${q.toString()}`);
        }}
      >
        {value === null && <option value="">{placeholder ?? "Pick a team"}</option>}
        {ordered.map((t) => (
          <option key={t.rosterId} value={t.rosterId}>
            {t.name}
            {t.rosterId === myRosterId ? " (you)" : ""}
          </option>
        ))}
      </select>
    </label>
  );
}
