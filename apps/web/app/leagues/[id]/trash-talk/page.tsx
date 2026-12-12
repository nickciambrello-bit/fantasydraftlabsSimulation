import { redirect } from "next/navigation";

// The Trash talk tab was retired (Dec 2026). Old links land on the league page.
// Trash talk still lives in the Claude connector (league_storylines + the monte prompt).
export default function TrashTalkPage({ params }: { params: { id: string } }) {
  redirect(`/leagues/${params.id}`);
}
