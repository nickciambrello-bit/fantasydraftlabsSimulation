// Brand mark: three rising bars (simulated outcomes) in the brand gradient.
export function LogoMark({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="fdl-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#34d399" />
          <stop offset="1" stopColor="#22d3ee" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="15" fill="#0b1018" stroke="url(#fdl-g)" strokeWidth="3" />
      <rect x="16" y="34" width="8" height="14" rx="3" fill="url(#fdl-g)" opacity=".55" />
      <rect x="28" y="26" width="8" height="22" rx="3" fill="url(#fdl-g)" opacity=".8" />
      <rect x="40" y="16" width="8" height="32" rx="3" fill="url(#fdl-g)" />
    </svg>
  );
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark />
      {!compact && (
        <span className="hidden font-display text-[15px] font-semibold tracking-tight text-white sm:inline">
          Fantasy Draft <span className="text-gradient">Labs</span>
        </span>
      )}
    </span>
  );
}
