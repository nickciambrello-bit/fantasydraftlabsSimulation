"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export default function NavLink({ href, match, children }: { href: string; match: string; children: React.ReactNode }) {
  const pathname = usePathname() ?? "";
  const active = pathname === match || pathname.startsWith(`${match}/`) || (match === "/dashboard" && pathname.startsWith("/leagues"));
  return (
    <Link
      href={href}
      className={`rounded-md px-3 py-1.5 transition ${active ? "bg-white/[0.07] text-white" : "text-white/55 hover:text-white"}`}
    >
      {children}
    </Link>
  );
}
