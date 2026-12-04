"use client";

import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export default function SignOutButton() {
  const router = useRouter();
  const supabase = createClient();

  async function handleSignOut() {
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  return (
    <button
      onClick={handleSignOut}
      className="shrink-0 rounded-lg border border-white/10 px-2.5 py-1.5 text-sm sm:px-3 text-fg-muted transition hover:border-white/25 hover:text-white"
    >
      Sign out
    </button>
  );
}
