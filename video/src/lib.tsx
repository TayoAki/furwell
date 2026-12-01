import React from "react";
import { Easing, interpolate, useCurrentFrame, useVideoConfig } from "remotion";

/** Seconds since the start of the film. Every visual is a pure function of this. */
export const useT = () => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  return f / fps;
};

export const EIO = Easing.bezier(0.65, 0, 0.35, 1);
export const EOUT = Easing.bezier(0.22, 1, 0.36, 1);
export const EIN = Easing.bezier(0.55, 0, 1, 0.45);
const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/** 0→1 between a and b (seconds). */
export const ramp = (t: number, a: number, b: number, e: (x: number) => number = EOUT) => interpolate(t, [a, b], [0, 1], { ...clamp, easing: e });
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
/** Element arrival: fades and rises in over ~0.25 s. */
export const arrive = (t: number, at: number, dur = 0.28, dy = 14): React.CSSProperties => {
  const k = ramp(t, at, at + dur);
  return { opacity: k, transform: `translateY(${(1 - k) * dy}px)` };
};

/* ------------------------------------ camera ------------------------------------ */
export type Cam = { x: number; y: number; s: number };
/** Keyframes: move from the previous pose to this one between t0 and t1, then hold. */
export type CamKey = { t0: number; t1: number } & Cam;
export function camAt(t: number, start: Cam, keys: CamKey[]): Cam {
  let c = start;
  for (const k of keys) {
    if (t <= k.t0) break;
    const e = ramp(t, k.t0, k.t1, EIO);
    c = { x: lerp(c.x, k.x, e), y: lerp(c.y, k.y, e), s: lerp(c.s, k.s, e) };
  }
  return c;
}

/** The world (a 1920×1080 surface) seen through a camera into a viewport of W×H. */
export const World: React.FC<{ cam: Cam; W: number; H: number; children: React.ReactNode }> = ({ cam, W, H, children }) => (
  <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
    <div style={{ position: "absolute", left: 0, top: 0, width: 1920, height: 1080, transformOrigin: "0 0", transform: `translate(${W / 2 - cam.x * cam.s}px, ${H / 2 - cam.y * cam.s}px) scale(${cam.s})` }}>{children}</div>
  </div>
);
export const project = (p: { x: number; y: number }, cam: Cam, W: number, H: number) => ({ x: W / 2 + (p.x - cam.x) * cam.s, y: H / 2 + (p.y - cam.y) * cam.s });

/* ------------------------------------ cursor ------------------------------------ */
export type Pt = { x: number; y: number };
export type Move = { t0: number; t1: number; to: Pt; bow?: number };
/** Position along quadratic Bézier arcs (world coords). Before the first move it waits at `enter`. */
export function cursorAt(t: number, enter: Pt, moves: Move[]): Pt {
  let p = enter;
  for (const m of moves) {
    if (t <= m.t0) return p;
    const k = ramp(t, m.t0, m.t1, EIO);
    const dx = m.to.x - p.x, dy = m.to.y - p.y;
    const len = Math.hypot(dx, dy) || 1;
    const bow = m.bow ?? 0.12;
    const c = { x: (p.x + m.to.x) / 2 - (dy / len) * len * bow, y: (p.y + m.to.y) / 2 + (dx / len) * len * bow };
    const q = { x: (1 - k) ** 2 * p.x + 2 * (1 - k) * k * c.x + k * k * m.to.x, y: (1 - k) ** 2 * p.y + 2 * (1 - k) * k * c.y + k * k * m.to.y };
    if (t < m.t1) return q;
    p = m.to;
  }
  return p;
}
export const pressed = (t: number, clicks: number[]) => clicks.some((c) => t >= c && t < c + 0.1);

/** Screen-space cursor at constant size. */
export const Cursor: React.FC<{ at: Pt; down: boolean; scale?: number }> = ({ at, down, scale = 1 }) => (
  <svg width={34 * scale} height={34 * scale} viewBox="0 0 24 24" style={{ position: "absolute", left: at.x - 3 * scale, top: at.y - 2 * scale, transform: `scale(${down ? 0.86 : 1})`, transformOrigin: "3px 2px", filter: "drop-shadow(0 3px 6px rgba(0,0,0,.28))", zIndex: 50 }}>
    <path d="M4 2.5 L4 19.5 L8.6 15.3 L11.6 21.6 L14.6 20.3 L11.7 14.1 L17.8 14 Z" fill="#111" stroke="#fff" strokeWidth={1.6} strokeLinejoin="round" />
  </svg>
);

/** Typed text at a human rate (characters per second). */
export const typed = (t: number, at: number, text: string, cps = 15) => text.slice(0, Math.max(0, Math.min(text.length, Math.floor((t - at) * cps))));
