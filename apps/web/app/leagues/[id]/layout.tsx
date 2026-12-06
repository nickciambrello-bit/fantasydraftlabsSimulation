import { Suspense } from "react";
import AppHeader from "@/components/app-header";
import { createClient } from "@/lib/supabase/server";
import SectionNav from "./section-nav";
import { PlayerCardProvider } from "@/components/player-card";

// Every league page sits under one of three sections: Draft (pre-draft
// tools), Season (in-season decisions) and Playoffs (the playoff race).
export default async function LeagueLayout({ children, params }: { children: React.ReactNode; params: { id: string } }) {
  const supabase = createClient();
  const { data: league } = await supabase.from("leagues").select("name, season").eq("id", params.id).single();
  return (
    <>
      <AppHeader>
        <Suspense>
          <SectionNav leagueId={params.id} leagueName={league?.name ?? null} season={league?.season ?? null} />
        </Suspense>
      </AppHeader>
      <PlayerCardProvider leagueId={params.id}>{children}</PlayerCardProvider>
    </>
  );
}
