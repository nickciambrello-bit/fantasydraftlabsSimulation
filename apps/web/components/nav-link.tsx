"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export default function NavLink({ href, match, children }: { href: string; match: string; children: React.ReactNode }) {
  const pathname = usePathname() ?? "";
  const active = pathname === match || pathname.startsWith(`${match}/`) || (match === "/dashboard" && pathname.startsWith("/leagues"));
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`shrink-0 rounded-md px-2 py-1.5 transition sm:px-3 ${active ? "bg-white/[0.07] text-white" : "text-fg-subtle hover:text-white"}`}
    >
      {children}
    </Link>
  );
}
