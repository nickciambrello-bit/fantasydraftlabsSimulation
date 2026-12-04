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

  const { data: leagues } = await supabase.from("leagues").select("id").eq("user_id", user.id).limit(1);

  const h = headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  // Always the main site address: per-deployment *.vercel.app URLs are login-protected, so AI apps can't reach them.
  const production = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const link = `${production ? `https://${production}` : `${proto}://${host}`}/api/mcp`;

  return (
    <main className="mx-auto max-w-3xl px-4 py-12">
      <p className="eyebrow">AI assistant</p>
      <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight">Chat with your league</h1>
      <p className="mt-2 text-sm text-fg-muted">
        Add Fantasy Draft Labs to Claude (or another AI that supports MCP connectors) and ask things like &quot;who should I start this
        week?&quot;, &quot;is this trade good for me?&quot; or &quot;who&apos;s my best keeper?&quot;. The AI runs the same simulations as
        this site on your live Sleeper league.
      </p>

      <section className="mt-8 space-y-3">
        <h2 className="text-xs font-medium uppercase tracking-wide text-fg-subtle">1. Copy the connector link</h2>
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/5 p-4">
          <code className="min-w-0 flex-1 break-all rounded-md bg-black/40 px-3 py-2 text-xs text-accent-200">{link}</code>
          <CopyButton text={link} />
        </div>
        <p className="text-xs text-fg-subtle">
          It&apos;s the same link for everyone, so it&apos;s fine to share. Each person signs in with their own account and only sees the
          leagues, rankings and keepers they saved here.
        </p>
        {!leagues?.length && <p className="text-sm text-warn-300">Connect a Sleeper league first, or the AI won&apos;t have anything to look at.</p>}
      </section>

      <section className="mt-8">
        <h2 className="mb-3 text-xs font-medium uppercase tracking-wide text-fg-subtle">2. Add it to Claude</h2>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-fg-muted">
          <li>
            Open <b>claude.ai</b> (or the Claude desktop or phone app) and go to <b>Settings</b>, then <b>Connectors</b>.
          </li>
          <li>
            Click <b>Add custom connector</b>.
          </li>
          <li>
            Name it <b>Fantasy Draft Labs</b>, paste the link into <b>Remote MCP server URL</b>, and click <b>Add</b>.
          </li>
          <li>
            Click <b>Connect</b>. A Fantasy Draft Labs sign-in page opens: sign in with your email and password for this site.
          </li>
          <li>
            In a new chat, click the <b>+</b> (or the tools icon) and make sure <b>Fantasy Draft Labs</b> is switched on. Then just ask.
          </li>
        </ol>
        <p className="mt-3 text-xs text-fg-subtle">
          Connectors you add on claude.ai also show up in the desktop and phone apps. On a Team or Enterprise plan, an owner may need to add it
          for the organization first.
        </p>
      </section>

      <section className="mt-8">
        <h2 className="mb-3 text-xs font-medium uppercase tracking-wide text-fg-subtle">Other AIs</h2>
        <p className="text-sm text-fg-muted">
          Any app that supports remote MCP servers can use the same link: for example ChatGPT (Settings, Apps &amp; Connectors, developer mode),
          Cursor, VS Code and Claude Code (<code className="text-xs">claude mcp add --transport http fantasy-labs &quot;your link&quot;</code>).
        </p>
      </section>

      <section className="mt-8 rounded-xl border border-white/10 bg-white/5 p-5 text-sm text-fg-muted">
        <h2 className="mb-2 font-medium text-white">Good to know</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>It only reads. The AI can&apos;t set your lineup, put in claims or send trades in Sleeper; you still do that in the Sleeper app.</li>
          <li>Data is pulled from Sleeper live on every question, so it&apos;s as fresh as Sleeper&apos;s projections and injury tags.</li>
          <li>Simulation numbers move by a point or so between runs, same as on this site.</li>
          <li>The AI uses your uploaded rankings (newest one unless you name another) and the keepers you saved on the Keepers page.</li>
          <li>Nobody can use the link without signing in, and each account only reaches its own connected leagues.</li>
        </ul>
      </section>
    </main>
  );
}
