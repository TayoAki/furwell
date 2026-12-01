import type React from "react";
/** Furwell brand kit (from apps/web globals.css + layout.tsx). */
export const C = {
  ink: "#111111",
  muted: "#6b6b6b",
  line: "#e5e5e5",
  lineStrong: "#c9cdd0",
  canvas: "#f5f5f5",
  tint: "#f0f0f0",
  white: "#ffffff",
  success: "#1f7a4d",
  successTint: "#e6f4ec",
  warning: "#8a5a00",
  warningTint: "#fff6d6",
  maya: "#7c3aed",
  jordan: "#0ea5e9",
  priya: "#f59e0b",
};
export const FONT = { ui: "Inter, system-ui, sans-serif", display: "'Plus Jakarta Sans', Inter, sans-serif" };
export const card: React.CSSProperties = { background: C.white, border: `1px solid ${C.line}`, borderRadius: 18 };
