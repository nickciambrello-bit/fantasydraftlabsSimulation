import { redirect } from "next/navigation";

// Retired in the Draft clean-up (Dec 2026): it ran on the old draft math and
// repeated the Draft plan and Mock draft. Old links land on Mock & plan.
export default function RetiredPage({ params }: { params: { id: string } }) {
  redirect(`/leagues/${params.id}/simulate`);
}
