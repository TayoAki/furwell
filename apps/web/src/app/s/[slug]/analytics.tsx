"use client";
import { useEffect } from "react";
import { API_URL } from "@/lib/api";

/**
 * Cookieless site analytics. A random id lives in sessionStorage for the visit (gone when the tab closes);
 * only event type, page, referring site and UTM tags are sent. No IPs, names or emails.
 */
type Ev = { type: "view" | "cta" | "zip_served" | "zip_unserved" | "step" | "signup" | "lead"; step?: number };
const KEY = "fw-sid";

function session() {
  try {
    let s = sessionStorage.getItem(KEY);
    if (!s) { s = (Math.random().toString(36).slice(2, 12) + Date.now().toString(36)).replace(/[^a-z0-9]/g, ""); sessionStorage.setItem(KEY, s); }
    return s;
  } catch { return `anon${Date.now().toString(36)}`; }
}
const device = () => (typeof window === "undefined" ? undefined : window.innerWidth < 640 ? "mobile" : window.innerWidth < 1024 ? "tablet" : "desktop");

export function track(slug: string, e: Ev, extra: { referrer?: string; utm?: Record<string, string> } = {}) {
  if (typeof window === "undefined") return;
  const body = JSON.stringify({ session: session(), events: [{ ...e, path: location.pathname.slice(0, 200), device: device(), ...extra }] });
  fetch(`${API_URL}/public/sites/${encodeURIComponent(slug)}/events`, { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => {});
}

/** One page view per page load, with the referring site (if it isn't this site) and any utm_ tags. */
export function SiteAnalytics({ slug }: { slug: string }) {
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    if (q.get("preview") === "1") return;
    const utm = Object.fromEntries((["source", "medium", "campaign"] as const).map((k) => [k, q.get(`utm_${k}`) ?? ""]).filter(([, v]) => v));
    let referrer: string | undefined;
    try { if (document.referrer && new URL(document.referrer).host !== location.host) referrer = document.referrer; } catch { /* ignore */ }
    track(slug, { type: "view" }, { referrer, ...(Object.keys(utm).length ? { utm } : {}) });
  }, [slug]);
  return null;
}
