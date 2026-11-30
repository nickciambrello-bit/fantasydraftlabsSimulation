// Sign-in for the AI connector (OAuth 2.1 with PKCE and dynamic client
// registration, the flow Claude and other MCP clients use). Stateless: client
// ids, codes and tokens are sealed (AES-256-GCM) with MCP_AUTH_SECRET, so
// nothing new is stored in Supabase. Each token carries a Supabase session
// of its own (created when the person signs in on our authorize page), so the
// connector reads exactly what that person can read in the app (row-level
// security), and a token refresh is a Supabase session refresh.

import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createClient as createSupabaseClient, type SupabaseClient } from "@supabase/supabase-js";

export class AuthConfigError extends Error {}

function key(): Buffer {
  const secret = process.env.MCP_AUTH_SECRET;
  if (!secret || secret.length < 16) {
    throw new AuthConfigError("The AI connector isn't set up yet: add an MCP_AUTH_SECRET environment variable (any long random text) in Vercel and redeploy.");
  }
  return createHash("sha256").update(`fdl-mcp|${secret}`).digest();
}

const b64url = (b: Buffer) => b.toString("base64url");

/** Encrypts and authenticates a small JSON payload. `kind` keeps a code from being used as a token and so on. */
export function seal(kind: string, payload: Record<string, unknown>, ttlSeconds?: number): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(kind));
  const body = JSON.stringify({ ...payload, ...(ttlSeconds ? { exp: Math.floor(Date.now() / 1000) + ttlSeconds } : {}) });
  const data = Buffer.concat([cipher.update(body, "utf8"), cipher.final()]);
  return `${b64url(iv)}.${b64url(data)}.${b64url(cipher.getAuthTag())}`;
}

/** Returns the payload, or null if the value is forged, for another purpose, or expired. */
export function unseal<T extends Record<string, unknown>>(kind: string, value: string | null | undefined): (T & { exp?: number }) | null {
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(parts[0], "base64url"));
    decipher.setAAD(Buffer.from(kind));
    decipher.setAuthTag(Buffer.from(parts[2], "base64url"));
    const text = Buffer.concat([decipher.update(Buffer.from(parts[1], "base64url")), decipher.final()]).toString("utf8");
    const out = JSON.parse(text) as T & { exp?: number };
    if (out.exp && out.exp < Math.floor(Date.now() / 1000)) return null;
    return out;
  } catch (e) {
    if (e instanceof AuthConfigError) throw e;
    return null;
  }
}

export function verifyPkce(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  const a = Buffer.from(createHash("sha256").update(verifier).digest("base64url"));
  const b = Buffer.from(challenge);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The public origin of this deployment (https://...). */
export function originOf(request: Request): string {
  const h = request.headers;
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? new URL(request.url).host;
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto.split(",")[0]}://${host.split(",")[0]}`;
}

export const resourceMetadataUrl = (origin: string) => `${origin}/.well-known/oauth-protected-resource`;

/** A Supabase client with no cookies (server-to-server), optionally acting as a signed-in user. */
export function supabaseFor(accessToken?: string): SupabaseClient {
  return createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : undefined,
  });
}

export type RegisteredClient = { redirect_uris: string[]; client_name?: string };

/**
 * Client ids are the registration itself, base64url-encoded (not secret: any
 * app may register any redirect address, as with all open registration; the
 * address is still checked on every sign-in). Needs no server secret, so
 * registration works even before MCP_AUTH_SECRET is set, and the sign-in page
 * can show a clear setup message instead.
 */
export function encodeClient(c: RegisteredClient): string {
  return `fdl_${Buffer.from(JSON.stringify({ r: c.redirect_uris, n: c.client_name })).toString("base64url")}`;
}

export function decodeClient(id: string | null | undefined): RegisteredClient | null {
  if (!id?.startsWith("fdl_")) return null;
  try {
    const v = JSON.parse(Buffer.from(id.slice(4), "base64url").toString("utf8")) as { r?: unknown; n?: unknown };
    const uris = Array.isArray(v.r) ? v.r.filter((u): u is string => typeof u === "string" && allowedRedirect(u)) : [];
    if (!uris.length) return null;
    return { redirect_uris: uris, client_name: typeof v.n === "string" ? v.n.slice(0, 80) : undefined };
  } catch {
    return null;
  }
}
export type AuthCode = { at: string; ate?: number; rt: string; uid: string; cid: string; ruri: string; cc: string };
export type AccessToken = { at: string; uid: string };
export type RefreshToken = { rt: string; cid: string };

/** Turns a Supabase session into connector tokens. */
export function issueTokens(session: { access_token: string; refresh_token: string; expires_at?: number; user: { id: string } }, clientId: string) {
  const now = Math.floor(Date.now() / 1000);
  // The access token lives as long as the Supabase session token inside it (about an hour).
  const expiresIn = Math.max(60, (session.expires_at ?? now + 3600) - now - 30);
  return {
    access_token: seal("access", { at: session.access_token, uid: session.user.id } satisfies AccessToken, expiresIn),
    token_type: "Bearer",
    expires_in: expiresIn,
    refresh_token: seal("refresh", { rt: session.refresh_token, cid: clientId } satisfies RefreshToken, 60 * 60 * 24 * 90),
    scope: "leagues:read",
  };
}

/** Redirect URIs a client may register: https anywhere, or http only on this machine (desktop apps, local tools). */
export function allowedRedirect(uri: string): boolean {
  try {
    const u = new URL(uri);
    if (u.hash) return false;
    if (u.protocol === "https:") return true;
    if (u.protocol === "http:") return ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    // Custom schemes some desktop clients use (cursor://, vscode://).
    return /^[a-z][a-z0-9+.-]*:$/.test(u.protocol) && !["javascript:", "data:", "file:", "vbscript:"].includes(u.protocol);
  } catch {
    return false;
  }
}

/** Checks an authorize request. Returns the client, or an error to show on the page (never redirect to an unchecked URI). */
export function checkAuthorizeRequest(p: { client_id?: string; redirect_uri?: string; response_type?: string; code_challenge?: string; code_challenge_method?: string }):
  | { ok: true; client: RegisteredClient; redirectUri: string }
  | { ok: false; message: string } {
  const client = decodeClient(p.client_id);
  if (!client) return { ok: false, message: "This app isn't registered with Fantasy Draft Labs. Remove the connector and add it again." };
  const redirectUri = p.redirect_uri ?? (client.redirect_uris.length === 1 ? client.redirect_uris[0] : "");
  if (!client.redirect_uris.includes(redirectUri)) return { ok: false, message: "The app's return address doesn't match its registration." };
  if (p.response_type !== "code") return { ok: false, message: "Unsupported sign-in request (response_type must be code)." };
  if (!p.code_challenge || p.code_challenge_method !== "S256") return { ok: false, message: "Unsupported sign-in request (PKCE S256 required)." };
  return { ok: true, client, redirectUri };
}
