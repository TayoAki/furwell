import type { Catalog, DogSize, Service } from "./types";

export const SIZE_LABEL: Record<DogSize, string> = {
  small: "Small",
  medium: "Medium",
  large: "Large",
  giant: "Giant",
};

export function sizeForWeight(lb: number): DogSize {
  if (lb <= 20) return "small";
  if (lb <= 50) return "medium";
  if (lb <= 90) return "large";
  return "giant";
}

const flat = (n: number): Record<DogSize, number> => ({ small: n, medium: n, large: n, giant: n });

const services: Service[] = [
  {
    id: "s-full",
    categoryIds: ["popular", "full"],
    name: "Full groom",
    description: "Bath, blow-dry, haircut to your style, nail trim, ear clean and a sanitary tidy.",
    durationMin: { small: 75, medium: 90, large: 120, giant: 150 },
    price: { small: 65, medium: 85, large: 110, giant: 140 },
  },
  {
    id: "s-puppy",
    categoryIds: ["full"],
    name: "Puppy intro groom",
    description: "A gentle first visit for puppies under 6 months: short bath, face and feet tidy, lots of treats.",
    durationMin: flat(45),
    price: flat(45),
  },
  {
    id: "s-scissor",
    categoryIds: ["full"],
    name: "Hand scissoring",
    description: "A fully scissored finish instead of clippers, for teddy bear and show-style cuts.",
    durationMin: { small: 105, medium: 120, large: 150, giant: 180 },
    price: { small: 90, medium: 110, large: 140, giant: 170 },
  },
  {
    id: "s-bath",
    categoryIds: ["popular", "bath"],
    name: "Bath & brush",
    description: "Shampoo and conditioner, a full blow-dry and brush-out, ear clean and nail trim.",
    durationMin: { small: 45, medium: 60, large: 75, giant: 90 },
    price: { small: 40, medium: 55, large: 70, giant: 90 },
  },
  {
    id: "s-tidy",
    categoryIds: ["bath"],
    name: "Bath & tidy",
    description: "Everything in Bath & brush, plus a face, feet and sanitary trim between full grooms.",
    durationMin: { small: 60, medium: 75, large: 90, giant: 105 },
    price: { small: 50, medium: 65, large: 80, giant: 100 },
  },
  {
    id: "s-deshed",
    categoryIds: ["bath"],
    name: "Deshedding treatment",
    description: "Deshedding shampoo and a high-velocity dry that pulls out loose undercoat. Best for double coats.",
    durationMin: { small: 30, medium: 30, large: 45, giant: 45 },
    price: { small: 25, medium: 30, large: 40, giant: 50 },
  },
  {
    id: "s-nails",
    categoryIds: ["popular", "addons"],
    name: "Nail trim",
    description: "Clip and file. Walk-in friendly, and included in every groom.",
    durationMin: flat(15),
    price: flat(18),
  },
  {
    id: "s-teeth",
    categoryIds: ["addons"],
    name: "Teeth brushing",
    description: "Enzyme toothpaste and a soft brush for fresher breath.",
    durationMin: flat(10),
    price: flat(12),
  },
  {
    id: "s-facial",
    categoryIds: ["addons"],
    name: "Blueberry facial",
    description: "A tear-free blueberry face wash that brightens and helps with tear stains.",
    durationMin: flat(10),
    price: flat(10),
  },
  {
    id: "s-balm",
    categoryIds: ["addons"],
    name: "Paw balm",
    description: "Softens and protects dry, cracked pads. Great in winter.",
    durationMin: flat(5),
    price: flat(8),
  },
];

/** Demo catalog. In live mode the same shape comes from GET /catalog. */
export const DEMO_CATALOG: Catalog = {
  salon: {
    name: "Fetch & Fluff Grooming",
    kind: "Dog grooming · Bath & spa",
    rating: 4.9,
    reviews: 212,
    address: "412 Elm Street, Brooklyn",
    fullAddress: "412 Elm Street, Brooklyn, NY 11211",
    lat: 40.7128,
    lng: -73.9573,
    phone: "+17185550142",
    opensAt: 9 * 60,
    closesAt: 18 * 60,
    closedWeekdays: [1],
    about:
      "Calm, one-on-one grooming for dogs of every size. Each visit is with one groomer from start to finish, and we use hypoallergenic shampoos as standard.",
    arrival: "Street parking on Elm. Ring the bell by the blue door.",
    policy:
      "Free to cancel up to 24 hours before. Later cancellations are charged 50% of the booking, and no-shows are charged in full.",
    lateCancelHours: 24,
    lateCancelFeePct: 50,
  },
  categories: [
    { id: "popular", name: "Popular" },
    { id: "full", name: "Full groom" },
    { id: "bath", name: "Bath & tidy" },
    { id: "addons", name: "Add-ons" },
  ],
  services,
  groomers: [
    { id: "g-maya", name: "Maya" },
    { id: "g-theo", name: "Theo" },
    { id: "g-priya", name: "Priya" },
  ],
};
