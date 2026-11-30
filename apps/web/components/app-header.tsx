import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { Logo } from "./logo";
import SignOutButton from "./sign-out-button";
import NavLink from "./nav-link";

// Top bar for every signed-in page. `children` adds a second row (the league tabs).
export default async function AppHeader({ children }: { children?: React.ReactNode }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-[#05070c]/75 backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-4">
        <Link href="/dashboard" aria-label="Fantasy Draft Labs home">
          <Logo />
        </Link>
        <nav className="hidden items-center gap-1 text-sm sm:flex">
          <NavLink href="/dashboard" match="/dashboard">
            Leagues
          </NavLink>
          <NavLink href="/rankings" match="/rankings">
            Rankings
          </NavLink>
          <NavLink href="/connect-ai" match="/connect-ai">
            Connect AI
          </NavLink>
        </nav>
        <div className="ml-auto flex items-center gap-3">
          {user?.email && <span className="hidden text-xs text-white/40 md:inline">{user.email}</span>}
          {user && <SignOutButton />}
        </div>
      </div>
      {children}
    </header>
  );
}
