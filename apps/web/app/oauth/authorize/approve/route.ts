// The sign-in form posts here: sign in to Supabase (a fresh session just for
// this app), then send the app back a short-lived code.
import { AuthConfigError, checkAuthorizeRequest, originOf, seal, supabaseFor, type AuthCode } from "@/lib/ai/oauth";

export const dynamic = "force-dynamic";

const FIELDS = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "scope", "resource"] as const;

export async function POST(request: Request) {
  const form = await request.formData();
  const get = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" && v ? v : undefined;
  };
  const params = Object.fromEntries(FIELDS.flatMap((f) => (get(f) ? [[f, get(f)!]] : [])));
  const back = (error: string) => {
    const q = new URLSearchParams({ ...params, error });
    return Response.redirect(`${originOf(request)}/oauth/authorize?${q}`, 303);
  };
  try {
    const check = checkAuthorizeRequest(params);
    if (!check.ok) return back(check.message);
    const email = get("email");
    const password = get("password");
    if (!email || !password) return back("Enter your email and password.");
    const { data, error } = await supabaseFor().auth.signInWithPassword({ email, password });
    if (error || !data.session) return back("That email and password didn't work.");
    const s = data.session;
    const code = seal(
      "code",
      { at: s.access_token, ate: s.expires_at, rt: s.refresh_token, uid: s.user.id, cid: params.client_id!, ruri: check.redirectUri, cc: params.code_challenge! } satisfies AuthCode,
      300
    );
    const target = new URL(check.redirectUri);
    target.searchParams.set("code", code);
    if (params.state) target.searchParams.set("state", params.state);
    target.searchParams.set("iss", originOf(request));
    return new Response(null, { status: 303, headers: { location: target.toString(), "cache-control": "no-store" } });
  } catch (e) {
    return back(e instanceof AuthConfigError ? e.message : "Something went wrong. Try again.");
  }
}
