// Share cards: small payloads that /api/card turns into a PNG for group
// chats. The card's content travels in the link, signed so only this app can
// make one (no league data is looked up when the picture is drawn, so the
// link works for anyone it's sent to and loads fast). Edge-safe: WebCrypto only.

export type CardKind = "awards" | "power" | "swing" | "trade" | "game" | "roast";

export type CardPayload =
  | { k: "awards"; L: string; w: number; a: { t: string; n: string; s: string }[] }
  | { k: "power"; L: string; w: number; odds: boolean; r: { n: string; rec: string; o: number | null; m: number | null }[] }
  | { k: "swing"; L: string; w: number; up: { n: string; from: number; to: number } | null; down: { n: string; from: number; to: number } | null }
  | { k: "trade"; L: string; when: string; sides: { n: string; g: string | null; got: string[]; sh: number }[]; sum: string }
  | { k: "game"; L: string; w: number; a: { n: string; rec: string; p: number | null }; b: { n: string; rec: string; p: number | null }; h2h: string; hook: string; facts?: string[] }
  | { k: "roast"; L: string; n: string; lines: string[] };

export type ShareCard = {
  id: string;
  kind: CardKind;
  title: string;
  /** Text to paste into the group chat with the picture. */
  caption: string;
  /** Signed picture link (path only; add the site's origin for an absolute link). */
  imagePath: string;
};

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromB64url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function secret(): string {
  return process.env.SHARE_CARD_SECRET || process.env.MCP_AUTH_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || "fdl-share-cards-dev";
}

async function hmac(data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(`fdl-card|${secret()}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
  return b64url(sig.slice(0, 18));
}

/** Path to the card's picture: /api/card?d=<payload>&s=<signature>. */
export async function cardPath(payload: CardPayload): Promise<string> {
  const d = b64url(enc.encode(JSON.stringify(payload)));
  return `/api/card?d=${d}&s=${await hmac(d)}`;
}

/** The payload, if the signature matches. */
export async function readCard(d: string | null, s: string | null): Promise<CardPayload | null> {
  if (!d || !s || d.length > 8000) return null;
  if ((await hmac(d)) !== s) return null;
  try {
    return JSON.parse(dec.decode(fromB64url(d))) as CardPayload;
  } catch {
    return null;
  }
}

export async function makeCard(id: string, title: string, caption: string, payload: CardPayload): Promise<ShareCard> {
  return { id, kind: payload.k, title, caption, imagePath: await cardPath(payload) };
}
