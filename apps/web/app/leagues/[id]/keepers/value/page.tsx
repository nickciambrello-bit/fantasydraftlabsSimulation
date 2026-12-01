import { redirect } from "next/navigation";

// Keeper Rankings moved to /keepers (Draft > Prep > Keepers).
export default function KeeperValueRedirect({ params }: { params: { id: string } }) {
  redirect(`/leagues/${params.id}/keepers`);
}
