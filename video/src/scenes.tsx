import React from "react";
import { C, FONT, card } from "./brand";
import { arrive, camAt, Cursor, cursorAt, lerp, pressed, project, ramp, typed, World, type Cam, type CamKey, type Move, type Pt } from "./lib";

export type V = { W: number; H: number; vertical: boolean };
const pick = <T,>(v: V, a: T, b: T) => (v.vertical ? b : a);
const Paw: React.FC<{ size: number; color?: string }> = ({ size, color = "#fff" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <circle cx="11" cy="4" r="2" /><circle cx="18" cy="8" r="2" /><circle cx="20" cy="16" r="2" />
    <path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z" />
  </svg>
);
const Sparkle: React.FC<{ size?: number; color?: string }> = ({ size = 18, color = C.ink }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path d="M9.94 14.06 6 21l-1.5-4.5L0 15l6.94-3.94M12 2l1.8 5.4L19 9l-5.2 1.6L12 16l-1.8-5.4L5 9l5.2-1.6z" transform="translate(2 0)" />
  </svg>
);
const Check: React.FC<{ size?: number; color?: string }> = ({ size = 18, color = "#fff" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
);
const PageTitle: React.FC<{ title: string; sub?: string; x?: number; y?: number }> = ({ title, sub, x = 120, y = 70 }) => (
  <div style={{ position: "absolute", left: x, top: y }}>
    <div style={{ fontFamily: FONT.display, fontWeight: 700, fontSize: 46, letterSpacing: -1, color: C.ink }}>{title}</div>
    {sub && <div style={{ fontSize: 22, color: C.muted, marginTop: 6 }}>{sub}</div>}
  </div>
);
const Bg: React.FC<{ children: React.ReactNode }> = ({ children }) => <div style={{ position: "absolute", inset: 0, width: 1920, height: 1080, background: C.canvas, fontFamily: FONT.ui, color: C.ink }}>{children}</div>;

/** Common scene frame: camera + cursor in screen space. */
function Stage({ v, t, cam0, keys, enter, moves = [], clicks = [], children }: { v: V; t: number; cam0: Cam; keys: CamKey[]; enter?: Pt; moves?: Move[]; clicks?: number[]; children: React.ReactNode }) {
  const cam = camAt(t, cam0, keys);
  const cur = enter ? project(cursorAt(t, enter, moves), cam, v.W, v.H) : null;
  return (
    <>
      <World cam={cam} W={v.W} H={v.H}><Bg>{children}</Bg></World>
      {cur && <Cursor at={cur} down={pressed(t, clicks)} scale={v.vertical ? 1.15 : 1} />}
    </>
  );
}

/* ================================ B1 · Inbox (0–4 s) ================================ */
export const Inbox: React.FC<{ t: number; v: V }> = ({ t, v }) => {
  const threads = [
    { name: "Ivy Brooks", text: "Do you have anything Saturday morning for Noodle?", at: 0.9 },
    { name: "Tom Nguyen", text: "Hi! Can Bruno come in Friday afternoon instead…", at: -1, sel: true },
    { name: "Nina Okafor", text: "Running 10 min late, sorry!", at: -1 },
    { name: "Marcus Bell", text: "Amazing, thank you!! On my way 🙌", at: -1 },
  ];
  const slide = ramp(t, 0.9, 1.25);
  return (
    <Stage v={v} t={t} cam0={pick(v, { x: 1080, y: 360, s: 1.3 }, { x: 1150, y: 380, s: 1.25 })} keys={pick(v, [{ t0: 1.6, t1: 2.8, x: 960, y: 540, s: 1 }], [{ t0: 1.5, t1: 2.5, x: 420, y: 480, s: 1.2 }])}>
      <PageTitle title="Inbox" sub="Texts and emails with clients." />
      <div style={{ ...card, position: "absolute", left: 120, top: 210, width: 560, height: 800, overflow: "hidden" }}>
        {threads.map((th, i) => {
          const y = th.at > 0 ? lerp(-110, 0, slide) : lerp(i * 110 - 110, i * 110, slide);
          return (
            <div key={th.name} style={{ position: "absolute", left: 0, right: 0, top: y, height: 110, padding: "22px 26px", borderBottom: `1px solid ${C.line}`, background: th.sel ? C.tint : C.white, opacity: th.at > 0 ? slide : 1 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}><b style={{ fontSize: 24 }}>{th.name}</b><span style={{ background: C.ink, color: "#fff", borderRadius: 20, fontSize: 18, width: 28, height: 28, display: "grid", placeItems: "center" }}>1</span></div>
              <div style={{ fontSize: 21, color: C.muted, marginTop: 8, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{th.text}</div>
            </div>
          );
        })}
      </div>
      <div style={{ ...card, position: "absolute", left: 720, top: 210, width: 1080, height: 800 }}>
        <div style={{ padding: "24px 30px", borderBottom: `1px solid ${C.line}`, display: "flex", justifyContent: "space-between", fontSize: 24 }}><b>Tom Nguyen</b><span style={{ color: C.muted }}>Bruno · Bernese Mountain Dog</span></div>
        <div style={{ position: "absolute", left: 30, top: 110, maxWidth: 720, background: C.tint, borderRadius: 24, padding: "20px 26px", fontSize: 30, lineHeight: 1.35 }}>
          Hi! Can Bruno come in Friday afternoon instead of Thursday?
          <div style={{ fontSize: 18, color: C.muted, marginTop: 8 }}>Today 7:42 AM · sms</div>
        </div>
      </div>
    </Stage>
  );
};

/* ======================== B2–B3 · Assistant chat + approvals (4.0–18.5 s) ======================== */
const ASK = "Fill the gaps in tomorrow's schedule";
const REPLY = ["3 gaps tomorrow. Booked Daisy into Priya's 10:00", "from the waitlist. Texts offering the other", "two are ready for your OK."];
const TOOLS = ["find gaps", "waitlist", "find openings", "book appointment", "send client message"];
const APPROVALS = [
  { who: "Jon Stein", text: "Our van is near you tomorrow. Want Ollie's groom at 1:00? Reply YES to book." },
  { who: "Zoe Adams", text: "A 3:30 opened up tomorrow for Sunny with Maya. Want it?" },
];
const COMPOSER: Pt = { x: 700, y: 962 }, SEND: Pt = { x: 1722, y: 962 };
const APPROVE = (i: number): Pt => ({ x: 1512, y: 684 + i * 150 });

export const Assistant: React.FC<{ t: number; v: V }> = ({ t, v }) => {
  const T0 = 4.0, TYPE = 5.25, SENT = 8.15, CL1 = 15.1, CL2 = 16.1;
  const typedText = t < SENT ? typed(t, TYPE, ASK, 15) : "";
  const asked = t >= SENT + 0.08;
  const chips = TOOLS.filter((_, i) => t >= 8.7 + i * 0.2);
  const replyAt = 9.9;
  const done = (i: number) => t >= (i === 0 ? CL1 : CL2) + 0.1;
  const keys16: CamKey[] = [
    { t0: 4.35, t1: 5.0, x: 900, y: 648, s: 1.25 },
    { t0: 8.3, t1: 9.2, x: 960, y: 560, s: 1.12 },
    { t0: 13.9, t1: 14.6, x: 970, y: 623, s: 1.18 },
    { t0: 16.6, t1: 17.4, x: 960, y: 600, s: 1.2 },
  ];
  const keysV: CamKey[] = [
    { t0: 4.35, t1: 5.0, x: 600, y: 700, s: 1.25 },
    { t0: 7.3, t1: 7.9, x: 1290, y: 700, s: 1.25 },
    { t0: 8.3, t1: 9.2, x: 610, y: 430, s: 1.2 },
    { t0: 13.9, t1: 14.6, x: 1260, y: 740, s: 1.15 },
  ];
  return (
    <Stage
      v={v} t={t}
      cam0={pick(v, { x: 960, y: 540, s: 1 }, { x: 960, y: 560, s: 0.75 })}
      keys={pick(v, keys16, keysV)}
      enter={{ x: 2000, y: 760 }}
      moves={[
        { t0: 4.4, t1: 5.05, to: COMPOSER },
        { t0: 5.2, t1: 5.75, to: { x: 1380, y: 1050 }, bow: 0.08 },
        { t0: 7.6, t1: 8.1, to: SEND, bow: 0.06 },
        { t0: 8.4, t1: 9.0, to: { x: 1880, y: 1040 } },
        { t0: 14.4, t1: 15.0, to: APPROVE(0) },
        { t0: 15.45, t1: 16.0, to: APPROVE(1), bow: 0.05 },
        { t0: 16.5, t1: 17.2, to: { x: 2040, y: 1100 } },
      ]}
      clicks={[5.1, SENT, CL1, CL2]}
    >
      <PageTitle title="Assistant" sub="Ask it anything, or have it do the work." />
      <div style={{ position: "absolute", left: 120, top: 200, display: "flex", gap: 34, fontSize: 22, color: C.muted }}>
        <span style={{ color: C.ink, fontWeight: 600, borderBottom: `3px solid ${C.ink}`, paddingBottom: 8 }}>Chat</span>
        <span>Approvals <span style={{ background: C.warning, color: "#fff", borderRadius: 12, padding: "1px 9px", fontSize: 17, opacity: t >= 10.6 && !done(1) ? 1 : 0 }}>{done(0) ? 1 : 2}</span></span><span>Activity</span><span>Autopilot</span>
      </div>
      <div style={{ ...card, position: "absolute", left: 120, top: 260, width: 1680, height: 780, overflow: "hidden" }}>
        {/* empty state */}
        <div style={{ position: "absolute", left: 0, right: 0, top: 150, textAlign: "center", opacity: 1 - ramp(t, SENT, SENT + 0.2) }}>
          <Sparkle size={40} color={C.muted} />
          <div style={{ fontFamily: FONT.display, fontWeight: 700, fontSize: 40, marginTop: 14 }}>How can I help run the business today?</div>
          <div style={{ display: "flex", justifyContent: "center", gap: 14, marginTop: 34, fontSize: 21 }}>
            {["What does today look like?", "Who's overdue for a groom?", "How did we do last week?"].map((s) => <span key={s} style={{ border: `1px solid ${C.line}`, borderRadius: 30, padding: "10px 20px" }}>{s}</span>)}
          </div>
        </div>
        {asked && <div style={{ position: "absolute", right: 30, top: 30, background: C.ink, color: "#fff", borderRadius: 26, padding: "16px 26px", fontSize: 27, ...arrive(t, SENT + 0.08, 0.22) }}>{ASK}</div>}
        {asked && t < replyAt && <div style={{ position: "absolute", left: 30, top: 120, color: C.muted, fontSize: 24, opacity: ramp(t, 8.45, 8.6) }}>Working…</div>}
        {chips.length > 0 && (
          <div style={{ position: "absolute", left: 30, top: 116, width: 1180, background: C.tint, borderRadius: 26, padding: "18px 26px" }}>
            <div style={{ fontSize: 19, color: C.muted, display: "flex", gap: 10, flexWrap: "wrap" }}>Used {chips.map((c, i) => <span key={c} style={{ ...arrive(t, 8.7 + i * 0.2, 0.18, 6) }}>{c}{i < chips.length - 1 ? " ·" : ""}</span>)}</div>
            {t >= replyAt && <div style={{ fontSize: 30, lineHeight: 1.4, marginTop: 10 }}>{REPLY.map((l, i) => <div key={i} style={arrive(t, replyAt + i * 0.12, 0.25, 8)}>{l}</div>)}</div>}
          </div>
        )}
        {APPROVALS.map((a, i) => {
          const at = 10.6 + i * 0.2;
          const ok = done(i);
          return (
            <div key={a.who} style={{ position: "absolute", left: 30, top: 360 + i * 150, width: 1620, height: 128, borderRadius: 22, border: `2px solid ${ok ? "#b7dfc8" : "#f3dc8b"}`, background: ok ? C.successTint : C.warningTint, display: "flex", alignItems: "center", padding: "0 26px", gap: 20, ...arrive(t, at, 0.28) }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 25, fontWeight: 600 }}>Text {a.who}: “{a.text}”</div>
                <div style={{ fontSize: 19, color: ok ? C.success : C.warning, marginTop: 6 }}>{ok ? `Sent to ${a.who}` : "Waiting for approval · client-facing"}</div>
              </div>
              {ok ? <span style={{ display: "flex", alignItems: "center", gap: 10, background: C.success, color: "#fff", borderRadius: 30, padding: "14px 26px", fontSize: 22, fontWeight: 600 }}><Check /> Approved</span>
                : <><span style={{ display: "flex", alignItems: "center", gap: 10, background: C.ink, color: "#fff", borderRadius: 30, padding: "14px 26px", fontSize: 22, fontWeight: 600 }}><Check /> Approve</span><span style={{ border: `1px solid ${C.line}`, background: "#fff", borderRadius: 30, padding: "14px 24px", fontSize: 22 }}>Reject</span></>}
            </div>
          );
        })}
        {/* composer */}
        <div style={{ position: "absolute", left: 30, right: 30, bottom: 30, height: 96, display: "flex", gap: 16 }}>
          <div style={{ flex: 1, border: `1.5px solid ${t >= 5.1 && t < SENT ? C.ink : C.line}`, borderRadius: 18, padding: "0 26px", display: "flex", alignItems: "center", fontSize: 27, color: typedText ? C.ink : C.muted }}>
            {typedText || "Ask or tell the assistant…"}{t >= 5.1 && t < SENT && Math.floor(t * 2) % 2 === 0 && <span style={{ width: 2, height: 32, background: C.ink, marginLeft: 2 }} />}
          </div>
          <div style={{ width: 96, borderRadius: 18, background: typedText ? C.ink : "#9a9a9a", display: "grid", placeItems: "center", color: "#fff", fontSize: 34 }}>↑</div>
        </div>
      </div>
    </Stage>
  );
};

/* ================================ B4 · Calendar (18.5–24.5 s) ================================ */
const HOUR = 78, TOP = 250, X0 = 230, COLW = 520;
const yOf = (h: number) => TOP + (h - 8) * HOUR;
export const Calendar: React.FC<{ t: number; v: V }> = ({ t, v }) => {
  const cols = [{ n: "Maya Torres", c: C.maya }, { n: "Jordan Lee · Van 1", c: C.jordan }, { n: "Priya Shah", c: C.priya }];
  const existing = [
    [0, 8, 1.5, "Rocket", "Sofia Marino · Full groom"], [0, 10, 1.5, "Pepper", "Marcus Bell · Full groom"], [0, 12.25, 1, "Coco", "Leo Fischer · Bath & brush"], [0, 13.5, 1.75, "Biscuit", "Rachel Kim · Full groom · 2h"],
    [1, 8, 1.5, "Bruno", "Tom Nguyen · Full groom"], [1, 9.75, 1, "Waffles", "Ben Carter · Bath & brush"], [1, 11, 1.5, "Luna", "Aisha Grant · Full groom"], [1, 15.25, 1.25, "Kiwi", "Priya Rao · Full groom"],
    [2, 8, 1.5, "Maple", "Nina Okafor · Full groom"], [2, 11.75, 1.5, "Tater", "Chris Walsh · Bath & brush"], [2, 13.5, 1.5, "Hazel", "Emma Ward · Full groom"], [2, 15.25, 1.25, "Gus", "Noah Kaplan · Bath & brush"],
  ] as const;
  const fills = [
    { col: 2, h: 10, d: 1.5, pet: "Daisy", who: "Kate Moreno · Full groom", tag: "Booked by Assistant", at: 19.4 },
    { col: 1, h: 13, d: 2, pet: "Ollie", who: "Jon Stein · Full groom", tag: "Replied YES", at: 20.2 },
    { col: 0, h: 15.5, d: 1.5, pet: "Sunny", who: "Zoe Adams · Full groom", tag: "Replied YES", at: 21.0 },
  ];
  const pct = Math.round(82 + fills.filter((f) => t >= f.at + 0.15).length * 6);
  const Block = ({ col, h, d, pet, who, color, tag, style }: { col: number; h: number; d: number; pet: string; who: string; color: string; tag?: string; style?: React.CSSProperties }) => (
    <div style={{ position: "absolute", left: X0 + col * COLW + 10, top: yOf(h) + 4, width: COLW - 20, height: d * HOUR - 8, background: "#fff", borderRadius: 14, border: `1px solid ${C.line}`, borderLeft: `6px solid ${color}`, padding: "10px 16px", boxShadow: "0 1px 2px rgba(0,0,0,.04)", ...style }}>
      <div style={{ fontSize: 22, fontWeight: 700 }}>{`${((Math.floor(h) + 11) % 12) + 1}:${String(Math.round((h % 1) * 60)).padStart(2, "0")} ${h < 12 ? "AM" : "PM"} · ${pet}`}</div>
      <div style={{ fontSize: 18, color: C.muted, marginTop: 2 }}>{who}</div>
      {tag && <div style={{ marginTop: 8, display: "inline-flex", alignItems: "center", gap: 6, fontSize: 17, fontWeight: 600, color: C.success, background: C.successTint, borderRadius: 20, padding: "3px 12px" }}><Sparkle size={15} color={C.success} />{tag}</div>}
    </div>
  );
  return (
    <Stage v={v} t={t} cam0={pick(v, { x: 960, y: 560, s: 1 }, { x: 1010, y: 620, s: 0.9 })} keys={pick(v, [{ t0: 21.6, t1: 22.4, x: 860, y: 680, s: 1.3 }], [{ t0: 20.45, t1: 20.95, x: 560, y: 720, s: 1.2 }])}>
      <PageTitle title="Wednesday, December 2" sub="" y={60} />
      <div style={{ position: "absolute", left: 122, top: 128, fontSize: 24, color: pct >= 100 ? C.success : C.muted, fontWeight: pct >= 100 ? 700 : 400 }}>{pct}% booked · 15 grooms{pct >= 100 ? " · fully booked" : ""}</div>
      <div style={{ ...card, position: "absolute", left: 120, top: 175, width: 1700, height: 880 }} />
      {cols.map((c, i) => <div key={c.n} style={{ position: "absolute", left: X0 + i * COLW + 14, top: 192, fontSize: 23, fontWeight: 600, display: "flex", alignItems: "center", gap: 10 }}><span style={{ width: 14, height: 14, borderRadius: 7, background: c.c }} />{c.n}</div>)}
      {Array.from({ length: 10 }, (_, i) => (
        <div key={i} style={{ position: "absolute", left: 120, top: yOf(8 + i), width: 1700, borderTop: `1px solid ${C.line}` }}><span style={{ position: "absolute", left: 30, top: 6, fontSize: 18, color: C.muted }}>{((7 + i) % 12) + 1}{8 + i < 12 ? "am" : "pm"}</span></div>
      ))}
      {[0, 1, 2].map((i) => <div key={i} style={{ position: "absolute", left: X0 + i * COLW, top: 230, height: 820, borderLeft: `1px solid ${C.line}` }} />)}
      {existing.map(([col, h, d, pet, who]) => <Block key={pet} col={col} h={h} d={d} pet={pet} who={who} color={cols[col].c} />)}
      {fills.map((f) => (
        <React.Fragment key={f.pet}>
          <div style={{ position: "absolute", left: X0 + f.col * COLW + 10, top: yOf(f.h) + 4, width: COLW - 20, height: f.d * HOUR - 8, borderRadius: 14, border: `2px dashed ${C.lineStrong}`, opacity: 1 - ramp(t, f.at, f.at + 0.2), display: "grid", placeItems: "center", color: C.muted, fontSize: 19 }}>Open · {f.d * 60} min</div>
          {t >= f.at && <Block col={f.col} h={f.h} d={f.d} pet={f.pet} who={f.who} color={cols[f.col].c} tag={f.tag} style={{ ...arrive(t, f.at, 0.3, 18) }} />}
        </React.Fragment>
      ))}
    </Stage>
  );
};

/* ================================ B5 · Routes (24.5–30 s) ================================ */
const STOPS: Pt[] = [{ x: 330, y: 760 }, { x: 860, y: 330 }, { x: 420, y: 420 }, { x: 900, y: 790 }, { x: 610, y: 560 }];
const BEFORE = [0, 1, 2, 3, 4], AFTER = [0, 2, 1, 4, 3];
const NAMES = ["Olive · 348 W 6th St", "Bruno · 385 Airport Blvd", "Luna · 422 Barton Springs Rd", "Waffles · 1205 S 1st St", "Kiwi · 610 Manor Rd"];
const HOME: Pt = { x: 600, y: 900 };
export const Routes: React.FC<{ t: number; v: V }> = ({ t, v }) => {
  const CLICK = 26.6;
  const opt = t >= CLICK + 0.12;
  const order = opt ? AFTER : BEFORE;
  const pts = [HOME, ...order.map((i) => STOPS[i]), HOME];
  const draw = opt ? ramp(t, 26.8, 27.9) : ramp(t, 24.7, 25.9);
  const path = pts.map((p, i) => `${i ? "L" : "M"}${p.x},${p.y}`).join(" ");
  const len = pts.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - pts[i].x, p.y - pts[i].y), 0);
  const mins = opt ? Math.round(lerp(41, 29, ramp(t, 27.0, 27.9))) : 41;
  const BTN: Pt = { x: 1640, y: 234 };
  return (
    <Stage v={v} t={t}
      cam0={pick(v, { x: 960, y: 560, s: 1 }, { x: 610, y: 610, s: 1.1 })}
      keys={pick(v, [{ t0: 27.9, t1: 28.6, x: 1420, y: 470, s: 1.35 }], [{ t0: 25.3, t1: 25.85, x: 1470, y: 520, s: 1.15 }, { t0: 28.3, t1: 28.9, x: 610, y: 610, s: 1.1 }])}
      enter={{ x: 2000, y: 600 }} moves={[{ t0: 25.85, t1: 26.5, to: BTN }, { t0: 26.9, t1: 27.6, to: { x: 2050, y: 820 } }]} clicks={[CLICK]}>
      <PageTitle title="Routes" sub="Wednesday · Van 1" y={50} />
      <div style={{ position: "absolute", left: 120, top: 180, width: 980, height: 860, borderRadius: 18, overflow: "hidden", background: "#eef1ec", border: `1px solid ${C.line}` }}>
        <svg width={980} height={860} style={{ position: "absolute", left: -120, top: -180 }} viewBox="120 180 980 860">
          {Array.from({ length: 14 }, (_, i) => <line key={`h${i}`} x1={120} x2={1100} y1={200 + i * 64} y2={190 + i * 64 + (i % 3) * 12} stroke="#fff" strokeWidth={i % 4 === 0 ? 9 : 4} />)}
          {Array.from({ length: 16 }, (_, i) => <line key={`v${i}`} y1={180} y2={1040} x1={130 + i * 64} x2={150 + i * 64 + (i % 2) * 18} stroke="#fff" strokeWidth={i % 5 === 0 ? 9 : 4} />)}
          <path d="M120,620 C320,560 460,700 640,640 S940,600 1100,660" stroke="#bcd7ea" strokeWidth={26} fill="none" />
          <path d={path} stroke={C.jordan} strokeWidth={7} fill="none" strokeDasharray={len} strokeDashoffset={len * (1 - draw)} strokeLinejoin="round" strokeLinecap="round" opacity={opt && t < 26.8 ? 0 : 1} />
          <rect x={HOME.x - 16} y={HOME.y - 16} width={32} height={32} rx={8} fill={C.ink} />
          {order.map((si, n) => (
            <g key={si}>
              <circle cx={STOPS[si].x} cy={STOPS[si].y} r={24} fill={C.jordan} stroke="#fff" strokeWidth={4} />
              <text x={STOPS[si].x} y={STOPS[si].y + 8} textAnchor="middle" fontSize={22} fontWeight={700} fill="#fff" fontFamily="Inter">{n + 1}</text>
            </g>
          ))}
        </svg>
      </div>
      <div style={{ ...card, position: "absolute", left: 1140, top: 180, width: 660, height: 860, borderTop: `6px solid ${C.jordan}` }}>
        <div style={{ padding: "28px 30px", borderBottom: `1px solid ${C.line}` }}>
          <div style={{ fontSize: 30, fontWeight: 700 }}>Jordan Lee · Van 1</div>
          <div style={{ fontSize: 24, color: C.muted, marginTop: 8, display: "flex", alignItems: "center", gap: 12 }}>5 stops · <b style={{ color: opt ? C.success : C.ink, fontSize: 30 }}>{mins} min</b> driving
            {t >= 28.0 && <span style={{ background: C.successTint, color: C.success, borderRadius: 20, padding: "3px 12px", fontSize: 20, fontWeight: 700, ...arrive(t, 28.0, 0.25, 6) }}>−12 min</span>}
          </div>
        </div>
        <div style={{ position: "absolute", left: BTN.x - 1140 - 120, top: BTN.y - 180 - 30, width: 240, height: 60, borderRadius: 30, background: opt ? C.successTint : C.ink, color: opt ? C.success : "#fff", display: "grid", placeItems: "center", fontSize: 22, fontWeight: 600 }}>{opt ? "Optimized ✓" : "Optimize route"}</div>
        {order.map((si, n) => (
          <div key={`${si}-${opt}`} style={{ position: "absolute", left: 30, right: 30, top: 230 + n * 118, display: "flex", gap: 18, alignItems: "center", ...(opt ? arrive(t, 26.75 + n * 0.06, 0.25, 10) : {}) }}>
            <span style={{ width: 44, height: 44, borderRadius: 22, background: C.jordan, color: "#fff", display: "grid", placeItems: "center", fontWeight: 700, fontSize: 22 }}>{n + 1}</span>
            <div><div style={{ fontSize: 24, fontWeight: 600 }}>{NAMES[si]}</div><div style={{ fontSize: 19, color: C.muted, marginTop: 4 }}>{[9, 12, 7, 8, 6][n]} min drive · Full groom</div></div>
          </div>
        ))}
      </div>
    </Stage>
  );
};

/* ================================ B6 · Kinetic type (30–33.3 s) ================================ */
export const Kinetic: React.FC<{ t: number; v: V }> = ({ t, v }) => {
  const lines = v.vertical ? ["One app for", "grooming,", "boarding,", "daycare", "and vans."] : ["One app for", "grooming, boarding,", "daycare and vans."];
  const out = 1 - ramp(t, 33.0, 33.3, (x) => x);
  return (
    <div style={{ position: "absolute", inset: 0, background: C.ink, display: "flex", flexDirection: "column", justifyContent: "center", padding: v.vertical ? "0 90px" : "0 200px", opacity: out }}>
      {lines.map((l, i) => <div key={l} style={{ fontFamily: FONT.display, fontWeight: 800, fontSize: v.vertical ? 120 : 112, letterSpacing: -3, lineHeight: 1.05, color: i === 0 ? "#8f8f8f" : "#fff", ...arrive(t, 30.1 + i * 0.16, 0.3, 30) }}>{l}</div>)}
    </div>
  );
};

/* ================================ B7 · Reports (33.3–37.5 s) ================================ */
export const Reports: React.FC<{ t: number; v: V }> = ({ t, v }) => {
  const k = ramp(t, 33.6, 34.6);
  const kpis = [
    { l: "Booked", v: `$${Math.round(22435 * k).toLocaleString("en-US")}`, s: "last 30 days" },
    { l: "Rebook rate", v: `${(90.9 * k).toFixed(1)}%`, s: "booked again within 7 days" },
    { l: "Avg ticket", v: `$${(79.56 * k).toFixed(2)}`, s: "282 bookings" },
    { l: "No-shows", v: "0%", s: "with reminders on" },
  ];
  const weeks = [5070, 4930, 4775, 5415, 5890];
  return (
    <Stage v={v} t={t} cam0={pick(v, { x: 960, y: 560, s: 1 }, { x: 960, y: 560, s: 0.62 })} keys={[]}>
      <PageTitle title="Reports" sub="Sudsy Paws Pet Spa · last 30 days" y={60} />
      {kpis.map((x, i) => (
        <div key={x.l} style={{ ...card, position: "absolute", left: 120 + i * 430, top: 210, width: 400, height: 220, padding: "30px 32px", ...arrive(t, 33.4 + i * 0.08, 0.3) }}>
          <div style={{ fontSize: 24, color: C.muted }}>{x.l}</div>
          <div style={{ fontFamily: FONT.display, fontSize: 70, fontWeight: 800, letterSpacing: -2, marginTop: 10 }}>{x.v}</div>
          <div style={{ fontSize: 20, color: C.muted, marginTop: 4 }}>{x.s}</div>
        </div>
      ))}
      <div style={{ ...card, position: "absolute", left: 120, top: 470, width: 1690, height: 560, padding: 34 }}>
        <div style={{ fontSize: 28, fontWeight: 700 }}>Booked by week</div>
        <div style={{ position: "absolute", left: 34, right: 34, bottom: 60, height: 360, display: "flex", alignItems: "flex-end", gap: 40 }}>
          {weeks.map((w, i) => {
            const g = ramp(t, 34.0 + i * 0.1, 34.7 + i * 0.1);
            return (
              <div key={i} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
                <span style={{ fontSize: 22, color: C.muted, opacity: g }}>${w.toLocaleString("en-US")}</span>
                <div style={{ width: "100%", height: (w / 6000) * 300 * g, background: i === 4 ? C.ink : "#3a3a3a", borderRadius: 10 }} />
              </div>
            );
          })}
        </div>
        <div style={{ position: "absolute", left: 34, right: 34, bottom: 18, display: "flex", gap: 40, fontSize: 19, color: C.muted }}>{["Nov 2", "Nov 9", "Nov 16", "Nov 23", "Nov 30"].map((d) => <span key={d} style={{ flex: 1, textAlign: "center" }}>{d}</span>)}</div>
      </div>
    </Stage>
  );
};

/* ================================ B8 · Close (37.5–41.5 s) ================================ */
export const Close: React.FC<{ t: number; v: V }> = ({ t, v }) => (
  <div style={{ position: "absolute", inset: 0, background: C.canvas, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: v.vertical ? 60 : 50 }}>
    <div style={{ display: "flex", alignItems: "center", gap: 34, ...arrive(t, 37.6, 0.4, 20) }}>
      <div style={{ width: 132, height: 132, borderRadius: 32, background: C.ink, display: "grid", placeItems: "center" }}><Paw size={74} /></div>
      <div style={{ fontFamily: FONT.display, fontWeight: 800, fontSize: 132, letterSpacing: -4, color: C.ink }}>Furwell</div>
    </div>
    <div style={{ fontSize: v.vertical ? 46 : 40, color: C.muted, textAlign: "center", ...arrive(t, 37.9, 0.4, 14) }}>Grooming, boarding, daycare and vans. Run by one app.</div>
    <div style={{ background: C.ink, color: "#fff", borderRadius: 60, padding: "26px 54px", fontSize: 38, fontWeight: 600, ...arrive(t, 38.2, 0.4, 14) }}>Try it free for 14 days</div>
  </div>
);
