"use client";

import { useState } from "react";

// A small label with an explanation. The explanation shows on hover (mouse),
// on keyboard focus, and on tap (phones can't hover, and the browser's
// `title` tooltip never appears on touch screens). Tap again or tap away to close.
export function Hint({ text, className = "", align = "left", children }: { text: string; className?: string; align?: "left" | "right"; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="group/hint relative inline-block">
      <button
        type="button"
        aria-expanded={open}
        aria-label={typeof children === "string" ? `${children}: ${text}` : text}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        onBlur={() => setOpen(false)}
        className={`cursor-help ${className}`}
      >
        {children}
      </button>
      <span
        role="tooltip"
        className={`pointer-events-none absolute ${align === "right" ? "right-0" : "left-0"} top-full z-40 mt-1 w-64 max-w-[80vw] rounded-md border border-white/10 bg-ink-800 p-2 text-left text-xs font-normal normal-case leading-snug tracking-normal text-fg-muted shadow-xl ${
          open ? "block" : "hidden group-hover/hint:block group-focus-within/hint:block"
        }`}
      >
        {text}
      </span>
    </span>
  );
}
