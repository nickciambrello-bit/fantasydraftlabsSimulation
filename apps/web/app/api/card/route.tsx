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
const GRADE: Record<string, string> = { A: C.accent, B: "#6ee7b7", C: C.muted, D: "#fda4af", F: C.bad };

const fonts = Promise.all([
  fetch(new URL("./Inter-Regular.otf", import.meta.url)).then((r) => r.arrayBuffer()),
  fetch(new URL("./Inter-Bold.otf", import.meta.url)).then((r) => r.arrayBuffer()),
  fetch(new URL("./InterDisplay-Black.otf", import.meta.url)).then((r) => r.arrayBuffer()),
]);

function Frame({ league, kicker, title, children, foot }: { league: string; kicker: string; title: string; children: React.ReactNode; foot?: string }) {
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
      <div style={{ display: "flex", fontSize: 30, color: C.muted, marginTop: 18 }}>{kicker}</div>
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

function Awards({ p }: { p: Extract<CardPayload, { k: "awards" }> }) {
  return (
    <Frame league={p.L} kicker={`Week ${p.w}`} title="The weekly awards" foot="Real scores from Sleeper">
      {p.a.map((a, i) => (
        <div key={i} style={{ display: "flex", flexDirection: "column", padding: "20px 28px", marginBottom: 16, borderRadius: 22, backgroundColor: C.panel, border: `2px solid ${C.line}` }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <span style={{ fontSize: 26, fontWeight: 700, color: a.t === "Basement" || a.t === "Bench blunder" ? C.bad : C.accent, textTransform: "uppercase", letterSpacing: 2 }}>{a.t}</span>
            <span style={{ fontSize: 26, color: C.muted }}>{a.s}</span>
          </div>
          <div style={{ display: "flex", fontSize: 44, fontWeight: 700, marginTop: 4 }}>{a.n}</div>
        </div>
      ))}
    </Frame>
  );
}

function Power({ p }: { p: Extract<CardPayload, { k: "power" }> }) {
  const rows = p.r.slice(0, 12);
  const size = rows.length > 10 ? 34 : 38;
  return (
    <Frame league={p.L} kicker={`After week ${p.w}`} title="Power rankings" foot={p.odds ? "Ranked by title odds, 3,000 simulated seasons" : "Ranked by record, then points"}>
      {rows.map((r, i) => (
        <div key={i} style={{ display: "flex", alignItems: "center", padding: "11px 8px", borderBottom: `2px solid ${C.line}`, fontSize: size }}>
          <span style={{ display: "flex", width: 64, fontFamily: "InterDisplay", color: i < 3 ? C.accent : C.muted }}>{i + 1}</span>
          <span style={{ display: "flex", width: 74, fontSize: 26, color: r.m ? (r.m > 0 ? C.accent : C.bad) : C.subtle }}>{r.m ? `${r.m > 0 ? "▲" : "▼"}${Math.abs(r.m)}` : "–"}</span>
          <span style={{ display: "flex", flex: 1, fontWeight: 700 }}>{r.n}</span>
          <span style={{ display: "flex", width: 120, justifyContent: "flex-end", color: C.muted }}>{r.rec}</span>
          {p.odds && <span style={{ display: "flex", width: 150, justifyContent: "flex-end", color: C.fg }}>{r.o === null ? "" : r.o < 0.1 ? "<0.1%" : `${r.o < 10 ? r.o.toFixed(1) : Math.round(r.o)}%`}</span>}
        </div>
      ))}
    </Frame>
  );
}

function SwingBox({ label, color, s }: { label: string; color: string; s: { n: string; from: number; to: number } }) {
  const d = s.to - s.from;
  return (
    <div style={{ display: "flex", flexDirection: "column", padding: "34px 40px", marginBottom: 28, borderRadius: 28, backgroundColor: C.panel, border: `3px solid ${color}` }}>
      <span style={{ display: "flex", fontSize: 30, fontWeight: 700, color, letterSpacing: 3, textTransform: "uppercase" }}>{label}</span>
      <span style={{ display: "flex", fontSize: 58, fontWeight: 700, marginTop: 8 }}>{s.n}</span>
      <div style={{ display: "flex", alignItems: "baseline", marginTop: 18 }}>
        <span style={{ fontSize: 40, color: C.muted }}>{fmtPct(s.from)}</span>
        <span style={{ fontSize: 40, color: C.muted, margin: "0 22px" }}>→</span>
        <span style={{ fontFamily: "InterDisplay", fontSize: 96, color }}>{fmtPct(s.to)}</span>
      </div>
      <span style={{ display: "flex", fontSize: 30, color: C.muted, marginTop: 6 }}>{`Title odds ${d >= 0 ? "+" : "−"}${Math.abs(Math.round(d * 10) / 10)} points this week`}</span>
    </div>
  );
}
const fmtPct = (n: number) => (n < 0.1 ? "<0.1%" : `${n < 10 ? n.toFixed(1) : Math.round(n)}%`);

function Swing({ p }: { p: Extract<CardPayload, { k: "swing" }> }) {
  return (
    <Frame league={p.L} kicker={`Week ${p.w}`} title="Stock up, stock down" foot="Title odds, 3,000 simulated seasons">
      {p.up && <SwingBox label="Stock up" color={C.accent} s={p.up} />}
      {p.down && <SwingBox label="Stock down" color={C.bad} s={p.down} />}
    </Frame>
  );
}

function Trade({ p }: { p: Extract<CardPayload, { k: "trade" }> }) {
  return (
    <Frame league={p.L} kicker={p.when} title="Trade report card" foot="Graded on real points since the trade">
      {p.sides.map((s, i) => (
        <div key={i} style={{ display: "flex", alignItems: "center", padding: "28px 32px", marginBottom: 22, borderRadius: 26, backgroundColor: C.panel, border: `2px solid ${C.line}` }}>
          <div
            style={{
              display: "flex",
              width: 170,
              height: 170,
              borderRadius: 24,
              alignItems: "center",
              justifyContent: "center",
              fontFamily: "InterDisplay",
              fontSize: s.g ? 130 : 40,
              color: s.g ? GRADE[s.g] : C.muted,
              border: `4px solid ${s.g ? GRADE[s.g] : C.line}`,
            }}
          >
            {s.g ?? "TBD"}
          </div>
          <div style={{ display: "flex", flexDirection: "column", marginLeft: 34, flex: 1 }}>
            <span style={{ display: "flex", fontSize: 44, fontWeight: 700 }}>{s.n}</span>
            <span style={{ display: "flex", fontSize: 28, color: C.muted, marginTop: 6 }}>{`Got: ${s.got.join(", ") || "nothing"}`}</span>
            <span style={{ display: "flex", fontSize: 28, color: C.subtle, marginTop: 6 }}>{`${s.sh}% of the value so far`}</span>
          </div>
        </div>
      ))}
      <div style={{ display: "flex", fontSize: 30, color: C.muted, marginTop: 8 }}>{p.sum}</div>
    </Frame>
  );
}

function GameSide({ s, align }: { s: { n: string; rec: string; p: number | null }; align: "flex-start" | "flex-end" }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: align, width: 400 }}>
      <span style={{ display: "flex", fontSize: 48, fontWeight: 700, textAlign: align === "flex-end" ? "right" : "left" }}>{s.n}</span>
      <span style={{ display: "flex", fontSize: 30, color: C.muted, marginTop: 6 }}>{s.rec}</span>
      {s.p !== null && <span style={{ display: "flex", fontFamily: "InterDisplay", fontSize: 110, marginTop: 14, color: s.p >= 50 ? C.accent : C.cyan }}>{`${Math.round(s.p)}%`}</span>}
    </div>
  );
}

function Game({ p }: { p: Extract<CardPayload, { k: "game" }> }) {
  return (
    <Frame league={p.L} kicker={`Week ${p.w}`} title="Game of the week" foot={p.a.p !== null ? "Win odds: 6,000 simulated games" : ""}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginTop: 30 }}>
        <GameSide s={p.a} align="flex-start" />
        <span style={{ display: "flex", fontFamily: "InterDisplay", fontSize: 54, color: C.subtle, marginTop: 4 }}>vs</span>
        <GameSide s={p.b} align="flex-end" />
      </div>
      <div style={{ display: "flex", flexDirection: "column", marginTop: 70, padding: "32px 36px", borderRadius: 26, backgroundColor: C.panel, border: `2px solid ${C.line}` }}>
        <span style={{ display: "flex", fontSize: 26, color: C.accent, fontWeight: 700, letterSpacing: 3, textTransform: "uppercase" }}>The history</span>
        <span style={{ display: "flex", fontSize: 40, fontWeight: 700, marginTop: 10 }}>{p.h2h}</span>
        <span style={{ display: "flex", fontSize: 32, color: C.muted, marginTop: 16 }}>{p.hook}</span>
      </div>
      {(p.facts ?? []).map((f, i) => (
        <div key={i} style={{ display: "flex", fontSize: 32, color: C.fg, marginTop: i ? 14 : 34, paddingLeft: 8 }}>
          <span style={{ color: C.accent, marginRight: 16 }}>•</span>
          <span style={{ display: "flex", flex: 1 }}>{f}</span>
        </div>
      ))}
    </Frame>
  );
}

function Roast({ p }: { p: Extract<CardPayload, { k: "roast" }> }) {
  return (
    <Frame league={p.L} kicker="Roast of the week" title={p.n} foot="Every number is real">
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
    case "awards":
      return <Awards p={p} />;
    case "power":
      return <Power p={p} />;
    case "swing":
      return <Swing p={p} />;
    case "trade":
      return <Trade p={p} />;
    case "game":
      return <Game p={p} />;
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
