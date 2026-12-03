import { redirect } from "next/navigation";

// Old hand-entered draft sessions: Draft day now follows the Sleeper draft itself.
export default function OldLiveDraftSession({ params }: { params: { id: string } }) {
  redirect(`/leagues/${params.id}/live-draft`);
}
