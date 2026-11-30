import { useState } from "react";
import { View } from "react-native";
import { dateFromISO, fmt } from "@/lib/format";
import { haptic } from "@/services/device";
import { errorMessage, useApp } from "@/state/app";
import { BottomSheet } from "./ui/BottomSheet";
import { Button } from "./ui/Button";
import { ChoiceChips } from "./ui/ChoiceChips";
import { Text } from "./ui/Text";

const TIMES = { "Any time": "any", Morning: "morning", Afternoon: "afternoon" } as const;
const FLEX = { "Just this day": 0, "± 2 days": 2, "Any day this week": 7 } as const;

export function WaitlistSheet({ date, onClose }: { date: string | null; onClose: () => void }) {
  const { draft, joinWaitlist } = useApp();
  const [time, setTime] = useState<keyof typeof TIMES>("Any time");
  const [flex, setFlex] = useState<keyof typeof FLEX>("± 2 days");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => { setDone(false); setError(null); onClose(); };

  const submit = async () => {
    if (!date) return;
    setBusy(true);
    setError(null);
    try {
      await joinWaitlist({ date, timeOfDay: TIMES[time], flexibleDays: FLEX[flex], serviceIds: draft.serviceIds, dogIds: draft.dogIds });
      haptic.success();
      setDone(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet open={!!date} onClose={close} title={done ? "You're on the waitlist" : "Join the waitlist"}>
      {done ? (
        <View style={{ gap: 16 }}>
          <Text variant="bodyRegular">We&apos;ll text you if a time opens up around {date ? fmt.short(dateFromISO(date)) : ""}. Spots go first come, first served.</Text>
          <Button full onPress={close}>Done</Button>
        </View>
      ) : (
        <View style={{ gap: 20 }}>
          <Text variant="caption" tone="muted">For {date ? fmt.long(dateFromISO(date)) : ""}. We&apos;ll text you when a matching time opens.</Text>
          <ChoiceChips label="Time of day" value={time} options={Object.keys(TIMES)} onChange={(v) => setTime(v as keyof typeof TIMES)} />
          <ChoiceChips label="How flexible are you?" value={flex} options={Object.keys(FLEX)} onChange={(v) => setFlex(v as keyof typeof FLEX)} />
          {error ? <Text variant="caption" tone="danger">{error}</Text> : null}
          <Button full loading={busy} onPress={submit}>Join the waitlist</Button>
        </View>
      )}
    </BottomSheet>
  );
}
