import { CalendarDays, CalendarX } from "lucide-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, View, type ScrollViewInstance } from "react-native";
import type { Slot } from "@/lib/availability";
import { isClosedDay } from "@/lib/availability";
import { addDays, dateFromISO, fmt, isoDate, startOfDay, timeLabel } from "@/lib/format";
import { api } from "@/services/api";
import { errorMessage, useApp } from "@/state/app";
import { colors, SIDE } from "@/theme/tokens";
import { MonthGrid } from "./MonthGrid";
import { BottomSheet } from "./ui/BottomSheet";
import { Button } from "./ui/Button";
import { Card } from "./ui/Card";
import { Chip, ChipRow } from "./ui/Chip";
import { DateTile } from "./ui/DateTile";
import { IconButton } from "./ui/IconButton";
import { SectionLabel } from "./ui/SectionLabel";
import { Skeleton } from "./ui/Skeleton";
import { SlotRow } from "./ui/SlotRow";
import { Text } from "./ui/Text";

const DAYS = 28;

interface Props {
  durationMin: number;
  /** Furwell backend prices and times slots from the services and pet sizes. */
  serviceIds?: string[];
  sizes?: string[];
  date: string | null;
  slot: number | null;
  groomerId: string | null;
  excludeAppointmentId?: string;
  onChange: (v: { date: string; slot: number | null; slotGroomerId: string | null; groomerId: string | null }) => void;
  onWaitlist?: (date: string) => void;
}

/** Date strip + month sheet + live slots. Used by booking and by reschedule. */
export function SlotPicker({ durationMin, serviceIds, sizes, date, slot, groomerId, excludeAppointmentId, onChange, onWaitlist }: Props) {
  const { catalog } = useApp();
  const today = useMemo(() => startOfDay(), []);
  const days = useMemo(() => Array.from({ length: DAYS }, (_, i) => addDays(today, i)), [today]);
  const closed = (iso: string) => isClosedDay(iso, catalog.salon);
  const firstOpen = days.find((d) => !closed(isoDate(d)));
  const current = date ?? (firstOpen ? isoDate(firstOpen) : isoDate(today));
  const key = `${current}|${durationMin}|${groomerId ?? "any"}|${excludeAppointmentId ?? ""}|${(serviceIds ?? []).join()}|${(sizes ?? []).join()}`;
  const [result, setResult] = useState<{ key: string; slots?: Slot[]; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const slots = result?.key === key ? (result.slots ?? null) : null;
  const error = result?.key === key ? (result.error ?? null) : null;
  const [sheet, setSheet] = useState(false);
  const [stripW, setStripW] = useState(0);
  const strip = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    let live = true;
    api.availability
      .slots({ date: current, durationMin, groomerId, excludeAppointmentId, serviceIds, sizes })
      .then((s) => live && setResult({ key, slots: s }))
      .catch((e) => live && setResult({ key, error: errorMessage(e) }));
    return () => { live = false; };
  }, [key, current, durationMin, groomerId, excludeAppointmentId, attempt]);

  useEffect(() => {
    const i = days.findIndex((d) => isoDate(d) === current);
    if (i >= 0 && stripW) strip.current?.scrollTo({ x: Math.max(0, i * 72 - stripW / 2 + 52), animated: true });
  }, [current, days, stripW]);

  const pick = (iso: string) => onChange({ date: iso, slot: null, slotGroomerId: null, groomerId });
  const nextOpen = days.find((d) => d > dateFromISO(current) && !closed(isoDate(d)));

  return (
    <View>
      <ChipRow>
        <Chip selected={!groomerId} onPress={() => onChange({ date: current, slot: null, slotGroomerId: null, groomerId: null })}>Any groomer</Chip>
        {catalog.groomers.map((g) => (
          <Chip key={g.id} selected={groomerId === g.id} onPress={() => onChange({ date: current, slot: null, slotGroomerId: null, groomerId: g.id })}>{g.name}</Chip>
        ))}
      </ChipRow>
      <View style={{ marginHorizontal: SIDE, marginTop: 20, flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between" }}>
        <Text variant="section" accessibilityRole="header">Select a date</Text>
        <IconButton label="Open calendar" onPress={() => setSheet(true)}><CalendarDays size={18} color={colors.text} /></IconButton>
      </View>
      <ScrollView ref={strip} horizontal showsHorizontalScrollIndicator={false} onLayout={(e) => setStripW(e.nativeEvent.layout.width)} contentContainerStyle={{ gap: 8, paddingHorizontal: SIDE, marginTop: 12 }}>
        {days.map((d) => {
          const iso = isoDate(d);
          return <DateTile key={iso} weekday={fmt.weekdayShort(d)} day={d.getDate()} month={fmt.monthShort(d)} selected={iso === current} disabled={closed(iso)} onPress={() => pick(iso)} />;
        })}
      </ScrollView>
      <SectionLabel>Pick a time</SectionLabel>
      {error ? (
        <Card style={{ alignItems: "center", gap: 12 }}>
          <Text variant="body" style={{ textAlign: "center" }}>{error}</Text>
          <Button variant="secondary" onPress={() => { setResult(null); setAttempt((n) => n + 1); }}>Try again</Button>
        </Card>
      ) : slots === null ? (
        <View style={{ marginHorizontal: SIDE, gap: 12 }}>{[0, 1, 2, 3].map((i) => <Skeleton key={i} style={{ height: 52 }} />)}</View>
      ) : slots.length === 0 ? (
        <Card style={{ alignItems: "center", paddingVertical: 28 }}>
          <CalendarX size={32} strokeWidth={1.5} color={colors.text} />
          <Text variant="bodyStrong" style={{ marginTop: 12 }}>Fully booked on {fmt.short(dateFromISO(current))}</Text>
          {onWaitlist ? <Button variant="secondary" style={{ marginTop: 16 }} onPress={() => onWaitlist(current)}>Join the waitlist</Button> : null}
          {nextOpen ? (
            <Text variant="captionStrong" accessibilityRole="link" onPress={() => pick(isoDate(nextOpen))} style={{ marginTop: 12, textDecorationLine: "underline" }}>
              Try {fmt.short(nextOpen)}
            </Text>
          ) : null}
        </Card>
      ) : (
        <>
          <View style={{ marginHorizontal: SIDE, gap: 12 }}>
            {slots.map((s) => (
              <SlotRow key={s.minutes} label={timeLabel(s.minutes)} selected={date === current && slot === s.minutes} onPress={() => onChange({ date: current, slot: s.minutes, slotGroomerId: s.groomerId, groomerId })} />
            ))}
          </View>
          {onWaitlist ? (
            <Text variant="caption" tone="muted" style={{ marginHorizontal: SIDE, marginTop: 16 }}>
              Can&apos;t find a time that works?{" "}
              <Text variant="captionStrong" accessibilityRole="link" onPress={() => onWaitlist(current)} style={{ textDecorationLine: "underline" }}>Join the waitlist</Text>
            </Text>
          ) : null}
        </>
      )}
      <BottomSheet open={sheet} onClose={() => setSheet(false)} title="Choose a date">
        <MonthGrid start={today} end={days[days.length - 1]} selected={current} isDisabled={closed} onPick={(iso) => { pick(iso); setSheet(false); }} />
      </BottomSheet>
    </View>
  );
}
