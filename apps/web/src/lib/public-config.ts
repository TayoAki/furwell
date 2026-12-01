"use client";
import { useEffect, useState } from "react";
import { API_URL } from "@/lib/api";

/**
 * Publishable keys come from the API (/public/config), so they're set once on the API service.
 * NEXT_PUBLIC_* build-time values still win when set.
 */
export interface PublicConfig { stripePublishableKey: string | null; mapboxToken: string | null }
let cached: Promise<PublicConfig> | null = null;

export function publicConfig(): Promise<PublicConfig> {
  cached ??= fetch(`${API_URL}/public/config`).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j) => ({
    stripePublishableKey: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || j?.stripePublishableKey || null,
    mapboxToken: process.env.NEXT_PUBLIC_MAPBOX_TOKEN || j?.mapboxToken || null,
  }));
  return cached;
}
export const stripeKey = async () => (await publicConfig()).stripePublishableKey;

/** undefined while loading, then the key or null. */
export function useStripeKey() {
  const [key, setKey] = useState<string | null | undefined>(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || undefined);
  useEffect(() => { let on = true; stripeKey().then((k) => on && setKey(k)); return () => { on = false; }; }, []);
  return key;
}
