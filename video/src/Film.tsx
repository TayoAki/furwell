import React, { useEffect, useState } from "react";
import { AbsoluteFill, continueRender, delayRender } from "remotion";
import "@fontsource/inter/400.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@fontsource/plus-jakarta-sans/700.css";
import "@fontsource/plus-jakarta-sans/800.css";
import { C, FONT } from "./brand";
import { ramp, useT } from "./lib";
import { Assistant, Calendar, Close, Inbox, Kinetic, Reports, Routes, type V } from "./scenes";

export const DURATION = 41.5;
const SCENES = [
  { from: 0, to: 4.0, C: Inbox, label: "Texts come in" },
  { from: 4.0, to: 18.5, C: Assistant, label: "Ask the assistant" },
  { from: 18.5, to: 24.5, C: Calendar, label: "Gaps fill themselves" },
  { from: 24.5, to: 30.0, C: Routes, label: "Routes optimize in one tap" },
  { from: 30.0, to: 33.3, C: Kinetic, label: "" },
  { from: 33.3, to: 37.5, C: Reports, label: "Know your numbers" },
  { from: 37.5, to: DURATION, C: Close, label: "" },
];
const XF = 0.18; // crossfade at beat changes

function useFonts() {
  const [h] = useState(() => delayRender("fonts"));
  useEffect(() => {
    Promise.all(["400 20px Inter", "600 20px Inter", "700 20px Inter", "700 20px 'Plus Jakarta Sans'", "800 20px 'Plus Jakarta Sans'"].map((f) => document.fonts.load(f)))
      .then(() => document.fonts.ready).then(() => continueRender(h));
  }, [h]);
}

const Scenes: React.FC<{ t: number; v: V }> = ({ t, v }) => (
  <>
    {SCENES.map((s, i) => {
      if (t < s.from - 0.001 || t >= s.to + (i < SCENES.length - 1 ? XF : 0)) return null;
      const op = i === 0 ? 1 : ramp(t, s.from, s.from + XF, (x) => x);
      return <AbsoluteFill key={i} style={{ opacity: op, zIndex: i }}><s.C t={t} v={v} /></AbsoluteFill>;
    })}
  </>
);

export const Film: React.FC = () => {
  useFonts();
  const t = useT();
  return <AbsoluteFill style={{ background: C.canvas, fontFamily: FONT.ui }}><Scenes t={t} v={{ W: 1920, H: 1080, vertical: false }} /></AbsoluteFill>;
};

/** 9:16 recomposition: a text hook band from frame 0, a square product viewport with its own camera, bottom 20% clear. */
export const FilmVertical: React.FC = () => {
  useFonts();
  const t = useT();
  const full = t >= 30.0 && t < 33.3 || t >= 37.5;
  const cur = SCENES.find((s) => t >= s.from && t < s.to);
  return (
    <AbsoluteFill style={{ background: C.canvas, fontFamily: FONT.ui }}>
      <div style={{ position: "absolute", left: 0, right: 0, top: 0, height: 430, padding: "150px 80px 0", opacity: full ? 0 : 1 }}>
        <div style={{ fontFamily: FONT.display, fontWeight: 800, fontSize: 76, letterSpacing: -2, lineHeight: 1.02, color: C.ink }}>Your front desk,<br />on autopilot.</div>
        <div key={cur?.label} style={{ marginTop: 18, fontSize: 38, color: C.muted, height: 50 }}>{cur?.label}</div>
      </div>
      <div style={{ position: "absolute", left: 0, top: full ? 0 : 450, width: 1080, height: full ? 1920 : 1080, overflow: "hidden", borderRadius: full ? 0 : 0 }}>
        <Scenes t={t} v={{ W: 1080, H: full ? 1920 : 1080, vertical: true }} />
      </div>
    </AbsoluteFill>
  );
};
