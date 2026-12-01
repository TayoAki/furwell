"use client";
import Link from "next/link";
import { useBusiness } from "@/components/business";

/** Which plan each gated feature starts on (mirrors apps/api/src/lib/plans.ts). */
const STARTS_ON: Record<string, "Growth" | "Pro"> = {
  aiReceptionist: "Growth", ownPhoneNumber: "Growth", customDomain: "Growth", growthAutomations: "Growth", campaigns: "Growth", memberships: "Growth",
  quickbooks: "Growth", connectedApps: "Growth", payrollExports: "Growth", adTracking: "Growth", autopilot: "Pro", aiActs: "Pro", apiAccess: "Pro", multiLocation: "Pro",
};

export function useHasFeature(feature: string) {
  const { business } = useBusiness();
  return business.planInfo ? business.planInfo.features.includes(feature) : true;
}

/** A one-line note with a link to the plans, shown only when the business's plan doesn't include `feature`. */
export function PlanGate({ feature, what, className = "" }: { feature: string; what: string; className?: string }) {
  const { business } = useBusiness();
  const has = useHasFeature(feature);
  if (has) return null;
  return (
    <p className={`rounded-lg bg-tint px-3 py-2 text-sm ${className}`}>
      {what} {what.endsWith("s") ? "are" : "is"} on the {STARTS_ON[feature] ?? "Growth"} plan.{" "}
      <Link href={`/dashboard/${business.id}/settings#plan`} className="font-semibold underline">See plans</Link>
    </p>
  );
}
