"use client";
import { useState } from "react";
import { useBusiness } from "@/components/business";
import { PlanList, PlanModal } from "@/components/plans";
import { Button, PageHeader } from "@/components/ui";

export default function Plans() {
  const { can } = useBusiness();
  const [open, setOpen] = useState(false);
  const [tick, setTick] = useState(0);
  const added = () => setTick((n) => n + 1);
  return (
    <>
      <PageHeader title="Yard plans" sub="Recurring cleanups. Visits are added to routes automatically, five weeks ahead." actions={can("front") && <Button onClick={() => setOpen(true)}>New plan</Button>} />
      <PlanList key={tick} />
      <PlanModal open={open} onClose={() => setOpen(false)} onSaved={added} />
    </>
  );
}
