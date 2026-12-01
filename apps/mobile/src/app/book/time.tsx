import { router } from "expo-router";
import { useState } from "react";
import { SlotPicker } from "@/components/SlotPicker";
import { WaitlistSheet } from "@/components/WaitlistSheet";
import { Button } from "@/components/ui/Button";
import { Screen } from "@/components/ui/Screen";
import { ScreenTitle } from "@/components/ui/ScreenTitle";
import { StickyFooter } from "@/components/ui/StickyFooter";
import { TopBar } from "@/components/ui/TopBar";
import { duration, lineItems, money, totals } from "@/lib/format";
import { useApp } from "@/state/app";

export default function BookTime() {
  const { dogs, draft, setDraft, catalog } = useApp();
  const [waitlistDate, setWaitlistDate] = useState<string | null>(null);
  const t = totals(lineItems(dogs.filter((d) => draft.dogIds.includes(d.id)), draft.serviceIds, catalog.services));
  const n = draft.serviceIds.length;

  return (
    <Screen
      header={<TopBar close="/" />}
      footer={draft.slot !== null ? (
        <StickyFooter animate total={money(t.price)} caption={`${n} service${n > 1 ? "s" : ""} · ${duration(t.durationMin)}`}>
          <Button arrow onPress={() => router.push("/book/review")}>Continue</Button>
        </StickyFooter>
      ) : null}
    >
      <ScreenTitle>Select date and time</ScreenTitle>
      <SlotPicker
        durationMin={t.durationMin}
        serviceIds={draft.serviceIds}
        sizes={dogs.filter((d) => draft.dogIds.includes(d.id)).map((d) => d.size)}
        date={draft.date}
        slot={draft.slot}
        groomerId={draft.groomerId}
        onChange={(v) => setDraft(v)}
        onWaitlist={setWaitlistDate}
      />
      <WaitlistSheet date={waitlistDate} onClose={() => setWaitlistDate(null)} />
    </Screen>
  );
}
