import {
  ArrowRight, BadgeDollarSign, BarChart3, BedDouble, Bell, Bot, Building2, CalendarCheck, CalendarDays, Check, ChevronDown, Clock, CreditCard, FileSignature,
  Gift, Globe, Inbox, Link2, ListChecks, Map, MessageSquare, PawPrint, Plug, Repeat, Route, Scissors, ShieldCheck, Shovel, Smartphone, Star, Sun, Syringe, Truck, Upload, Users,
} from "lucide-react";

const APP = (process.env.NEXT_PUBLIC_APP_URL ?? "https://web-production-12510921.up.railway.app").replace(/\/$/, "");
const TRIAL = `${APP}/login`;

function Logo({ invert = false }: { invert?: boolean }) {
  return (
    <a href="#top" className="flex items-center gap-2.5" aria-label="Furwell home">
      <span className={`grid size-9 place-items-center rounded-xl ${invert ? "bg-white text-ink" : "bg-ink text-white"}`}><PawPrint size={19} /></span>
      <span className={`font-display text-xl font-extrabold tracking-tight ${invert ? "text-white" : "text-ink"}`}>Furwell</span>
    </a>
  );
}

function Cta({ href = TRIAL, children, variant = "dark", className = "" }: { href?: string; children: React.ReactNode; variant?: "dark" | "light" | "outline" | "ghost"; className?: string }) {
  const v = variant === "dark" ? "bg-ink text-white hover:bg-black" : variant === "light" ? "bg-white text-ink hover:bg-tint" : variant === "ghost" ? "border border-white/30 text-white hover:bg-white/10" : "border border-line bg-white text-ink hover:bg-tint";
  return <a href={href} className={`inline-flex h-12 items-center justify-center gap-2 rounded-full px-6 text-[15px] font-semibold transition ${v} ${className}`}>{children}</a>;
}

function Shot({ src, alt, className = "" }: { src: string; alt: string; className?: string }) {
  return (
    <div className={`overflow-hidden rounded-2xl bg-white shadow-[0_1px_2px_rgba(0,0,0,.08),0_10px_28px_-12px_rgba(0,0,0,.22)] ${className}`}>
      <div className="flex h-8 items-center gap-1.5 border-b border-line bg-canvas px-3"><span className="size-2.5 rounded-full bg-[#e5e5e5]" /><span className="size-2.5 rounded-full bg-[#e5e5e5]" /><span className="size-2.5 rounded-full bg-[#e5e5e5]" /></div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={alt} className="block w-full" loading="lazy" />
    </div>
  );
}

const H2 = ({ children, light = false }: { children: React.ReactNode; light?: boolean }) => <h2 className={`font-display text-4xl font-extrabold leading-[1.05] tracking-[-0.03em] sm:text-5xl ${light ? "text-white" : "text-ink"}`}>{children}</h2>;

/* -------------------------------------------------------------------------------------------------------------- */

const NAV = [["Who it's for", "#who"], ["Features", "#features"], ["AI assistant", "#ai"], ["Pricing", "#pricing"], ["FAQ", "#faq"]];

function Nav() {
  return (
    <header className="sticky top-0 z-40 border-b border-line/70 bg-white/85 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-5 sm:px-8">
        <Logo />
        <nav className="hidden items-center gap-8 text-[15px] font-medium text-muted md:flex">{NAV.map(([l, h]) => <a key={h} href={h} className="hover:text-ink">{l}</a>)}</nav>
        <div className="hidden items-center gap-3 md:flex">
          <a href={`${APP}/login`} className="text-[15px] font-medium text-muted hover:text-ink">Sign in</a>
          <Cta className="h-10 px-5">Start free trial</Cta>
        </div>
        <details className="relative md:hidden">
          <summary className="grid size-10 cursor-pointer place-items-center rounded-full border border-line" aria-label="Menu"><ChevronDown size={18} /></summary>
          <div className="absolute right-0 mt-2 w-56 rounded-2xl border border-line bg-white p-2 shadow-xl">
            {NAV.map(([l, h]) => <a key={h} href={h} className="block rounded-xl px-3 py-2.5 hover:bg-tint">{l}</a>)}
            <a href={`${APP}/login`} className="block rounded-xl px-3 py-2.5 hover:bg-tint">Sign in</a>
            <a href={TRIAL} className="mt-1 block rounded-xl bg-ink px-3 py-2.5 text-center font-semibold text-white">Start free trial</a>
          </div>
        </details>
      </div>
    </header>
  );
}

function Hero() {
  return (
    <section id="top" className="relative overflow-hidden bg-canvas">
      <div className="mx-auto max-w-7xl px-5 pb-20 pt-16 sm:px-8 sm:pt-24">
        <div className="mx-auto max-w-4xl text-center">
          <h1 className="font-display text-5xl font-extrabold leading-[0.98] tracking-[-0.04em] sm:text-7xl lg:text-[88px]">Your front desk,<br />on autopilot.</h1>
          <p className="mx-auto mt-6 max-w-2xl text-lg leading-relaxed text-muted sm:text-xl">Booking, scheduling, routes, texting, boarding care and payments for grooming salons, mobile vans, boarding, daycare and pooper scoopers, with an AI assistant that handles the busywork. Set up in an afternoon.</p>
          <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Cta>Start your free trial <ArrowRight size={17} /></Cta>
            <Cta href="#film" variant="outline">Watch the 40-second demo</Cta>
          </div>
          <p className="mt-4 text-sm text-muted">14 days free with every feature · Plans from $49 · Bring your client list</p>
        </div>
        <div id="film" className="mx-auto mt-14 max-w-6xl scroll-mt-24">
          <div className="overflow-hidden rounded-[22px] border border-line bg-white shadow-[0_40px_100px_-30px_rgba(0,0,0,.35)]">
            <div className="flex h-9 items-center gap-1.5 border-b border-line bg-canvas px-4"><span className="size-3 rounded-full bg-[#e5e5e5]" /><span className="size-3 rounded-full bg-[#e5e5e5]" /><span className="size-3 rounded-full bg-[#e5e5e5]" /><span className="ml-4 hidden rounded-md bg-white px-3 py-0.5 text-xs text-muted sm:block">app.furwell.com</span></div>
            <video className="block aspect-video w-full bg-canvas" src="/video/furwell-hero.mp4" poster="/video/furwell-hero-poster.jpg" autoPlay muted loop playsInline preload="metadata" aria-label="Furwell product demo: texts arrive, the assistant fills tomorrow's gaps, the owner approves, routes optimize, and reports update." />
          </div>
        </div>
      </div>
    </section>
  );
}

const WHO = [
  { icon: Scissors, t: "Grooming salons", d: "Per-groomer calendars, size-based pricing and durations, deposits and no-show fees, report cards with photos.", c: "text-maya" },
  { icon: Truck, t: "Mobile grooming", d: "Service areas by ZIP and day, travel-aware booking, optimized van routes and “on my way” texts.", c: "text-jordan" },
  { icon: BedDouble, t: "Boarding", d: "Kennel and suite availability, feeding and medication schedules, missed-dose alerts, daily photo updates.", c: "text-priya" },
  { icon: Sun, t: "Daycare", d: "Daily capacity, packages and memberships, quick check-in, vaccine checks before drop-off.", c: "text-success" },
  { icon: Shovel, t: "Pooper scoopers", d: "Recurring yard plans, per-dog pricing, auto-assigned technicians, routes and proof-of-service photos.", c: "text-maya" },
  { icon: Building2, t: "Multi-location", d: "Run several locations from one login, with roles for owners, managers, front desk and groomers.", c: "text-jordan" },
];

function Who() {
  return (
    <section id="who" className="scroll-mt-20 py-24">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <div className="max-w-3xl"><H2>Built for the way your business actually runs.</H2></div>
        <dl className="mt-12 grid border-t border-line lg:grid-cols-2 lg:gap-x-16">
          {WHO.map((w) => (
            <div key={w.t} className="grid grid-cols-[2.25rem_1fr] gap-x-4 border-b border-line py-7 sm:grid-cols-[2.25rem_14rem_1fr] lg:grid-cols-[2.25rem_11rem_1fr]">
              <w.icon className={`${w.c} mt-0.5`} size={24} aria-hidden />
              <dt className="font-display text-xl font-bold tracking-tight">{w.t}</dt>
              <dd className="col-start-2 mt-1 leading-relaxed text-muted sm:col-start-3 sm:mt-0">{w.d}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

function Ai() {
  const points = [
    { icon: MessageSquare, t: "Ask it or hand it the work", d: "“What does tomorrow look like?” “Fill Thursday’s gaps.” “Move Biscuit to Friday at 2 and text the owner.” It looks things up and does them in Furwell." },
    { icon: ShieldCheck, t: "You decide how much it does alone", d: "Suggest-only, act on routine work, or full autopilot. Texts to clients, refunds, promos and cancellations can always wait for a one-tap approval." },
    { icon: Sun, t: "Autopilot while you groom", d: "A morning plan that optimizes routes and fills gaps, hourly inbox replies, review replies, and a Monday report, each one switched on separately." },
    { icon: Plug, t: "Works with your other apps", d: "Connect Gmail, Google Calendar, Google Business Profile, Instagram and Facebook. Or run Furwell from Claude or ChatGPT with a secure token." },
  ];
  return (
    <section id="ai" className="scroll-mt-16 bg-ink py-24 text-white">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <div className="grid items-center gap-14 lg:grid-cols-[1fr_1.15fr]">
          <div>
            
            <H2 light>An AI that runs the busywork. Not one that just chats.</H2>
            <p className="mt-5 text-lg leading-relaxed text-white/70">It uses the same calendar, client files and rules your team does, and every action shows up in an activity log, so you always know what changed and why.</p>
            <div className="mt-10 grid gap-7 sm:grid-cols-2">
              {points.map((p) => (
                <div key={p.t}>
                  <p.icon size={22} className="text-white/80" />
                  <h3 className="mt-3 font-semibold">{p.t}</h3>
                  <p className="mt-1.5 text-[15px] leading-relaxed text-white/65">{p.d}</p>
                </div>
              ))}
            </div>
          </div>
          <div className="relative">
            <Shot src="/shots/02-assistant-chat.jpg" alt="Furwell Assistant filling tomorrow's schedule gaps, with two client texts waiting for approval" />
            <Shot src="/shots/04-autopilot.jpg" alt="Autonomy levels and autopilot jobs" className="absolute -bottom-10 -left-6 hidden w-[55%] sm:block" />
          </div>
        </div>
      </div>
    </section>
  );
}

const FEATURES = [
  { icon: CalendarDays, eyebrow: "Scheduling", t: "A calendar that knows each groomer, pet and room.", d: "Day and week views per staff member, size-based durations, double-booking protection and statuses from checked in to ready for pickup. Waitlisted clients get offered cancellations automatically, and replying YES books the spot.", img: "/shots/01-calendar.jpg", bullets: ["Per-groomer hours and time off", "Auto-assign by usual groomer, workload and drive time", "Waitlist with automatic offers"] },
  { icon: Globe, eyebrow: "Online booking", t: "Clients book in a minute, on any phone.", d: "Your own booking page, or a widget on your website, with real-time availability, size-based pricing, deposits, promo codes and gift cards. Mobile clients enter an address and only see times your van can make.", img: "/shots/14-booking-page.jpg", phone: "/shots/15-booking-mobile.jpg", bullets: ["Booking page and website widget", "Deposits, card on file, no-show fees", "Customer app with push updates"] },
  { icon: Route, eyebrow: "Routes", t: "Less driving, more grooming.", d: "Every van’s day on a map with drive times and stop order. Optimize a route in one tap, send “on my way” texts with an ETA, and stop booking appointments your van can’t reach in time.", img: "/shots/05-routes.jpg", bullets: ["Service areas by ZIP and weekday", "One-tap route optimization", "Proof-of-service photos"] },
  { icon: BedDouble, eyebrow: "Boarding & daycare", t: "Every bowl and every pill, accounted for.", d: "A kennel board for the next two weeks, daycare capacity, and a care board with each guest’s feeding and medication times. Staff tap Fed or Given; missed doses alert the team; owners get photo updates.", img: "/shots/06-boarding.jpg", bullets: ["Kennels, runs and suites", "Feeding and medication schedules", "Daily photo report cards"] },
  { icon: Inbox, eyebrow: "Two-way texting", t: "One inbox for every client conversation.", d: "Reminders, confirmations, review requests and rebooking nudges go out on their own. Replies land in a shared inbox, and the AI receptionist can answer and book while you work.", img: "/shots/07-inbox.jpg", bullets: ["Automated reminders and follow-ups", "Campaigns to client segments", "STOP/START handled automatically"] },
  { icon: BarChart3, eyebrow: "Reports & payroll", t: "Know your numbers without a spreadsheet.", d: "Revenue, rebooking rate, average ticket, retention and utilization at a glance. Commission and tip payroll, timesheets with overtime, CSV exports and a daily QuickBooks sync.", img: "/shots/09-reports.jpg", bullets: ["Commission, tips and timesheets", "Payroll and sales CSV", "Daily QuickBooks Online sync"] },
];

function Features() {
  return (
    <section id="features" className="scroll-mt-16 bg-canvas py-24">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <div className="mx-auto max-w-3xl text-center"><H2>Everything between “Can I book?” and “Thanks, see you in six weeks.”</H2></div>
        <div className="mt-20 space-y-28">
          {FEATURES.map((f, i) => (
            <div key={f.t} className="grid items-center gap-12 lg:grid-cols-2">
              <div className={i % 2 ? "lg:order-2" : ""}>
                <h3 className="font-display text-3xl font-extrabold leading-tight tracking-[-0.02em] sm:text-4xl">{f.t}</h3>
                <p className="mt-4 text-lg leading-relaxed text-muted">{f.d}</p>
                <ul className="mt-6 space-y-2.5">{f.bullets.map((b) => <li key={b} className="flex items-center gap-3"><span className="grid size-6 place-items-center rounded-full bg-ink text-white"><Check size={14} /></span>{b}</li>)}</ul>
              </div>
              <div className={`relative ${i % 2 ? "lg:order-1" : ""}`}>
                <Shot src={f.img} alt={`${f.eyebrow} in Furwell`} />
                {f.phone && (
                  <div className="absolute -bottom-8 -right-3 hidden w-[30%] overflow-hidden rounded-[28px] border-[6px] border-ink bg-white shadow-2xl sm:block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={f.phone} alt="Booking page on a phone" className="block w-full" loading="lazy" />
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

const INCLUDED = [
  [CreditCard, "Card payments, card terminal, card on file"], [BadgeDollarSign, "Deposits & no-show fees"], [Gift, "Gift cards & promo codes"], [Repeat, "Yard plans billed automatically"],
  [ListChecks, "Waitlist with auto-offers"], [Syringe, "Vaccine tracking & alerts"], [FileSignature, "Agreements & e-signatures"], [Star, "Review requests & replies"],
  [Bell, "Automated reminders"], [MessageSquare, "Two-way texting inbox"], [Clock, "Shifts, time off & time clock"], [Users, "Roles & permissions"],
  [Link2, "Booking widget for your site"], [Smartphone, "Customer & staff apps"], [Map, "Service areas & routing"], [Upload, "Client import from CSV"],
  [Globe, "Your own website with sign-up"], [Users, "Customer portal"],
] as const;

function Included() {
  return (
    <section className="py-24">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <div className="grid gap-12 lg:grid-cols-[0.9fr_1.6fr]">
          <div><H2>In every plan, from $49.</H2><p className="mt-5 text-lg text-muted">Reserve with Google listings are coming soon.</p></div>
          <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
            {INCLUDED.map(([Icon, label]) => <div key={label} className="flex items-center gap-3 border-b border-line pb-4"><Icon size={20} className="shrink-0" /><span className="font-medium">{label}</span></div>)}
          </div>
        </div>
      </div>
    </section>
  );
}

/** Mirrors apps/api/src/lib/plans.ts (the API is the source of truth; keep these in step). */
const PLANS = [
  { name: "Starter", price: 49, blurb: "For a one-person shop.", limits: "2 team members · 300 texts · 100 AI messages a month",
    items: ["Booking, calendar and routes", "Card payments and yard-plan billing", "Reminders and review requests", "Your website and customer portal", "AI assistant"] },
  { name: "Growth", price: 99, blurb: "For a growing team.", limits: "6 team members · 700 texts · 200 AI messages a month", popular: true,
    items: ["Everything in Starter", "AI receptionist for texts and chat", "Bring your own AI key for unlimited AI", "Your own number with missed-call text-back", "Instant lead replies, win-back and cross-sells", "Campaigns, memberships and packages", "QuickBooks, Gmail, Calendar and more", "Your own domain, payroll exports"] },
  { name: "Pro", price: 149, blurb: "For busy and multi-location businesses.", limits: "Unlimited team · 1,500 texts · 500 AI messages a month",
    items: ["Everything in Growth", "AI autopilot: morning plan, inbox, review replies, weekly report", "Let the AI handle routine changes on its own", "API and MCP access for other AI tools", "Up to 5 locations in one dashboard"] },
];

function Pricing() {
  return (
    <section id="pricing" className="scroll-mt-16 bg-canvas py-24">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <div className="max-w-3xl"><H2>Simple pricing. Start free for 14 days.</H2><p className="mt-5 text-lg text-muted">Every plan includes online booking, payments and your website. Card fees are Stripe&apos;s standard rate, taken from each payment.</p></div>
        <div className="mt-12 grid gap-5 lg:grid-cols-3">
          {PLANS.map((p) => (
            <div key={p.name} className={`flex flex-col rounded-3xl bg-white p-7 ${p.popular ? "ring-2 ring-ink" : "border border-line"}`}>
              <div className="flex items-center justify-between gap-3"><h3 className="font-display text-2xl font-bold">{p.name}</h3>{p.popular && <span className="rounded-full bg-ink px-3 py-1 text-xs font-semibold text-white">Most popular</span>}</div>
              <p className="mt-1 text-muted">{p.blurb}</p>
              <p className="mt-6"><span className="font-display text-5xl font-extrabold tracking-tight">${p.price}</span><span className="text-muted"> /month</span></p>
              <p className="mt-3 text-sm text-muted">{p.limits}</p>
              <ul className="mt-6 flex-1 space-y-3">{p.items.map((i) => <li key={i} className="flex gap-3"><Check size={18} className="mt-0.5 shrink-0" /><span>{i}</span></li>)}</ul>
              <Cta className="mt-8 w-full justify-center" variant={p.popular ? "dark" : "outline"}>Start free trial</Cta>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Switch() {
  const steps = [
    { n: "1", t: "Bring your clients", d: "Upload a CSV from your old software or spreadsheet. Clients, pets and contact details come with it." },
    { n: "2", t: "Set services and hours", d: "Start from a ready-made catalog for your business type, then adjust prices by pet size, durations and staff hours." },
    { n: "3", t: "Share your booking link", d: "Send the link, add the widget to your website, and let reminders and the assistant take it from there." },
  ];
  return (
    <section className="bg-canvas py-24">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <div className="max-w-3xl"><H2>Up and running this afternoon.</H2></div>
        <ol className="mt-12 grid gap-10 md:grid-cols-3 md:gap-8">
          {steps.map((s) => (
            <li key={s.n} className="border-t-2 border-ink pt-6">
              <span className="text-sm font-semibold text-muted">Step {s.n}</span>
              <h3 className="mt-2 font-display text-2xl font-bold">{s.t}</h3>
              <p className="mt-2 leading-relaxed text-muted">{s.d}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

const FAQ = [
  ["How long is the free trial?", "14 days with every Pro feature turned on. Set up your services, import clients and take real bookings during the trial, then pick a plan."],
  ["What happens if I go over my texts or AI messages?", "Nothing breaks. You'll get a heads-up at 80%. Buy a pack any time (500 texts for $29, 500 AI messages for $20; they never expire), upgrade, or let it ride: texts switch to email until the 1st and the receptionist hands texts to your team."],
  ["Can I use my own AI?", "On Growth and Pro, yes. Paste an API key from OpenAI, Anthropic or OpenRouter and your AI runs on it with no monthly limit; your provider bills you directly. A ChatGPT or Claude chat subscription can't be connected, because those companies only allow API keys."],
  ["What do card payments cost?", "Stripe's standard rate: 2.9% + 30¢ online, 2.7% + 5¢ in person, plus 0.25% for payouts to your bank. It's taken from each payment, with no extra Furwell fee."],
  ["Does it work for mobile grooming vans?", "Yes. You draw service areas by ZIP code and weekday, clients only see times your van can reach, and each van gets an optimized route with drive times and “on my way” texts."],
  ["Can I run grooming, boarding and daycare together?", "Yes. One business can offer any mix of grooming, boarding, daycare and pooper-scooper service, each with its own booking rules, all on one calendar."],
  ["What does the AI assistant actually do?", "It reads your schedule, clients, inbox and reports, and can book, reschedule, fill gaps, message clients, optimize routes and draft review replies. You choose whether it asks first, handles routine work alone, or runs on autopilot. Everything is logged."],
  ["Will it text my clients without asking me?", "Only if you allow it. In the default Suggest mode, every change waits for your approval, and you can keep client messages, refunds and cancellations approval-only at any level."],
  ["Can my clients pay online?", "Yes: deposits at booking, card on file, invoices by link, a card terminal at checkout, gift cards and tips. No-show and late-cancel fees follow the policy you set."],
  ["Can I bring my data from other software?", "Import your clients and pets from a CSV export. Your booking link works on day one, and you can add the booking widget to your existing website."],
];

function Faq() {
  return (
    <section id="faq" className="scroll-mt-16 py-24">
      <div className="mx-auto grid max-w-7xl gap-12 px-5 sm:px-8 lg:grid-cols-[0.8fr_1.4fr]">
        <div><H2>Questions, answered.</H2></div>
        <div className="divide-y divide-line border-y border-line">
          {FAQ.map(([q, a]) => (
            <details key={q} className="group py-5">
              <summary className="flex cursor-pointer items-center justify-between gap-6 text-lg font-semibold">{q}<ChevronDown className="shrink-0 transition group-open:rotate-180" size={20} /></summary>
              <p className="mt-3 max-w-2xl leading-relaxed text-muted">{a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

function FinalCta() {
  return (
    <section className="px-5 pb-24 sm:px-8">
      <div className="mx-auto max-w-7xl overflow-hidden rounded-[36px] bg-ink px-8 py-20 text-center text-white sm:px-16">
        <h2 className="mx-auto max-w-3xl font-display text-4xl font-extrabold leading-[1.02] tracking-[-0.03em] sm:text-6xl">Spend your day with the pets. Let Furwell run the desk.</h2>
        <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Cta variant="light">Start your free trial <ArrowRight size={17} /></Cta>
          <Cta href="#film" variant="ghost">Watch the demo</Cta>
        </div>
        <p className="mt-5 text-sm text-white/55">14 days free with every feature · Plans from $49</p>
      </div>
    </section>
  );
}

function Footer() {
  const cols = [
    ["Product", [["Features", "#features"], ["AI assistant", "#ai"], ["Online booking", "#features"], ["Routes", "#features"]]],
    ["For", [["Grooming salons", "#who"], ["Mobile grooming", "#who"], ["Boarding & daycare", "#who"], ["Pooper scoopers", "#who"]]],
    ["Company", [["FAQ", "#faq"], ["Sign in", `${APP}/login`], ["Start free trial", TRIAL]]],
  ] as const;
  return (
    <footer className="border-t border-line py-14">
      <div className="mx-auto grid max-w-7xl gap-10 px-5 sm:px-8 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div><Logo /><p className="mt-4 max-w-xs text-sm leading-relaxed text-muted">Software for grooming salons, mobile groomers, boarding, daycare and pooper-scooper businesses.</p></div>
        {cols.map(([h, links]) => (
          <div key={h}><p className="text-sm font-semibold">{h}</p><ul className="mt-3 space-y-2 text-sm text-muted">{links.map(([l, href]) => <li key={l}><a href={href} className="hover:text-ink">{l}</a></li>)}</ul></div>
        ))}
      </div>
      <p className="mx-auto mt-12 max-w-7xl px-5 text-xs text-muted sm:px-8">© {new Date().getFullYear()} Furwell. Screenshots show a demo business with made-up clients.</p>
    </footer>
  );
}

export default function Home() {
  return (
    <>
      <Nav />
      <main>
        <Hero />
        <Who />
        <Ai />
        <Features />
        <Included />
        <Pricing />
        <Switch />
        <Faq />
        <FinalCta />
      </main>
      <Footer />
    </>
  );
}
