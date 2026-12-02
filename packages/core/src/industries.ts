/**
 * Industries: one engine, several trades. Furwell's four service types are really four ways of working:
 *   grooming → a timed appointment (in a shop or at the customer's place)
 *   boarding → a multi-night stay       daycare → a day visit
 *   scoop    → recurring visits on a route (same day each week, no time slot)
 * Each industry renames them, brings its own starter services and size tiers, asks its own sign-up questions, and
 * supplies the website copy and AI instructions. Pets is the original and keeps its own copy in the apps; the
 * others are fully described here, so adding a trade is mostly adding an entry.
 *
 * Size tiers: every service is priced in four tiers (small, medium, large, giant). Pets: pet size, or for yard plans
 * 1–4 dogs. Other trades: lawn size, pool size, home size, vehicle size. Recurring plans store the chosen tier as
 * 1–4 (the "dogCount" column), so route pricing works the same everywhere.
 */
import type { CareType } from "./pricing.ts";

export type IndustryKey = "pets" | "lawn" | "pools" | "cleaning" | "detailing";
export type Tier = "small" | "medium" | "large" | "giant";
type Kind = "salon" | "mobile" | "facility" | "hybrid" | "scooper";
type Freq = "once" | "weekly" | "biweekly" | "twice_weekly" | "every_4_weeks" | "monthly";

export interface StarterService {
  name: string;
  category: string;
  description: string;
  duration: Record<Tier, number>;
  price: Record<Tier, number>;
  bufferMin: number;
  frequency?: Freq;
  isAddon?: boolean;
}

export interface Question {
  key: string;
  label: string;
  /** choice: pick one; multi: pick any; text: free text. */
  type: "choice" | "multi" | "text";
  options?: { value: string; label: string }[];
  placeholder?: string;
}

export interface SiteCopy {
  color: string;
  headline: (city: string) => string;
  subhead: (name: string) => string;
  about: (name: string) => string;
  faq: { q: string; a: string }[];
  /** What every visit includes (hero card) and the three "how it works" steps. */
  includes: string[];
  how: [string, string][];
  galleryTitle: string;
  ctaTitle: string;
  /** Facts true for every business on Furwell of this kind; the AI writer may use only these and the business's data. */
  alwaysTrue: string[];
  /** Extra rules for the AI website writer. */
  aiRules: string[];
}

export interface Industry {
  key: IndustryKey;
  /** Picker label and one line for onboarding. */
  name: string;
  blurb: string;
  terms: {
    /** What's being serviced, when it's a separate thing per visit (pets, vehicles). null: the place itself (a lawn). */
    subject: string | null;
    subjects: string | null;
    /** The person doing the work. */
    tech: string;
    techs: string;
    /** The place on a route plan (yard, lawn, pool, home). */
    place: string;
    /** "Your lawn is done" style title for the visit-complete message. */
    doneTitle: string;
  };
  kinds: { kind: Kind; label: string; description: string; careTypes: CareType[] }[];
  careTypes: Partial<Record<CareType, string>>;
  sizes: { label: string; question: string } & Record<Tier, string>;
  starter: Partial<Record<CareType, StarterService[]>>;
  /** Recurring route plans (the scoop engine): sign-up wizard and site copy. */
  route?: { unitStep: string; intakeTitle: string; intake: Question[]; pricingNote: string; site: SiteCopy };
  /** Appointment trades (the grooming engine). */
  appointment?: {
    subject: { speciesLabel: string; species: { value: string; label: string }[]; breedLabel: string; askWeight: boolean; vaccines: boolean };
    site: SiteCopy;
  };
  /** One line for AI prompts: "a lawn care company". */
  aiBusiness: string;
}

const t = (s: number, m: number, l: number, g: number): Record<Tier, number> => ({ small: s, medium: m, large: l, giant: g });

const ROUTE_TRUE = [
  "Customers check their ZIP and sign up online in a few minutes",
  "A text when the tech is on the way and when the visit is done",
  "A photo after each visit",
  "Pause or cancel anytime, no contract",
  "Customers tell us their gate code and access notes when they sign up",
  "Charged automatically after each visit or monthly, with a receipt",
];
const NO_INVENT = "Never invent years in business, licenses, insurance, certifications, awards, customer counts, guarantees, products or extra services.";

export const INDUSTRIES: Record<IndustryKey, Industry> = {
  pets: {
    key: "pets", name: "Pet care", blurb: "Grooming, boarding, daycare and pooper-scooping.",
    terms: { subject: "pet", subjects: "pets", tech: "groomer", techs: "team", place: "yard", doneTitle: "Your yard is clean" },
    kinds: [
      { kind: "salon", label: "Grooming salon", description: "Clients bring pets to you.", careTypes: ["grooming"] },
      { kind: "mobile", label: "Mobile groomer", description: "You go to the client.", careTypes: ["grooming"] },
      { kind: "facility", label: "Boarding & daycare", description: "Overnight stays and day care.", careTypes: ["boarding", "daycare"] },
      { kind: "hybrid", label: "Full-service pet resort", description: "Grooming, boarding and daycare.", careTypes: ["grooming", "boarding", "daycare"] },
      { kind: "scooper", label: "Pooper scooper", description: "Recurring yard cleanups.", careTypes: ["scoop"] },
    ],
    careTypes: { grooming: "Grooming", boarding: "Boarding", daycare: "Daycare", scoop: "Yard service" },
    sizes: { label: "Pet size", question: "How big is your pet?", small: "Small", medium: "Medium", large: "Large", giant: "Giant" },
    starter: {}, // pets keeps its catalog in the API (STARTER in routes/account.ts)
    aiBusiness: "a pet care business",
  },

  lawn: {
    key: "lawn", name: "Lawn & yard care", blurb: "Mowing, cleanups and seasonal yard work on a route.",
    terms: { subject: null, subjects: null, tech: "crew member", techs: "crew", place: "lawn", doneTitle: "Your lawn is done" },
    kinds: [{ kind: "scooper", label: "Lawn care company", description: "Recurring mowing and yard work on a route.", careTypes: ["scoop"] }],
    careTypes: { scoop: "Lawn care" },
    sizes: { label: "Lawn size", question: "How big is the lawn?", small: "Small (under ⅛ acre)", medium: "Medium (⅛–¼ acre)", large: "Large (¼–½ acre)", giant: "Extra large (½ acre+)" },
    starter: {
      scoop: [
        { name: "Weekly mowing", category: "Lawn care", frequency: "weekly", duration: t(30, 40, 55, 75), price: t(4000, 5000, 6500, 8500), bufferMin: 0, description: "Mow, edge, trim and blow off hard surfaces, every week on the same day." },
        { name: "Every other week mowing", category: "Lawn care", frequency: "biweekly", duration: t(35, 45, 60, 80), price: t(5000, 6000, 7500, 9500), bufferMin: 0, description: "Mow, edge, trim and blow, every two weeks." },
        { name: "Yard cleanup", category: "Lawn care", frequency: "once", duration: t(90, 120, 180, 240), price: t(15000, 20000, 27500, 35000), bufferMin: 0, description: "A one-time cleanup: leaves, debris, overgrowth and beds tidied." },
        { name: "Aeration", category: "Add-ons", frequency: "once", isAddon: true, duration: t(30, 40, 60, 80), price: t(9000, 12000, 16000, 20000), bufferMin: 0, description: "Core aeration to help water and roots get in." },
        { name: "Hedge trimming", category: "Add-ons", frequency: "once", isAddon: true, duration: t(30, 45, 60, 90), price: t(6000, 8000, 11000, 14000), bufferMin: 0, description: "Shape and trim hedges and shrubs." },
      ],
    },
    route: {
      unitStep: "Lawn size",
      intakeTitle: "Tell us about the yard",
      intake: [
        { key: "gate", label: "How do we get to the back?", type: "choice", options: [{ value: "open", label: "No gate / it's open" }, { value: "side", label: "Side gate" }, { value: "code", label: "Gate with a code or lock" }, { value: "front_only", label: "Front yard only" }] },
        { key: "pets", label: "Any pets in the yard?", type: "choice", options: [{ value: "no", label: "No" }, { value: "inside", label: "Yes, we'll bring them in" }, { value: "yes", label: "Yes, they may be out" }] },
        { key: "areas", label: "Which areas?", type: "multi", options: [{ value: "front", label: "Front" }, { value: "back", label: "Back" }, { value: "side", label: "Sides" }, { value: "strip", label: "Curb strip" }] },
        { key: "notes", label: "Anything we should know?", type: "text", placeholder: "Sprinkler heads, a soft spot, where to leave clippings…" },
      ],
      pricingNote: "Price per visit, by lawn size and how often we come. Monthly totals are estimates.",
      site: {
        color: "#3f7d2a",
        headline: (city) => `A sharp lawn in ${city}, without lifting a finger.`,
        subhead: (name) => `${name} mows, edges and tidies on a schedule you choose. Check your ZIP, pick a plan, and your first visit is booked in about two minutes.`,
        about: (name) => `${name} is a local lawn care company. We come on the same day each week, text you when we're on the way, and send a photo when we're done.`,
        faq: [
          { q: "Do I need to be home?", a: "No. Tell us how to get to the back and whether pets will be out. We text when we're on the way and send a photo when we leave." },
          { q: "How is the price set?", a: "By the size of your lawn and how often we come. You see the exact price per visit before you sign up." },
          { q: "Is there a contract?", a: "No. Pause or cancel anytime from the link in your texts or emails." },
          { q: "What if it rains?", a: "If we can't mow because of weather, we'll text you and move the visit to the next good day." },
          { q: "Which areas do you cover?", a: "Check your ZIP at the top of this page. If we're not there yet, leave your details and we'll tell you when we are." },
        ],
        includes: ["Mowing at the right height", "Edging along walks and drives", "Trimming around beds and fences", "Clippings blown off hard surfaces", "A text and photo when we're done"],
        how: [["Check your ZIP", "Make sure we come to your street, and see the price for your lawn right away."], ["Tell us about the yard", "Gates, pets and which areas, so the crew gets it right the first time."], ["Relax", "Same day every week. A text when we're on the way and a photo when we're done."]],
        galleryTitle: "Lawns we look after",
        ctaTitle: "Get your weekends back.",
        alwaysTrue: ROUTE_TRUE,
        aiRules: [NO_INVENT, "Prices are per visit in US dollars, by lawn size. Don't promise fertilizer, weed control or irrigation unless a service in the data says so."],
      },
    },
    aiBusiness: "a lawn care company",
  },

  pools: {
    key: "pools", name: "Pool service", blurb: "Weekly pool cleaning and chemicals on a route.",
    terms: { subject: null, subjects: null, tech: "pool tech", techs: "techs", place: "pool", doneTitle: "Your pool is serviced" },
    kinds: [{ kind: "scooper", label: "Pool service company", description: "Recurring pool cleaning on a route.", careTypes: ["scoop"] }],
    careTypes: { scoop: "Pool service" },
    sizes: { label: "Pool size", question: "How big is the pool?", small: "Small (under 15,000 gal)", medium: "Medium (15–25,000 gal)", large: "Large (25–40,000 gal)", giant: "Pool + spa or 40,000 gal+" },
    starter: {
      scoop: [
        { name: "Weekly pool service", category: "Pool service", frequency: "weekly", duration: t(25, 30, 40, 50), price: t(3500, 4500, 5500, 7000), bufferMin: 0, description: "Skim, brush, empty baskets, test and balance the water, every week." },
        { name: "Every other week", category: "Pool service", frequency: "biweekly", duration: t(30, 35, 45, 55), price: t(4500, 5500, 6500, 8000), bufferMin: 0, description: "Full service every two weeks." },
        { name: "Green-to-clean", category: "Pool service", frequency: "once", duration: t(120, 150, 180, 240), price: t(25000, 35000, 45000, 55000), bufferMin: 0, description: "A one-time recovery for a green or neglected pool." },
        { name: "Filter clean", category: "Add-ons", frequency: "once", isAddon: true, duration: t(45, 45, 60, 75), price: t(8500, 9500, 11000, 13000), bufferMin: 0, description: "Take apart and clean the filter." },
      ],
    },
    route: {
      unitStep: "Pool size",
      intakeTitle: "Tell us about the pool",
      intake: [
        { key: "gate", label: "How do we get to the pool?", type: "choice", options: [{ value: "open", label: "Open access" }, { value: "side", label: "Side gate" }, { value: "code", label: "Gate with a code or lock" }] },
        { key: "pets", label: "Any pets in the yard?", type: "choice", options: [{ value: "no", label: "No" }, { value: "inside", label: "Yes, we'll bring them in" }, { value: "yes", label: "Yes, they may be out" }] },
        { key: "type", label: "What kind of pool?", type: "choice", options: [{ value: "chlorine", label: "Chlorine" }, { value: "salt", label: "Salt" }, { value: "unsure", label: "Not sure" }] },
        { key: "notes", label: "Anything we should know?", type: "text", placeholder: "Equipment location, a cover, a robot cleaner…" },
      ],
      pricingNote: "Price per visit, by pool size and how often we come. Monthly totals are estimates.",
      site: {
        color: "#1f6fb2",
        headline: (city) => `A clear, swim-ready pool in ${city}. Every week.`,
        subhead: (name) => `${name} cleans and balances your pool on a schedule you choose. Check your ZIP, pick a plan, and your first visit is booked in about two minutes.`,
        about: (name) => `${name} is a local pool service. We come on the same day each week, text you when we're on the way, and send a photo when we're done.`,
        faq: [
          { q: "Do I need to be home?", a: "No. Tell us how to reach the pool and whether pets will be out. We text when we're on the way and send a photo when we leave." },
          { q: "How is the price set?", a: "By the size of your pool and how often we come. You see the exact price per visit before you sign up." },
          { q: "Is there a contract?", a: "No. Pause or cancel anytime from the link in your texts or emails." },
          { q: "What if something's broken?", a: "If we spot a problem with the pump, filter or heater, we'll text you a photo and what we suggest." },
          { q: "Which areas do you cover?", a: "Check your ZIP at the top of this page. If we're not there yet, leave your details and we'll tell you when we are." },
        ],
        includes: ["Skimming and brushing", "Baskets emptied", "Water tested and balanced", "Equipment checked", "A text and photo when we're done"],
        how: [["Check your ZIP", "Make sure we come to your street, and see the price for your pool right away."], ["Tell us about the pool", "Access, pets and pool type, so the tech gets it right the first time."], ["Swim", "Same day every week. A text when we're on the way and a photo when we're done."]],
        galleryTitle: "Pools we look after",
        ctaTitle: "Spend more time in the pool than on it.",
        alwaysTrue: ROUTE_TRUE,
        aiRules: [NO_INVENT, "Prices are per visit in US dollars, by pool size. Don't say chemicals are included unless a service in the data says so."],
      },
    },
    aiBusiness: "a pool service company",
  },

  cleaning: {
    key: "cleaning", name: "House cleaning", blurb: "Recurring home cleaning on a schedule.",
    terms: { subject: null, subjects: null, tech: "cleaner", techs: "cleaners", place: "home", doneTitle: "Your home is clean" },
    kinds: [{ kind: "scooper", label: "Cleaning company", description: "Recurring home cleaning.", careTypes: ["scoop"] }],
    careTypes: { scoop: "Cleaning" },
    sizes: { label: "Home size", question: "How big is your home?", small: "Studio or 1 bedroom", medium: "2 bedrooms", large: "3 bedrooms", giant: "4+ bedrooms" },
    starter: {
      scoop: [
        { name: "Weekly cleaning", category: "Cleaning", frequency: "weekly", duration: t(90, 120, 150, 180), price: t(11000, 14000, 17000, 21000), bufferMin: 0, description: "Kitchen, bathrooms, dusting, floors and tidying, every week." },
        { name: "Every other week", category: "Cleaning", frequency: "biweekly", duration: t(105, 135, 165, 200), price: t(13000, 16000, 19000, 24000), bufferMin: 0, description: "The same full clean every two weeks." },
        { name: "Monthly cleaning", category: "Cleaning", frequency: "monthly", duration: t(120, 150, 180, 220), price: t(15000, 18000, 22000, 27000), bufferMin: 0, description: "A full clean once a month." },
        { name: "Deep clean", category: "Cleaning", frequency: "once", duration: t(180, 240, 300, 360), price: t(22000, 28000, 34000, 42000), bufferMin: 0, description: "A one-time top-to-bottom clean, inside appliances and baseboards included." },
        { name: "Inside the oven", category: "Add-ons", frequency: "once", isAddon: true, duration: t(30, 30, 30, 30), price: t(4000, 4000, 4000, 4000), bufferMin: 0, description: "Degrease and clean inside the oven." },
      ],
    },
    route: {
      unitStep: "Home size",
      intakeTitle: "Tell us about your home",
      intake: [
        { key: "entry", label: "How do we get in?", type: "choice", options: [{ value: "home", label: "Someone will be home" }, { value: "code", label: "Door code or lockbox" }, { value: "key", label: "Hidden key" }] },
        { key: "pets", label: "Any pets?", type: "choice", options: [{ value: "no", label: "No" }, { value: "yes", label: "Yes, friendly" }, { value: "away", label: "Yes, we'll keep them away" }] },
        { key: "baths", label: "Bathrooms", type: "choice", options: [{ value: "1", label: "1" }, { value: "2", label: "2" }, { value: "3", label: "3" }, { value: "4+", label: "4+" }] },
        { key: "notes", label: "Anything we should know?", type: "text", placeholder: "Rooms to skip, supplies you prefer, parking…" },
      ],
      pricingNote: "Price per visit, by home size and how often we come. Monthly totals are estimates.",
      site: {
        color: "#7a4bc2",
        headline: (city) => `Come home to a clean house in ${city}.`,
        subhead: (name) => `${name} cleans on a schedule you choose. Check your ZIP, pick a plan, and your first clean is booked in about two minutes.`,
        about: (name) => `${name} is a local home cleaning service. We come on the same day each time, text you when we're on the way, and let you know when we're done.`,
        faq: [
          { q: "Do I need to be home?", a: "No. Tell us how to get in when you sign up. We text when we're on the way and when we're done." },
          { q: "How is the price set?", a: "By the size of your home and how often we come. You see the exact price per visit before you sign up." },
          { q: "Is there a contract?", a: "No. Pause or cancel anytime from the link in your texts or emails." },
          { q: "Do you bring supplies?", a: "Tell us in your sign-up notes if you'd like us to use your own products." },
          { q: "Which areas do you cover?", a: "Check your ZIP at the top of this page. If we're not there yet, leave your details and we'll tell you when we are." },
        ],
        includes: ["Kitchen and bathrooms cleaned", "Dusting and surfaces", "Floors vacuumed and mopped", "Beds made and tidying", "A text when we're done"],
        how: [["Check your ZIP", "Make sure we come to your street, and see the price for your home right away."], ["Tell us about your home", "How to get in, pets and anything to skip."], ["Come home to clean", "Same day each time, with a text when we're on the way and when we're done."]],
        galleryTitle: "Homes we keep clean",
        ctaTitle: "Get your evenings back.",
        alwaysTrue: ROUTE_TRUE.map((x) => x.replace("gate code and access notes", "entry instructions")),
        aiRules: [NO_INVENT, "Prices are per visit in US dollars, by home size. Don't say supplies are included unless a service in the data says so."],
      },
    },
    aiBusiness: "a house cleaning company",
  },

  detailing: {
    key: "detailing", name: "Auto detailing", blurb: "Mobile or shop car detailing by appointment.",
    terms: { subject: "vehicle", subjects: "vehicles", tech: "detailer", techs: "detailers", place: "vehicle", doneTitle: "Your vehicle is ready" },
    kinds: [
      { kind: "mobile", label: "Mobile detailer", description: "You go to the customer.", careTypes: ["grooming"] },
      { kind: "salon", label: "Detail shop", description: "Customers bring the vehicle to you.", careTypes: ["grooming"] },
    ],
    careTypes: { grooming: "Detailing" },
    sizes: { label: "Vehicle size", question: "What size is the vehicle?", small: "Compact", medium: "Sedan", large: "SUV", giant: "Truck or van" },
    starter: {
      grooming: [
        { name: "Exterior wash & wax", category: "Detailing", duration: t(60, 75, 90, 105), price: t(6000, 7000, 8500, 10000), bufferMin: 15, description: "Hand wash, wheels and tires, dry, and a spray wax." },
        { name: "Interior detail", category: "Detailing", duration: t(90, 105, 120, 150), price: t(12000, 13500, 15500, 18000), bufferMin: 15, description: "Vacuum, shampoo carpets and seats, wipe down every surface, windows inside." },
        { name: "Full detail", category: "Detailing", duration: t(180, 210, 240, 270), price: t(18000, 21000, 24000, 27000), bufferMin: 15, description: "Inside and out: exterior wash and wax plus a full interior detail." },
        { name: "Pet hair removal", category: "Add-ons", isAddon: true, duration: t(20, 25, 30, 40), price: t(3500, 3500, 4500, 5500), bufferMin: 0, description: "Extra time to lift embedded pet hair." },
        { name: "Engine bay clean", category: "Add-ons", isAddon: true, duration: t(20, 20, 25, 30), price: t(4000, 4000, 4500, 5000), bufferMin: 0, description: "Degrease and dress the engine bay." },
      ],
    },
    appointment: {
      subject: { speciesLabel: "Type", species: [{ value: "car", label: "Car" }, { value: "suv", label: "SUV" }, { value: "truck", label: "Truck" }, { value: "van", label: "Van" }, { value: "other", label: "Other" }], breedLabel: "Make and model", askWeight: false, vaccines: false },
      site: {
        color: "#1d2a3a",
        headline: (city) => `Showroom shine in ${city}, booked in a minute.`,
        subhead: (name) => `Book ${name} online. See real prices for your vehicle's size, pick a time that works, and get a text when it's ready.`,
        about: (name) => `${name} is a local auto detailing business. We follow your notes from last time and text you when your vehicle is ready.`,
        faq: [
          { q: "How do I book?", a: "Tap Book now, pick the services and a time, and confirm with your email. It takes about a minute." },
          { q: "How much does it cost?", a: "Prices depend on your vehicle's size and the services you pick. You'll see the exact price before you book." },
          { q: "What if I need to cancel?", a: "You can change or cancel from the link in your confirmation text or email." },
        ],
        includes: ["Real prices for your vehicle's size", "Reminders by text so you don't forget", "Your notes remembered every visit", "Easy rescheduling from your phone"],
        how: [["Pick a service", "See prices for your vehicle's size before you choose."], ["Choose a time", "Real availability. No phone tag."], ["Get reminders", "We'll text you before we arrive and when it's ready."]],
        galleryTitle: "Our work",
        ctaTitle: "Book your detail today.",
        alwaysTrue: ["Online booking with real prices and times", "Text reminders before visits", "Easy rescheduling online"],
        aiRules: [NO_INVENT, "Prices are in US dollars, by vehicle size. Don't promise ceramic coating, paint correction or warranties unless a service in the data says so."],
      },
    },
    aiBusiness: "an auto detailing business",
  },
};

export const INDUSTRY_KEYS = Object.keys(INDUSTRIES) as IndustryKey[];
export const industryOf = (key: string | null | undefined): Industry => INDUSTRIES[(key as IndustryKey) ?? "pets"] ?? INDUSTRIES.pets;
/** Label for a size tier (pets: Small… or for yard plans "2 dogs"; others: the trade's tiers). */
export const tierLabel = (ind: Industry, tier: Tier) => ind.sizes[tier];
export const TIERS_ORDER: Tier[] = ["small", "medium", "large", "giant"];
