import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { SlotPicker } from "@/components/SlotPicker";
import { Banner } from "@/components/ui/Banner";
import { Button } from "@/components/ui/Button";
import { Screen } from "@/components/ui/Screen";
import { ScreenTitle } from "@/components/ui/ScreenTitle";
import { StickyFooter } from "@/components/ui/StickyFooter";
import { Toast } from "@/components/ui/Toast";
import { TopBar } from "@/components/ui/TopBar";
import { dateFromISO, fmt, isoDate, minutesOf, timeLabel } from "@/lib/format";
import { haptic } from "@/services/device";
import { errorMessage, useApp } from "@/state/app";

export default function Reschedule() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { appointments, reschedule, dogs } = useApp();
  const appt = appointments.find((a) => a.id === id);
  const [sel, setSel] = useState<{ date: string | null; slot: number | null; slotGroomerId: string | null; groomerId: string | null }>({
    date: appt ? isoDate(new Date(appt.start)) : null, slot: null, slotGroomerId: null, groomerId: appt?.groomerId ?? null,
  });
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const closeToast = useCallback(() => setToast(null), []);
  if (!appt) return null;
  const was = new Date(appt.start);

  const save = async () => {
    if (!sel.date || sel.slot === null) return;
    const start = dateFromISO(sel.date);
    start.setHours(Math.floor(sel.slot / 60), sel.slot % 60, 0, 0);
    setBusy(true);
    try {
      await reschedule(appt.id, start.toISOString(), sel.slotGroomerId ?? sel.groomerId ?? appt.groomerId);
      haptic.success();
      router.back();
    } catch (e) {
      haptic.error();
      setToast(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Screen
      overlay={<Toast message={toast} onClose={closeToast} />}
      header={<TopBar />}
      footer={sel.slot !== null && sel.date ? (
        <StickyFooter animate total={`${fmt.short(dateFromISO(sel.date))}`} caption={timeLabel(sel.slot)}>
          <Button loading={busy} onPress={save}>Confirm new time</Button>
        </StickyFooter>
      ) : null}
    >
      <ScreenTitle sub={`Currently ${fmt.short(was)} at ${timeLabel(minutesOf(was))}.`}>Reschedule</ScreenTitle>
      <Banner style={{ marginBottom: 20 }}>Free to move up to 24 hours before your visit. Your payment carries over.</Banner>
      <SlotPicker durationMin={appt.durationMin} serviceIds={appt.serviceIds} sizes={dogs.filter((d) => appt.dogIds.includes(d.id)).map((d) => d.size)} date={sel.date} slot={sel.slot} groomerId={sel.groomerId} excludeAppointmentId={appt.id} onChange={setSel} />
    </Screen>
  );
}
