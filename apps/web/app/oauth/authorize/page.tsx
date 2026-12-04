import Link from "next/link";
import { Logo } from "@/components/logo";
import { AuthConfigError, checkAuthorizeRequest } from "@/lib/ai/oauth";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connect an AI" };

const FIELDS = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "scope", "resource"] as const;

// The sign-in page an AI app opens when someone adds the connector. Signing in
// here creates a separate session just for that app.
export default function AuthorizePage({ searchParams }: { searchParams: Record<string, string | undefined> }) {
  let check: ReturnType<typeof checkAuthorizeRequest>;
  try {
    check = checkAuthorizeRequest(searchParams);
    if (check.ok && (process.env.MCP_AUTH_SECRET ?? "").length < 16) {
      check = { ok: false, message: "The AI connector isn't set up yet: the site owner needs to add an MCP_AUTH_SECRET environment variable (any long random text) in Vercel and redeploy." };
    }
  } catch (e) {
    check = { ok: false, message: e instanceof AuthConfigError ? e.message : "Something went wrong." };
  }
  const appName = check.ok ? check.client.client_name || "An AI app" : "";
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-12">
      <Logo />
      {!check.ok ? (
        <div className="mt-8 rounded-xl border border-bad-500/30 bg-bad-500/10 p-5 text-sm text-bad-200">{check.message}</div>
      ) : (
        <form method="post" action="/oauth/authorize/approve" className="mt-8 rounded-xl border border-white/10 bg-white/5 p-6">
          <h1 className="font-display text-xl font-semibold">Connect {appName}</h1>
          <p className="mt-2 text-sm text-fg-muted">
            Sign in with your Fantasy Draft Labs account. {appName} will be able to <b>read</b> the leagues you&apos;ve connected, your uploaded
            rankings and saved keepers. It can&apos;t change anything, and it never sees other people&apos;s accounts.
          </p>
          {FIELDS.map((f) => (searchParams[f] ? <input key={f} type="hidden" name={f} value={searchParams[f]} /> : null))}
          <label className="mt-5 block text-sm">
            <span className="text-fg-muted">Email</span>
            <input name="email" type="email" required autoComplete="email" className="mt-1 w-full rounded-md border border-white/10 bg-black/40 px-3 py-2" />
          </label>
          <label className="mt-3 block text-sm">
            <span className="text-fg-muted">Password</span>
            <input name="password" type="password" required autoComplete="current-password" className="mt-1 w-full rounded-md border border-white/10 bg-black/40 px-3 py-2" />
          </label>
          {searchParams.error && <p className="mt-3 rounded-md bg-bad-500/15 px-3 py-2 text-sm text-bad-200">{searchParams.error}</p>}
          <button className="btn-primary mt-5 w-full">Sign in and allow</button>
          <p className="mt-4 text-xs text-fg-subtle">
            No account yet?{" "}
            <Link href="/login?mode=signUp" target="_blank" className="underline">
              Create one
            </Link>{" "}
            and connect your Sleeper league, then come back and sign in here.
          </p>
        </form>
      )}
    </main>
  );
}
