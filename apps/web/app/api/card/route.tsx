// Draws a share card (lib/banter/cards.ts) as a 1080x1350 PNG: portrait, the
// shape group chats and stories show biggest. The card's content is in the
// signed link, so anyone the picture is sent to can open it without signing in.

import { ImageResponse } from "next/og";
import { readCard, type CardPayload } from "@/lib/banter/cards";

export const runtime = "edge";

const W = 1080;
const H = 1350;
const C = {
  bg: "#04110d",
  fg: "#ecfdf5",
  muted: "#a7c4ba",
  subtle: "#6f8f85",
  accent: "#34d399",
  cyan: "#22d3ee",
  bad: "#fb7185",
  warn: "#fbbf24",
  line: "rgba(255,255,255,0.10)",
  panel: "rgba(255,255,255,0.05)",
};

const fonts = Promise.all([
  fetch(new URL("./Inter-Regular.otf", import.meta.url)).then((r) => r.arrayBuffer()),
  fetch(new URL("./Inter-Bold.otf", import.meta.url)).then((r) => r.arrayBuffer()),
  fetch(new URL("./InterDisplay-Black.otf", import.meta.url)).then((r) => r.arrayBuffer()),
]);

function Frame({ league, kicker, title, children, foot = "— Monte" }: { league: string; kicker: string; title: string; children: React.ReactNode; foot?: string }) {
  return (
    <div
      style={{
        width: W,
        height: H,
        display: "flex",
        flexDirection: "column",
        backgroundColor: C.bg,
        backgroundImage: "radial-gradient(circle at 15% 0%, rgba(52,211,153,0.28), transparent 45%), radial-gradient(circle at 100% 100%, rgba(34,211,238,0.20), transparent 50%)",
        color: C.fg,
        fontFamily: "Inter",
        padding: "72px 72px 56px",
      }}
    >
      <div style={{ display: "flex", fontSize: 26, letterSpacing: 4, color: C.accent, fontWeight: 700, textTransform: "uppercase" }}>{league}</div>
      <div style={{ display: "flex", fontSize: 30, marginTop: 18, ...(kicker.startsWith("Card of the week") ? { color: C.warn, fontWeight: 700 } : { color: C.muted }) }}>{kicker}</div>
      <div style={{ display: "flex", fontFamily: "InterDisplay", fontSize: title.length > 22 ? 76 : 96, lineHeight: 1.02, marginTop: 6, letterSpacing: -2 }}>{title}</div>
      <div style={{ display: "flex", flexDirection: "column", flex: 1, marginTop: 44 }}>{children}</div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: `2px solid ${C.line}`, paddingTop: 26, fontSize: 24, color: C.subtle }}>
        <div style={{ display: "flex", alignItems: "center" }}>
          <div style={{ display: "flex", width: 34, height: 34, borderRadius: 9, backgroundImage: `linear-gradient(135deg, ${C.accent}, ${C.cyan})`, marginRight: 14 }} />
          <span style={{ color: C.fg, fontWeight: 700 }}>Fantasy Draft Labs</span>
        </div>
        <span>{foot ?? ""}</span>
      </div>
    </div>
  );
}

const HOT = new Set(["Fraud watch", "Free fall", "Rock bottom", "Crime scene", "Trade autopsy", "Toilet bowl", "Can't set a lineup"]);

function Story({ p }: { p: Extract<CardPayload, { k: "story" }> }) {
  const color = HOT.has(p.label) ? C.bad : C.accent;
  const size = p.h.length > 90 ? 54 : p.h.length > 55 ? 64 : 76;
  return (
    <Frame league={p.L} kicker={p.cw ? `Card of the week · Week ${p.cw}` : "Monte's take"} title={p.label}>
      <div style={{ display: "flex", flexDirection: "column", padding: "36px 40px", borderRadius: 28, backgroundColor: C.panel, borderLeft: `10px solid ${color}` }}>
        <span style={{ display: "flex", fontWeight: 700, fontSize: size, lineHeight: 1.15 }}>{p.h}</span>
      </div>
      {p.f.map((f, i) => (
        <div key={i} style={{ display: "flex", fontSize: 40, color: C.fg, marginTop: i ? 22 : 44, paddingLeft: 8, lineHeight: 1.3 }}>
          <span style={{ color, marginRight: 18 }}>•</span>
          <span style={{ display: "flex", flex: 1 }}>{f}</span>
        </div>
      ))}
    </Frame>
  );
}

function RivalSide({ s, align }: { s: { n: string; rec: string; pf: number }; align: "flex-start" | "flex-end" }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: align, width: 410 }}>
      <span style={{ display: "flex", fontSize: 50, fontWeight: 700, textAlign: align === "flex-end" ? "right" : "left" }}>{s.n}</span>
      <span style={{ display: "flex", fontFamily: "InterDisplay", fontSize: 88, marginTop: 10, color: C.accent }}>{s.rec}</span>
      <span style={{ display: "flex", fontSize: 30, color: C.muted, marginTop: 4 }}>{`${s.pf} points`}</span>
    </div>
  );
}

function Rivalry({ p }: { p: Extract<CardPayload, { k: "rivalry" }> }) {
  return (
    <Frame league={p.L} kicker={`Week ${p.w}`} title="Game of the week">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginTop: 20 }}>
        <RivalSide s={p.a} align="flex-start" />
        <span style={{ display: "flex", fontFamily: "InterDisplay", fontSize: 54, color: C.subtle, marginTop: 4 }}>vs</span>
        <RivalSide s={p.b} align="flex-end" />
      </div>
      <div style={{ display: "flex", flexDirection: "column", marginTop: 60, padding: "32px 36px", borderRadius: 26, backgroundColor: C.panel, border: `2px solid ${C.line}` }}>
        <span style={{ display: "flex", fontSize: 26, color: C.accent, fontWeight: 700, letterSpacing: 3, textTransform: "uppercase" }}>The history</span>
        {p.lines.map((l, i) => (
          <span key={i} style={{ display: "flex", fontSize: i ? 32 : 42, fontWeight: i ? 400 : 700, color: i ? C.muted : C.fg, marginTop: i ? 14 : 10 }}>
            {l}
          </span>
        ))}
      </div>
    </Frame>
  );
}

function Roast({ p }: { p: Extract<CardPayload, { k: "roast" }> }) {
  return (
    <Frame league={p.L} kicker="Monte roasts" title={p.n}>
      {p.lines.map((l, i) => (
        <div key={i} style={{ display: "flex", padding: "26px 30px", marginBottom: 20, borderRadius: 24, backgroundColor: C.panel, borderLeft: `8px solid ${i === 0 ? C.bad : C.warn}` }}>
          <span style={{ display: "flex", fontSize: p.lines.length === 1 ? 52 : l.length > 150 ? 32 : 38, lineHeight: 1.3 }}>{l}</span>
        </div>
      ))}
    </Frame>
  );
}

function Card({ p }: { p: CardPayload }) {
  switch (p.k) {
    case "story":
      return <Story p={p} />;
    case "rivalry":
      return <Rivalry p={p} />;
    case "roast":
      return <Roast p={p} />;
  }
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const payload = await readCard(url.searchParams.get("d"), url.searchParams.get("s"));
  if (!payload) return new Response("This card link isn't valid.", { status: 404 });
  const [regular, bold, black] = await fonts;
  return new ImageResponse(<Card p={payload} />, {
    width: W,
    height: H,
    fonts: [
      { name: "Inter", data: regular, weight: 400, style: "normal" },
      { name: "Inter", data: bold, weight: 700, style: "normal" },
      { name: "InterDisplay", data: black, weight: 900, style: "normal" },
    ],
    headers: { "cache-control": "public, max-age=31536000, immutable" },
  });
}
