/**
 * Instant website: every business gets a site at /s/<slug> the moment it signs up, written from its own
 * services, prices, service area and reviews. Owners can edit any line, regenerate the copy with AI, and unpublish.
 */
import { and, asc, eq } from "drizzle-orm";
import type { Business, Deps } from "../context.ts";
import { businesses, services, type SiteConfig } from "../db/schema.ts";
import { industryOf, scoopVisitPrice } from "@furwell/core";

export type Faq = { q: string; a: string };
export interface Site extends Required<Omit<SiteConfig, "generatedAt" | "logoUrl" | "heroImageUrl" | "ga4Id" | "metaPixelId">> {
  ga4Id: string | null;
  metaPixelId: string | null;
  logoUrl: string | null;
  heroImageUrl: string | null;
  generatedAt: string | null;
  focus: "scoop" | "grooming" | "boarding" | "daycare" | "rental" | "event";
}

const COLORS = { scoop: "#2f7d4f", grooming: "#5b4bdb", boarding: "#b4561f", daycare: "#0f7aa8", rental: "#7c3aed", event: "#db2777" } as const;
const place = (b: Business) => b.city ?? "your neighborhood";

/** The main thing the business sells decides the template. */
export function focusOf(b: Business): Site["focus"] {
  if (b.careTypes.includes("event")) return "event";
  if (b.careTypes.includes("rental")) return "rental";
  if (b.careTypes.includes("scoop")) return "scoop";
  if (b.careTypes.includes("grooming")) return "grooming";
  if (b.careTypes.includes("boarding")) return "boarding";
  return "daycare";
}

/** The trade's own site copy, or null for pets (which uses the copy below). */
export function industryCopy(b: Pick<Business, "industry">, f: Site["focus"]) {
  const ind = industryOf(b.industry);
  if (ind.key === "pets") return null;
  return (f === "event" ? ind.event?.site : f === "rental" ? ind.rental?.site : f === "scoop" ? ind.route?.site : ind.appointment?.site) ?? null;
}

/** Copy written from what Furwell knows is true for every business of this kind (no promises the platform can't keep). */
export function defaultSite(b: Business): Site {
  const f = focusOf(b);
  const city = place(b);
  const rs = industryOf("rentals").rental!.site;
  const copy: Record<Site["focus"], { headline: string; subhead: string; about: string; faq: Faq[] }> = {
    rental: { headline: rs.headline(city), subhead: rs.subhead(b.name), about: rs.about(b.name), faq: rs.faq },
    event: (() => { const es = industryOf("balloons").event!.site; return { headline: es.headline(city), subhead: es.subhead(b.name), about: es.about(b.name), faq: es.faq }; })(),
    scoop: {
      headline: `A clean, poop-free yard in ${city}. Every week.`,
      subhead: `${b.name} picks up after your dogs on a schedule you choose. Check your ZIP, pick a plan, and your first visit is booked in about two minutes.`,
      about: `${b.name} is a local dog waste removal service. We come on the same day each week, text you when we're on the way, and send a photo of your closed gate when we're done.`,
      faq: [
        { q: "Do I need to be home?", a: "No. Tell us your gate code or where the gate is, and whether your dogs will be out. We text when we're on the way and send a photo of the closed gate when we leave." },
        { q: "How is the price set?", a: "By how often we come and how many dogs you have. You see the exact price per visit before you sign up." },
        { q: "Is there a contract?", a: "No. Pause or cancel anytime from the link in your texts or emails." },
        { q: "What if the weather is bad?", a: "If we have to skip a visit for weather, we'll text you and move it to the next good day." },
        { q: "Which areas do you cover?", a: "Check your ZIP at the top of this page. If we're not there yet, leave your details and we'll tell you when we are." },
      ],
    },
    grooming: {
      headline: `Grooming in ${city} your dog will actually enjoy.`,
      subhead: `Book online in a minute with ${b.name}. See real prices for your dog's size, pick a time that works, and get a text when they're ready.`,
      about: `${b.name} is a local grooming business. Every visit follows your dog's notes from last time, and we text you when your pup is ready.`,
      faq: [
        { q: "How do I book?", a: "Tap Book now, pick the services and a time, and confirm with your email. It takes about a minute." },
        { q: "How much does it cost?", a: "Prices depend on your dog's size and the services you pick. You'll see the exact price before you book." },
        { q: "What if I need to cancel?", a: "You can change or cancel from the link in your confirmation text or email." },
      ],
    },
    boarding: {
      headline: `Boarding in ${city} you won't worry about.`,
      subhead: `Book a stay with ${b.name} online. We follow your pet's feeding and medication schedule and send updates while you're away.`,
      about: `${b.name} cares for pets while you travel. Feeding and medication times are tracked on every shift, and you'll get updates during the stay.`,
      faq: [
        { q: "How do I book a stay?", a: "Pick your dates, add your pet, and confirm with your email. You'll see availability right away." },
        { q: "Can you give medication?", a: "Yes. Add the medication, amount and times when you book, and our team logs every dose." },
        { q: "Do you need vaccine records?", a: "Yes. You can upload them when you book or bring them at drop-off." },
      ],
    },
    daycare: {
      headline: `Daycare in ${city} that tires them out.`,
      subhead: `Reserve daycare days with ${b.name} online, save with packages, and drop off in seconds.`,
      about: `${b.name} runs daycare for dogs in ${city}. Reserve days online and we'll take it from there.`,
      faq: [
        { q: "How do I reserve a day?", a: "Pick the date, add your dog and confirm with your email." },
        { q: "Do you offer packages?", a: "Ask us about packages and memberships for regular days." },
        { q: "Do you need vaccine records?", a: "Yes. You can upload them online before the first visit." },
      ],
    },
  };
  // Other trades bring their own copy (packages/core/src/industries.ts).
  const ic = industryCopy(b, f);
  const c = ic ? { headline: ic.headline(city), subhead: ic.subhead(b.name), about: ic.about(b.name), faq: ic.faq } : copy[f];
  return { published: true, headline: c.headline, subhead: c.subhead, about: b.description || c.about, brandColor: ic?.color ?? COLORS[f], logoUrl: null, heroImageUrl: null, ga4Id: null, metaPixelId: null, showPricing: true, showReviews: true, showArea: true, showGallery: true, gallery: [], beforeAfter: [], faq: c.faq, generatedAt: null, focus: f };
}

/** Saved settings over the defaults. Empty strings fall back too, so clearing a field restores the default. */
export function siteOf(b: Business): Site {
  const d = defaultSite(b);
  const s = (b.site ?? {}) as SiteConfig;
  const pick = <K extends keyof SiteConfig>(k: K) => (s[k] === undefined || s[k] === "" ? undefined : s[k]);
  return {
    ...d,
    ...Object.fromEntries(Object.entries({ published: pick("published"), headline: pick("headline"), subhead: pick("subhead"), about: pick("about"), brandColor: pick("brandColor"), showPricing: pick("showPricing"), showReviews: pick("showReviews"), showArea: pick("showArea"), showGallery: pick("showGallery") }).filter(([, v]) => v !== undefined)),
    logoUrl: s.logoUrl ?? null,
    ga4Id: s.ga4Id ?? null,
    metaPixelId: s.metaPixelId ?? null,
    heroImageUrl: s.heroImageUrl ?? null,
    gallery: s.gallery ?? [],
    beforeAfter: s.beforeAfter ?? [],
    faq: s.faq?.length ? s.faq : d.faq,
    generatedAt: s.generatedAt ?? null,
  } as Site;
}

/** Ask the AI for fresh, specific copy from the business's real services and area. Falls back to the template. */
export async function generateSite(deps: Deps, b: Business): Promise<Site> {
  const base = defaultSite(b);
  if (!deps.ai) return base;
  const ic = industryCopy(b, base.focus);
  const ind = industryOf(b.industry);
  const tiers = ["small", "medium", "large", "giant"] as const;
  const svc = await deps.db.select({ name: services.name, careType: services.careType, frequency: services.frequency, price: services.price, description: services.description }).from(services)
    .where(and(eq(services.businessId, b.id), eq(services.active, true), eq(services.bookableOnline, true))).orderBy(asc(services.sort)).limit(30);
  const res = await deps.ai.create({
    speed: "fast",
    max_tokens: 1500,
    system: [
      `You write the website for ${industryOf(b.industry).aiBusiness}, a small local business. Plain, warm, specific, no hype.`,
      ...(ic ? ["Use only the facts in the data.", ...ic.aiRules] : [
        "Use only the facts in the data. Never invent years in business, certifications, insurance, awards, customer counts, guarantees, deodorizing, sanitizing or extra services.",
        "Prices in the data are already per visit, in US dollars. Don't ask customers to pick a dog size; yard pricing depends only on how many dogs and how often.",
        "Customers choose what happens to the waste (bagged in their trash bin or taken away), so never promise one or the other.",
      ]),
      "Headline: under 10 words. Subhead: one or two sentences. About: 2–3 sentences. FAQ: 4–6 real questions a new customer asks, short honest answers.",
      'Reply with JSON only: {"headline":"","subhead":"","about":"","faq":[{"q":"","a":""}]}',
    ].join("\n"),
    messages: [{ role: "user", content: JSON.stringify({
      name: b.name, kind: b.kind, offers: b.careTypes, city: b.city, region: b.region, description: b.description, focus: base.focus,
      services: svc.map((s) => s.careType === "event"
        ? { name: s.name, examplePrice: `$${(s.price.medium / 100).toFixed(2)}`, description: s.description }
        : s.careType === "rental"
        ? { name: s.name, pricePerDay: `$${(s.price.medium / 100).toFixed(2)}`, description: s.description }
        : ic
        ? { name: s.name, frequency: s.frequency, pricePerVisitBy: Object.fromEntries(tiers.map((k) => [ind.sizes[k], `$${(s.price[k] / 100).toFixed(2)}`])), description: s.description }
        : s.careType === "scoop"
        ? { name: s.name, frequency: s.frequency, pricePerVisitByDogs: Object.fromEntries([1, 2, 3, 4].map((n) => [`${n} dog${n > 1 ? "s" : ""}`, `$${(scoopVisitPrice(s.price, n) / 100).toFixed(2)}`])), description: s.description }
        : { name: s.name, careType: s.careType, priceBySize: Object.fromEntries(Object.entries(s.price).map(([k, v]) => [k, `$${(v / 100).toFixed(2)}`])), description: s.description }),
      alwaysTrue: ic ? ic.alwaysTrue : base.focus === "scoop"
        ? ["Customers check their ZIP and sign up online in a few minutes", "A text when the tech is on the way and when the yard is done", "A photo of the closed gate after each visit", "Pause or cancel anytime, no contract", "Customers tell us their gate code, which areas to clean, and whether dogs are out"]
        : ["Online booking with real prices and times", "Text reminders before visits", "Easy rescheduling online"],
    }) }],
  });
  const text = res.content.filter((x) => x.type === "text").map((x) => (x as { text: string }).text).join("");
  try {
    const j = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as { headline?: string; subhead?: string; about?: string; faq?: Faq[] };
    const clean = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
    const faq = Array.isArray(j.faq) ? j.faq.filter((x) => clean(x?.q, 200) && clean(x?.a, 800)).slice(0, 8).map((x) => ({ q: x.q.trim(), a: x.a.trim() })) : [];
    const next: SiteConfig = { ...(b.site ?? {}), headline: clean(j.headline, 120) ?? base.headline, subhead: clean(j.subhead, 400) ?? base.subhead, about: clean(j.about, 1200) ?? base.about, faq: faq.length ? faq : base.faq, generatedAt: new Date().toISOString() };
    const [row] = await deps.db.update(businesses).set({ site: next }).where(eq(businesses.id, b.id)).returning();
    return siteOf(row!);
  } catch {
    return base;
  }
}
