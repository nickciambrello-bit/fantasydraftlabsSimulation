import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import CopyButton from "./copy-button";

export const metadata = { title: "Connect an AI" };
export const dynamic = "force-dynamic";

// Shows each league's connector link and how to add it to Claude or another AI.
export default async function ConnectAiPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: leagues } = await supabase
    .from("leagues")
    .select("id, name, season, sleeper_league_id, sleeper_username")
    .eq("user_id", user.id)
    .order("season", { ascending: false });

  const h = headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const base = `${proto}://${host}/api/mcp`;
  const linkFor = (l: { sleeper_league_id: string; sleeper_username: string | null }) => {
    const q = new URLSearchParams({ league: l.sleeper_league_id });
    if (l.sleeper_username) q.set("user", l.sleeper_username);
    return `${base}?${q}`;
  };

  return (
    <main className="mx-auto max-w-3xl px-4 py-12">
      <p className="eyebrow">AI assistant</p>
      <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight">Chat with your league</h1>
      <p className="mt-2 text-sm text-white/60">
        Add Fantasy Draft Labs to Claude (or another AI that supports MCP connectors) and ask things like &quot;who should I start this
        week?&quot;, &quot;is this trade good for me?&quot; or &quot;who&apos;s my best keeper?&quot;. The AI runs the same simulations as
        this site on your live Sleeper league.
      </p>

      <section className="mt-8 space-y-3">
        <h2 className="text-xs font-medium uppercase tracking-wide text-white/40">1. Copy your connector link</h2>
        {!leagues?.length ? (
          <p className="text-sm text-white/60">Connect a Sleeper league first, then come back here.</p>
        ) : (
          leagues.map((l) => (
            <div key={l.id} className="rounded-xl border border-white/10 bg-white/5 p-4">
              <div className="mb-2 text-sm font-medium">
                {l.name} <span className="text-white/40">({l.season})</span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <code className="min-w-0 flex-1 break-all rounded-md bg-black/40 px-3 py-2 text-xs text-emerald-200">{linkFor(l)}</code>
                <CopyButton text={linkFor(l)} />
              </div>
              {!l.sleeper_username && (
                <p className="mt-2 text-xs text-amber-300">
                  No Sleeper username saved for this league, so the AI will ask which team is yours. You can add &amp;user=yourSleeperName to
                  the end of the link.
                </p>
              )}
            </div>
          ))
        )}
      </section>

      <section className="mt-8">
        <h2 className="mb-3 text-xs font-medium uppercase tracking-wide text-white/40">2. Add it to Claude</h2>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-white/75">
          <li>
            Open <b>claude.ai</b> (or the Claude desktop or phone app) and go to <b>Settings</b>, then <b>Connectors</b>.
          </li>
          <li>
            Click <b>Add custom connector</b>.
          </li>
          <li>
            Name it <b>Fantasy Draft Labs</b>, paste your link into <b>Remote MCP server URL</b>, and click <b>Add</b>. There&apos;s no sign-in
            step.
          </li>
          <li>
            In a new chat, click the <b>+</b> (or the tools icon) and make sure <b>Fantasy Draft Labs</b> is switched on. Then just ask.
          </li>
        </ol>
        <p className="mt-3 text-xs text-white/45">
          Connectors you add on claude.ai also show up in the desktop and phone apps. On a Team or Enterprise plan, an owner may need to add it
          for the organization first.
        </p>
      </section>

      <section className="mt-8">
        <h2 className="mb-3 text-xs font-medium uppercase tracking-wide text-white/40">Other AIs</h2>
        <p className="text-sm text-white/70">
          Any app that supports remote MCP servers can use the same link: for example ChatGPT (Settings, Apps &amp; Connectors, developer mode),
          Cursor, VS Code and Claude Code (<code className="text-xs">claude mcp add --transport http fantasy-labs &quot;your link&quot;</code>).
        </p>
      </section>

      <section className="mt-8 rounded-xl border border-white/10 bg-white/5 p-5 text-sm text-white/70">
        <h2 className="mb-2 font-medium text-white">Good to know</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>It only reads. The AI can&apos;t set your lineup, put in claims or send trades in Sleeper; you still do that in the Sleeper app.</li>
          <li>Data is pulled from Sleeper live on every question, so it&apos;s as fresh as Sleeper&apos;s projections and injury tags.</li>
          <li>Simulation numbers move by a point or so between runs, same as on this site.</li>
          <li>Your uploaded rankings, saved keepers and draft plans stay on this site; the AI uses market rankings and projected keepers.</li>
          <li>Anyone with the link can read the same public Sleeper data your league already shows, nothing private.</li>
        </ul>
      </section>
    </main>
  );
}
