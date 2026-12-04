import { Hint } from "./hint";
import { describeInjury, hasInjuryNews, injurySeverity, injuryShort, type InjuryInfo } from "@/lib/injuries";

const TONE = {
  out: "bg-bad-500/20 text-bad-300",
  doubtful: "bg-bad-500/15 text-bad-300",
  questionable: "bg-warn-500/15 text-warn-300",
  none: "bg-white/10 text-fg-muted",
} as const;

// Injury tag next to a player's name: Q / D / O / IR, plus the latest NFL
// practice report (DNP, LP, FP). Tap or hover for body part and details.
export function InjuryTag({ injury, status }: { injury?: InjuryInfo | null; status?: string | null }) {
  const info: InjuryInfo | null = injury ?? (status ? { status, bodyPart: null, notes: null, practice: null } : null);
  if (!hasInjuryNews(info)) return null;
  const sev = injurySeverity(info.status) ?? "none";
  const short = injuryShort(info.status);
  const practice = info.practice && info.practice.level !== "FP" ? info.practice.level : null;
  const label = [short, practice && (short ? `· ${practice}` : practice)].filter(Boolean).join(" ") || "FP";
  return (
    <Hint
      text={`${describeInjury(info)} Status from Sleeper, practice report from the NFL via nflverse.`}
      className={`ml-1 rounded px-1 text-[10px] font-medium ${TONE[sev]}`}
    >
      {label}
    </Hint>
  );
}
