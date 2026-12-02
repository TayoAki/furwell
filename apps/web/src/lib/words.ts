import { industryOf } from "@furwell/core";

const TIERS = ["small", "medium", "large", "giant"] as const;
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** Dashboard wording for a business's trade. Pets keep the original words. */
export function words(industry: string | null | undefined) {
  const ind = industryOf(industry);
  const pets = ind.key === "pets";
  return {
    ind,
    pets,
    /** Route plans store the size tier as 1–4 in dogCount. */
    units: (n: number) => (pets ? `${n} dog${n === 1 ? "" : "s"}` : ind.sizes[TIERS[Math.min(Math.max(n, 1), 4) - 1]!]),
    unitsLabel: pets ? "Dogs" : ind.sizes.label,
    tiers: TIERS.map((t, i) => ({ value: i + 1, label: ind.sizes[t] })),
    tech: pets ? "Groomer" : cap(ind.terms.tech),
    route: pets ? "Yard service" : ind.careTypes.scoop ?? "Service plans",
    accessHint: pets ? "Which gate, where the dogs are, where to park" : `How to get to the ${ind.terms.place}, pets, where to park`,
  };
}
