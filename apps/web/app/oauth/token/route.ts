// Token endpoint: trades a sign-in code (with its PKCE verifier) or a refresh
// token for connector tokens.
import {
  AuthConfigError,
  issueTokens,
  supabaseFor,
  unseal,
  verifyPkce,
  type AuthCode,
  type RefreshToken,
} from "@/lib/ai/oauth";

export const dynamic = "force-dynamic";
const HEADERS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, authorization", "cache-control": "no-store" };
const err = (error: string, description: string, status = 400) =>
  Response.json({ error, error_description: description }, { status, headers: HEADERS });

export async function POST(request: Request) {
  const type = request.headers.get("content-type") ?? "";
  let p: URLSearchParams;
  try {
    p = type.includes("application/json") ? new URLSearchParams(await request.json()) : new URLSearchParams(await request.text());
  } catch {
    return err("invalid_request", "Could not read the request.");
  }
  try {
    const grant = p.get("grant_type");
    if (grant === "authorization_code") {
      const code = unseal<AuthCode>("code", p.get("code"));
      if (!code) return err("invalid_grant", "The sign-in code is invalid or expired. Try connecting again.");
      if (p.get("client_id") && p.get("client_id") !== code.cid) return err("invalid_grant", "This code was issued to another app.");
      if (p.get("redirect_uri") && p.get("redirect_uri") !== code.ruri) return err("invalid_grant", "redirect_uri doesn't match.");
      if (!verifyPkce(p.get("code_verifier") ?? "", code.cc)) return err("invalid_grant", "PKCE check failed.");
      return Response.json(issueTokens({ access_token: code.at, refresh_token: code.rt, expires_at: code.ate, user: { id: code.uid } }, code.cid), {
        headers: HEADERS,
      });
    }
    if (grant === "refresh_token") {
      const rt = unseal<RefreshToken>("refresh", p.get("refresh_token"));
      if (!rt) return err("invalid_grant", "The refresh token is invalid or expired. Reconnect the connector.");
      if (p.get("client_id") && p.get("client_id") !== rt.cid) return err("invalid_grant", "This token was issued to another app.");
      const { data, error } = await supabaseFor().auth.refreshSession({ refresh_token: rt.rt });
      if (error || !data.session) return err("invalid_grant", "Your sign-in has ended. Reconnect the connector and sign in again.");
      return Response.json(issueTokens(data.session, rt.cid), { headers: HEADERS });
    }
    return err("unsupported_grant_type", "Use authorization_code or refresh_token.");
  } catch (e) {
    if (e instanceof AuthConfigError) return err("server_error", e.message, 500);
    throw e;
  }
}

export const OPTIONS = () => new Response(null, { status: 204, headers: { ...HEADERS, "access-control-allow-methods": "POST, OPTIONS" } });
