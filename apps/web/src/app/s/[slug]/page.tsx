import { ArrowRight, Check, Clock, MapPin, Phone, Star } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FREQ_LABEL, money, scoopPrice, WEEKDAY_LONG } from "@/lib/format";
import { industryOf } from "@furwell/core";
import { ZipCheck } from "./zip-check";
import { Alerts } from "@/components/bakery-alerts";

const API = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000").replace(/\/$/, "");
const PER_MONTH: Record<string, number> = { weekly: 52 / 12, biweekly: 26 / 12, twice_weekly: 104 / 12, every_4_weeks: 13 / 12, monthly: 1 };

type SiteData = {
  site: { ga4Id: string | null; metaPixelId: string | null; headline: string; subhead: string; about: string; brandColor: string; logoUrl: string | null; heroImageUrl: string | null; showPricing: boolean; showReviews: boolean; showArea: boolean; faq: { q: string; a: string }[]; focus: string; showGallery?: boolean; gallery?: { url: string; caption?: string }[]; beforeAfter?: { before: string; after: string; caption?: string }[] };
  business: { slug: string; name: string; phone: string | null; email: string | null; city: string | null; region: string | null; address: string | null; ratingAvg: number | null; ratingCount: number; careTypes: string[]; industry?: string };
  services: { id: string; name: string; description: string; careType: string; frequency: string | null; price: Record<string, number>; isAddon: boolean; category?: string; photoUrl?: string | null }[];
  reviews: { rating: number; body: string }[];
  serviceArea: { name: string; weekdays: number[]; zips: string[] }[];
  hours: { weekday: number; open: number; close: number }[];
};

async function load(slug: string, preview: boolean): Promise<SiteData | null> {
  const res = await fetch(`${API}/public/sites/${encodeURIComponent(slug)}${preview ? "?preview=1" : ""}`, { next: { revalidate: preview ? 0 : 60 } }).catch(() => null);
  if (!res || !res.ok) return null;
  return res.json();
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const d = await load((await params).slug, false);
  if (!d) return { title: "Not found" };
  return { title: `${d.business.name}${d.business.city ? ` · ${d.business.city}` : ""}`, description: d.site.subhead, openGraph: { title: d.site.headline, description: d.site.subhead, ...(d.site.heroImageUrl ? { images: [d.site.heroImageUrl] } : {}) } };
}

type MenuItem = { id: string; name: string; description: string; category: string | null; price: number; photoUrl: string | null; isAddon: boolean; customQuote: boolean; contains: string | null };
type Drop = { id: string; name: string; description: string; state: "upcoming" | "open" | "closed"; opensAt: string; closesAt: string; pickupDate: string; items: { name: string; left: number | null }[] };

async function bakeryData(slug: string): Promise<{ menu: MenuItem[]; windows: { id: string; name: string; label: string; location: string }[]; drops: Drop[] }> {
  const get = (path: string) => fetch(`${API}/public/businesses/${encodeURIComponent(slug)}/${path}`, { next: { revalidate: 30 } }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const [m, d] = await Promise.all([get("menu"), get("drops")]);
  return { menu: (m?.items ?? []).filter((i: MenuItem) => !i.isAddon), windows: m?.windows ?? [], drops: (d?.drops ?? []).filter((x: Drop) => x.state !== "closed") };
}

function BakerySections({ slug, shop }: { slug: string; shop: NonNullable<Awaited<ReturnType<typeof bakeryData>>> }) {
  const cats = [...new Set(shop.menu.map((i) => i.category ?? "Menu"))];
  const when = (iso: string) => new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return (
    <>
      {shop.drops.map((dr) => (
        <section key={dr.id} className="bg-[var(--brand)] text-white">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-6">
            <div><p className="font-display text-2xl font-bold">{dr.name}</p><p className="text-white/85">{dr.state === "open" ? `Ordering now · closes ${when(dr.closesAt)}` : `Orders open ${when(dr.opensAt)}`} · {dr.items.length} item{dr.items.length === 1 ? "" : "s"}, limited</p></div>
            <a href={`/b/${slug}?drop=${dr.id}`} className="inline-flex h-11 items-center gap-2 rounded-full bg-white px-5 font-semibold text-ink">{dr.state === "open" ? "Order from this drop" : "See what's coming"} <ArrowRight size={16} /></a>
          </div>
        </section>
      ))}
      <section id="pricing" className="scroll-mt-20 bg-canvas py-20">
        <div className="mx-auto max-w-6xl px-5">
          <h2 className="font-display text-4xl font-extrabold tracking-[-0.03em]">The menu</h2>
          {shop.windows.length > 0 && <p className="mt-3 max-w-2xl text-muted">{shop.windows.map((w) => `${w.name}, ${w.label}`).join(" · ")}. Order ahead online and we&apos;ll have it boxed and ready.</p>}
          {cats.map((c) => (
            <div key={c} className="mt-10">
              <h3 className="font-display text-xl font-bold">{c}</h3>
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {shop.menu.filter((i) => (i.category ?? "Menu") === c).map((i) => (
                  <a key={i.id} href={i.customQuote ? `/s/${slug}/quote` : `/b/${slug}`} className="group overflow-hidden rounded-3xl bg-white transition hover:-translate-y-0.5 hover:shadow-lg">
                    {i.photoUrl ? <img src={i.photoUrl} alt="" className="aspect-[4/3] w-full object-cover" /> : <div className="aspect-[4/3] w-full bg-[color-mix(in_srgb,var(--brand)_12%,white)]" />}
                    <div className="p-5">
                      <div className="flex items-baseline justify-between gap-3"><p className="font-semibold">{i.name}</p><p className="whitespace-nowrap text-lg font-semibold">{i.customQuote ? <span className="text-sm font-medium text-muted">Custom quote</span> : <><span className="text-xs font-normal text-muted">from </span>{money(i.price)}</>}</p></div>
                      <p className="mt-1 text-sm text-muted">{i.description}</p>
                      {i.contains && <p className="mt-2 text-xs font-medium text-muted">{i.contains}</p>}
                    </div>
                  </a>
                ))}
              </div>
            </div>
          ))}
          <div className="mt-10 flex flex-wrap gap-3">
            <a href={`/b/${slug}`} className="inline-flex h-12 items-center gap-2 rounded-full bg-[var(--brand)] px-6 font-semibold text-white hover:brightness-95">Order now <ArrowRight size={17} /></a>
            <a href={`/s/${slug}/quote`} className="inline-flex h-12 items-center gap-2 rounded-full border border-line bg-white px-6 font-semibold">Custom cakes</a>
          </div>
          <div className="mt-10 max-w-xl"><Alerts slug={slug} compact /></div>
        </div>
      </section>
    </>
  );
}

const hhmm = (m: number) => `${((Math.floor(m / 60) + 11) % 12) + 1}${m % 60 ? `:${String(m % 60).padStart(2, "0")}` : ""}${m < 720 ? "am" : "pm"}`;

export default async function SitePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ preview?: string }> }) {
  const { slug } = await params;
  const preview = (await searchParams).preview === "1";
  const d = await load(slug, preview);
  if (!d) notFound();
  const { site, business: b } = d;
  const bakery = b.industry === "baking";
  const shop = bakery ? await bakeryData(slug) : null;
  const scoop = site.focus === "scoop";
  const event = site.focus === "event";
  const rental = site.focus === "rental";
  const decor = d.services.filter((s) => s.careType === "event" && !s.isAddon);
  const rentals = d.services.filter((s) => s.careType === "rental");
  const plans = d.services.filter((s) => s.careType === "scoop" && s.frequency && !s.isAddon);
  const others = d.services.filter((s) => s.careType !== "scoop" && !s.isAddon);
  const start = bakery ? `/b/${slug}` : scoop ? `/s/${slug}/start` : event ? `/s/${slug}/quote` : `/b/${slug}`;
  const cta = bakery ? "Order now" : scoop ? "Start service" : event ? "Request a quote" : site.focus === "rental" ? "Check your date" : "Book now";
  const from = bakery && shop?.menu.length ? Math.min(...shop.menu.filter((i) => !i.customQuote).map((i) => i.price)) : event && decor.length ? Math.min(...decor.map((s) => s.price.medium ?? Infinity)) : rental && rentals.length ? Math.min(...rentals.filter((s) => (s.category ?? "") === (rentals[0]!.category ?? "")).map((s) => s.price.medium ?? Infinity)) : scoop && plans.length ? Math.min(...plans.map((p) => scoopPrice(p.price, 1))) : others.length ? Math.min(...others.map((s) => s.price.small ?? Infinity)) : null;
  const dogsCols = [1, 2, 3, 4];
  // Other trades bring their own words (packages/core/src/industries.ts); pets keeps the copy below.
  const ind = industryOf(b.industry);
  const ic = event ? (ind.event ?? industryOf("balloons").event)!.site : rental ? (ind.rental ?? industryOf("rentals").rental)!.site : ind.key === "pets" ? null : scoop ? ind.route?.site : ind.appointment?.site;
  const rentalGroups = [...new Set(rentals.map((s) => s.category ?? "Rentals"))].map((c) => [c, rentals.filter((s) => (s.category ?? "Rentals") === c)] as const);
  const TIER = ["small", "medium", "large", "giant"] as const;
  const colLabel = (n: number) => (ic ? ind.sizes[TIER[n - 1]!].replace(/\s*\(.*\)$/, "") : `${n} dog${n > 1 ? "s" : ""}`);
  const colHint = (n: number) => (ic ? ind.sizes[TIER[n - 1]!].match(/\((.*)\)$/)?.[1] ?? null : null);
  const brand = { "--brand": site.brandColor } as React.CSSProperties;

  return (
    <div style={brand} className="min-h-dvh bg-white text-ink">
      {preview && <p className="bg-ink py-2 text-center text-xs text-white">Preview: this is how your site looks to customers.</p>}
      <header className="sticky top-0 z-30 border-b border-line/70 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-5">
          <a href="#top" className="flex min-w-0 items-center gap-2.5">
            { }
            {site.logoUrl ? <img src={site.logoUrl} alt="" className="size-9 rounded-lg object-cover" /> : <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[var(--brand)] font-display text-base font-extrabold text-white">{b.name.slice(0, 1)}</span>}
            <span className="truncate font-display text-lg font-extrabold tracking-tight">{b.name}</span>
          </a>
          <div className="flex items-center gap-2">
            {b.phone && <a href={`tel:${b.phone.replace(/[^\d+]/g, "")}`} className="hidden items-center gap-1.5 text-sm font-medium text-muted hover:text-ink sm:flex"><Phone size={15} /> {b.phone}</a>}
            <a href={start} className="inline-flex h-10 items-center rounded-full bg-[var(--brand)] px-5 text-sm font-semibold text-white hover:brightness-95">{cta}</a>
          </div>
        </div>
      </header>

      <main id="top">
        <section className="relative overflow-hidden">
          <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-12 px-5 pb-20 pt-14 lg:grid-cols-[1.1fr_1fr] lg:pt-20 [&>*]:min-w-0">
            <div>
              <h1 className="font-display text-5xl font-extrabold leading-[0.98] tracking-[-0.035em] sm:text-6xl">{site.headline}</h1>
              <p className="mt-5 max-w-xl text-lg leading-relaxed text-muted">{site.subhead}</p>
              {scoop ? <ZipCheck slug={slug} zones={d.serviceArea} what={ic ? ind.careTypes.scoop : undefined} /> : (
                <div className="mt-8 flex flex-wrap gap-3"><a href={start} className="inline-flex h-12 items-center gap-2 rounded-full bg-[var(--brand)] px-6 font-semibold text-white hover:brightness-95">{cta} <ArrowRight size={17} /></a>{b.phone && <a href={`tel:${b.phone.replace(/[^\d+]/g, "")}`} className="inline-flex h-12 items-center gap-2 rounded-full border border-line px-6 font-semibold">Call {b.phone}</a>}</div>
              )}
              <p className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
                {from !== null && Number.isFinite(from) && <span>{bakery ? "Treats from" : event ? "Bouquets from" : "From"} {money(from)}{scoop ? " a visit" : rental ? " a day" : ""}</span>}
                {bakery ? <a href={`/s/${slug}/quote`} className="underline">Request a custom cake</a> : event && <a href={`/b/${slug}`} className="underline">Book a set piece</a>}
                {scoop && <span>No contracts</span>}
                {b.ratingCount > 0 && b.ratingAvg && <span className="flex items-center gap-1"><Star size={14} className="fill-current" /> {b.ratingAvg.toFixed(1)} from {b.ratingCount} review{b.ratingCount === 1 ? "" : "s"}</span>}
              </p>
            </div>
            <div className="relative">
              {site.heroImageUrl ? (
                 
                <img src={site.heroImageUrl} alt="" width={1200} height={900} fetchPriority="high" decoding="async" className="aspect-[4/3] w-full rounded-[28px] object-cover" />
              ) : (
                <div className="aspect-[4/3] w-full rounded-[28px] bg-[color-mix(in_srgb,var(--brand)_10%,white)] p-8 sm:p-10">
                  <p className="font-display text-2xl font-bold tracking-tight">{event ? "How it works with us" : rental ? "Every rental includes" : scoop ? "What every visit includes" : "Why people book with us"}</p>
                  <ul className="mt-6 space-y-4">
                    {(ic ? ic.includes : scoop
                      ? ["A text when we're on the way", "Every area you choose, picked up", "Gate checked and closed, with a photo", "Pause or cancel anytime"]
                      : ["Real prices before you book", "Reminders by text so you don't forget", "Your pet's notes remembered every visit", "Easy rescheduling from your phone"]
                    ).map((x) => <li key={x} className="flex gap-3 text-lg"><span className="mt-1 grid size-6 shrink-0 place-items-center rounded-full bg-[var(--brand)] text-white"><Check size={14} /></span>{x}</li>)}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </section>

        {bakery && shop && <BakerySections slug={slug} shop={shop} />}

        {event && !bakery && decor.length > 0 && (
          <section id="pricing" className="scroll-mt-20 bg-canvas py-20">
            <div className="mx-auto max-w-6xl px-5">
              <h2 className="font-display text-4xl font-extrabold tracking-[-0.03em]">Starting prices</h2>
              <p className="mt-3 max-w-2xl text-muted">Every event is different. These are where most of our work starts; your quote is built around your date, colors and space.</p>
              <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {decor.map((s) => (
                  <a key={s.id} href={start} className="group overflow-hidden rounded-3xl bg-white transition hover:-translate-y-0.5 hover:shadow-lg">
                    {s.photoUrl ? <img src={s.photoUrl} alt="" className="aspect-[4/3] w-full object-cover" /> : <div className="aspect-[4/3] w-full bg-[color-mix(in_srgb,var(--brand)_12%,white)]" />}
                    <div className="p-5">
                      <div className="flex items-baseline justify-between gap-3"><p className="font-semibold">{s.name}</p><p className="whitespace-nowrap text-lg font-semibold"><span className="text-xs font-normal text-muted">from </span>{money(s.price.medium!)}</p></div>
                      <p className="mt-1 text-sm text-muted">{s.description}</p>
                    </div>
                  </a>
                ))}
              </div>
              {rentals.length > 0 && <p className="mt-8 text-muted">Renting a backdrop, marquee number or shimmer wall? <a href={`/b/${slug}?rentals=1`} className="font-semibold text-ink underline">See rentals</a>.</p>}
              <a href={start} className="mt-10 inline-flex h-12 items-center gap-2 rounded-full bg-[var(--brand)] px-6 font-semibold text-white hover:brightness-95">Request a quote <ArrowRight size={17} /></a>
            </div>
          </section>
        )}

        {rental && rentals.length > 0 && (
          <section id="pricing" className="scroll-mt-20 bg-canvas py-20">
            <div className="mx-auto max-w-6xl px-5">
              <h2 className="font-display text-4xl font-extrabold tracking-[-0.03em]">What you can rent</h2>
              <p className="mt-3 max-w-2xl text-muted">Prices are per day. Delivery, setup and pickup are added at checkout based on your address.</p>
              {rentalGroups.map(([cat, list]) => (
                <div key={cat} className="mt-10">
                  <h3 className="font-display text-xl font-bold">{cat}</h3>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {list.map((s) => (
                      <a key={s.id} href={start} className="group overflow-hidden rounded-3xl bg-white transition hover:-translate-y-0.5 hover:shadow-lg">
                        {s.photoUrl ? <img src={s.photoUrl} alt="" className="aspect-[4/3] w-full object-cover" /> : <div className="aspect-[4/3] w-full bg-[color-mix(in_srgb,var(--brand)_12%,white)]" />}
                        <div className="p-5">
                          <div className="flex items-baseline justify-between gap-3"><p className="font-semibold">{s.name}</p><p className="whitespace-nowrap text-lg font-semibold">{money(s.price.medium!)}<span className="text-xs font-normal text-muted">/day</span></p></div>
                          <p className="mt-1 text-sm text-muted">{s.description}</p>
                        </div>
                      </a>
                    ))}
                  </div>
                </div>
              ))}
              <a href={start} className="mt-10 inline-flex h-12 items-center gap-2 rounded-full bg-[var(--brand)] px-6 font-semibold text-white hover:brightness-95">Check your date <ArrowRight size={17} /></a>
            </div>
          </section>
        )}

        {scoop && site.showPricing && plans.length > 0 && (
          <section id="pricing" className="scroll-mt-20 bg-canvas py-20">
            <div className="mx-auto max-w-6xl px-5">
              <h2 className="font-display text-4xl font-extrabold tracking-[-0.03em]">Simple pricing</h2>
              <p className="mt-3 max-w-2xl text-muted">{ind.route && ic ? ind.route.pricingNote : "Price per visit, by how often we come and how many dogs you have. Monthly totals are estimates."}</p>
              <div className="mt-10 overflow-x-auto rounded-3xl bg-white">
                <table className="w-full min-w-[560px] text-left">
                  <thead><tr className="border-b border-line text-sm text-muted"><th className="px-6 py-4 font-medium">Plan</th>{dogsCols.map((n) => <th key={n} className="px-6 py-4 font-medium">{colLabel(n)}{colHint(n) && <span className="block text-xs font-normal">{colHint(n)}</span>}</th>)}</tr></thead>
                  <tbody>
                    {plans.map((p) => (
                      <tr key={p.id} className="border-b border-line last:border-0">
                        <td className="px-6 py-5"><p className="font-semibold">{p.name}</p><p className="text-sm text-muted">{FREQ_LABEL[p.frequency!] ?? p.frequency}</p></td>
                        {dogsCols.map((n) => <td key={n} className="px-6 py-5"><p className="text-lg font-semibold">{money(scoopPrice(p.price, n))}</p>{PER_MONTH[p.frequency!] && <p className="text-xs text-muted">≈ {money(Math.round(scoopPrice(p.price, n) * PER_MONTH[p.frequency!]!))}/mo</p>}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <a href={start} className="mt-8 inline-flex h-12 items-center gap-2 rounded-full bg-[var(--brand)] px-6 font-semibold text-white hover:brightness-95">Pick a plan <ArrowRight size={17} /></a>
            </div>
          </section>
        )}

        {!scoop && others.length > 0 && (
          <section id="services" className="scroll-mt-20 bg-canvas py-20">
            <div className="mx-auto max-w-6xl px-5">
              <h2 className="font-display text-4xl font-extrabold tracking-[-0.03em]">Services</h2>
              <ul className="mt-10 divide-y divide-line rounded-3xl bg-white">
                {others.slice(0, 12).map((s) => (
                  <li key={s.id} className="flex flex-wrap items-baseline justify-between gap-3 px-6 py-5">
                    <div className="min-w-0"><p className="font-semibold">{s.name}</p>{s.description && <p className="mt-1 max-w-xl text-sm text-muted">{s.description}</p>}</div>
                    <p className="font-semibold">from {money(Math.min(...Object.values(s.price)))}</p>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}

        <section className="py-20">
          <div className="mx-auto max-w-6xl px-5">
            <h2 className="font-display text-4xl font-extrabold tracking-[-0.03em]">How it works</h2>
            <ol className="mt-10 grid gap-10 md:grid-cols-3">
              {(ic ? ic.how : scoop
                ? [["Check your ZIP", "Make sure we come to your street, and see the price for your dogs right away."], ["Tell us about the yard", "Gate code, where the gate is, and which areas to clean. Takes a minute."], ["We take it from here", "Your first visit is booked on our next day in your area. You'll get a text when we're on the way."]]
                : [["Pick a service", "See prices for your pet's size before you choose."], ["Choose a time", "Real availability. No phone tag."], ["Get reminders", "We'll text before the visit and when your pet is ready."]]
              ).map(([t, x], i) => (
                <li key={t} className="border-t-2 border-[var(--brand)] pt-6">
                  <span className="text-sm font-semibold text-muted">Step {i + 1}</span>
                  <h3 className="mt-2 font-display text-2xl font-bold">{t}</h3>
                  <p className="mt-2 leading-relaxed text-muted">{x}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {site.showArea && d.serviceArea.length > 0 && (
          <section id="area" className="scroll-mt-20 bg-canvas py-20">
            <div className="mx-auto grid max-w-6xl gap-10 px-5 lg:grid-cols-[0.8fr_1.4fr]">
              <div><h2 className="font-display text-4xl font-extrabold tracking-[-0.03em]">Where we go</h2><p className="mt-3 text-muted">We visit each area on set days, so routes stay tight and visits stay on time.</p></div>
              <ul className="divide-y divide-line rounded-3xl bg-white">
                {d.serviceArea.map((z) => (
                  <li key={z.name} className="flex flex-wrap items-start gap-x-6 gap-y-1 px-6 py-5">
                    <p className="flex w-48 items-center gap-2 font-semibold"><MapPin size={16} className="text-[var(--brand)]" /> {z.name}</p>
                    <div className="min-w-0 flex-1 text-sm text-muted">
                      {z.weekdays.length > 0 && <p>{z.weekdays.map((w) => WEEKDAY_LONG[w]).join(", ")}</p>}
                      {z.zips.length > 0 && <p className="mt-0.5">ZIPs {z.zips.join(", ")}</p>}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}

        {site.showGallery !== false && ((site.beforeAfter?.length ?? 0) > 0 || (site.gallery?.length ?? 0) > 0) && (
          <section className="py-20">
            <div className="mx-auto max-w-6xl px-5">
              <h2 className="font-display text-4xl font-extrabold tracking-[-0.03em]">{ic ? ic.galleryTitle : scoop ? "Yards we keep clean" : "Our work"}</h2>
              {(site.beforeAfter?.length ?? 0) > 0 && (
                <div className="mt-10 grid gap-6 md:grid-cols-2">
                  {site.beforeAfter!.map((p) => (
                    <figure key={p.after}>
                      <div className="grid grid-cols-2 gap-2">
                        {([["Before", p.before], ["After", p.after]] as const).map(([label, src]) => (
                          <div key={label} className="relative">
                            { }
                            <img src={src} alt={`${label}${p.caption ? `: ${p.caption}` : ""}`} width={600} height={600} loading="lazy" decoding="async" className="aspect-square w-full rounded-2xl object-cover" />
                            <span className="absolute left-3 top-3 rounded-full bg-white/90 px-2.5 py-1 text-xs font-semibold text-ink">{label}</span>
                          </div>
                        ))}
                      </div>
                      {p.caption && <figcaption className="mt-2 text-sm text-muted">{p.caption}</figcaption>}
                    </figure>
                  ))}
                </div>
              )}
              {(site.gallery?.length ?? 0) > 0 && (
                <div className={`mt-10 grid grid-cols-2 gap-3 ${site.gallery!.length === 4 ? "md:grid-cols-4" : site.gallery!.length > 2 ? "md:grid-cols-3" : ""}`}>
                  {site.gallery!.map((p) => (
                    <img key={p.url} src={p.url} alt={p.caption ?? ""} width={600} height={450} loading="lazy" decoding="async" className="aspect-[4/3] w-full rounded-2xl object-cover" />
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {site.showReviews && d.reviews.length > 0 && (
          <section className="py-20">
            <div className="mx-auto max-w-6xl px-5">
              <h2 className="font-display text-4xl font-extrabold tracking-[-0.03em]">What neighbors say</h2>
              <div className="mt-10 columns-1 gap-6 md:columns-2 lg:columns-3">
                {d.reviews.map((r, i) => (
                  <figure key={i} className="mb-6 break-inside-avoid border-l-0 pb-2">
                    <p className="flex gap-0.5 text-[var(--brand)]">{Array.from({ length: r.rating }, (_, k) => <Star key={k} size={16} className="fill-current" />)}</p>
                    <blockquote className="mt-3 text-lg leading-relaxed">“{r.body}”</blockquote>
                  </figure>
                ))}
              </div>
            </div>
          </section>
        )}

        <section className="bg-canvas py-20">
          <div className="mx-auto grid max-w-6xl gap-12 px-5 lg:grid-cols-[0.8fr_1.4fr]">
            <div>
              <h2 className="font-display text-4xl font-extrabold tracking-[-0.03em]">About {b.name}</h2>
              <p className="mt-4 leading-relaxed text-muted">{site.about}</p>
              {d.hours.length > 0 && (
                <div className="mt-8 text-sm"><p className="flex items-center gap-2 font-semibold"><Clock size={15} /> Hours</p>
                  <ul className="mt-2 space-y-1 text-muted">{d.hours.map((h) => <li key={h.weekday} className="flex justify-between gap-6 sm:w-64"><span>{WEEKDAY_LONG[h.weekday]}</span><span>{hhmm(h.open)}–{hhmm(h.close)}</span></li>)}</ul>
                </div>
              )}
            </div>
            <div className="divide-y divide-line border-y border-line">
              {site.faq.map((f) => (
                <details key={f.q} className="group py-5">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-6 text-lg font-semibold">{f.q}<span className="text-muted transition group-open:rotate-45">+</span></summary>
                  <p className="mt-3 max-w-2xl leading-relaxed text-muted">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="px-5 py-20">
          <div className="mx-auto max-w-6xl rounded-[32px] bg-[var(--brand)] px-8 py-16 text-center text-white">
            <h2 className="mx-auto max-w-2xl font-display text-4xl font-extrabold leading-tight tracking-[-0.03em] sm:text-5xl">{ic ? ic.ctaTitle : scoop ? "Get your yard back this week." : `Book with ${b.name} today.`}</h2>
            <a href={start} className="mt-8 inline-flex h-12 items-center gap-2 rounded-full bg-white px-7 font-semibold text-ink hover:bg-tint">{cta} <ArrowRight size={17} /></a>
          </div>
        </section>
      </main>

      <footer className="border-t border-line py-10 text-sm text-muted">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5">
          <p>© {new Date().getFullYear()} {b.name}{b.city ? ` · ${b.city}${b.region ? `, ${b.region}` : ""}` : ""}{b.address ? ` · ${b.address}` : ""}</p>
          <p className="flex flex-wrap gap-4"><a href={`/account/${b.slug}`} className="hover:text-ink">My account</a>{b.phone && <a href={`tel:${b.phone.replace(/[^\d+]/g, "")}`} className="hover:text-ink">{b.phone}</a>}{b.email && <a href={`mailto:${b.email}`} className="hover:text-ink">{b.email}</a>}<a href="https://site-production-7aaf32e3.up.railway.app" className="hover:text-ink">Powered by Furwell</a></p>
        </div>
      </footer>
    </div>
  );
}
