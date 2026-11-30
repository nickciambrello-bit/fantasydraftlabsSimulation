import SectionNav from "./section-nav";

// Every league page sits under one of three sections: Draft (pre-draft
// tools), Season (in-season decisions) and Playoffs (the playoff race).
export default function LeagueLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: { id: string };
}) {
  return (
    <>
      <SectionNav leagueId={params.id} />
      {children}
    </>
  );
}
