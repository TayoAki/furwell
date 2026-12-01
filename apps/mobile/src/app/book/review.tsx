import { router } from "expo-router";
import { Calendar, Clock, CreditCard, Lock } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { CardForm, emptyCard, validateCard } from "@/components/CardForm";
import { Button } from "@/components/ui/Button";
import { Card, Divider } from "@/components/ui/Card";
import { Placeholder } from "@/components/ui/Placeholder";
import { Press } from "@/components/ui/Pressable";
import { RadioCard } from "@/components/ui/RadioCard";
import { Screen } from "@/components/ui/Screen";
import { ScreenTitle } from "@/components/ui/ScreenTitle";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { StickyFooter } from "@/components/ui/StickyFooter";
import { Text } from "@/components/ui/Text";
import { TextField } from "@/components/ui/TextField";
import { Toast } from "@/components/ui/Toast";
import { Toggle } from "@/components/ui/Toggle";
import { TopBar } from "@/components/ui/TopBar";
import { dateFromISO, duration, fmt, lineItems, listNames, money, timeLabel, totals } from "@/lib/format";
import { ApiError } from "@/services/api";
import { haptic } from "@/services/device";
import { usePayments } from "@/services/payments/stripe";
import { config } from "@/services/config";
import { api } from "@/services/api";
import { errorMessage, useApp } from "@/state/app";
import { colors, SIDE } from "@/theme/tokens";

export default function Review() {
  const { dogs, draft, setDraft, resetDraft, catalog, methods, token, book } = useApp();
  const payments = usePayments();
  const [toast, setToast] = useState<string | null>(null);
  const [slotTaken, setSlotTaken] = useState(false);
  const [notesOpen, setNotesOpen] = useState(!!draft.notes);
  const [methodId, setMethodId] = useState<string>(methods[0]?.id ?? "new");
  const [card, setCard] = useState(emptyCard);
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const done = useRef(false);
  const closeToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    if (!done.current && (draft.slot === null || !draft.date)) router.replace("/book/time");
  }, [draft.slot, draft.date]);
  if (draft.slot === null || !draft.date) return null;

  const chosen = dogs.filter((d) => draft.dogIds.includes(d.id));
  const items = lineItems(chosen, draft.serviceIds, catalog.services);
  const t = totals(items);
  const groomerId = draft.slotGroomerId ?? draft.groomerId ?? catalog.groomers[0].id;
  const groomer = catalog.groomers.find((g) => g.id === groomerId);
  const date = dateFromISO(draft.date);
  const start = new Date(date);
  start.setHours(Math.floor(draft.slot / 60), draft.slot % 60, 0, 0);
  const payNow = draft.payment === "now";
  const usingNewCard = payNow && !payments.stripeEnabled && methodId === "new";

  const submit = async () => {
    setToast(null);
    setSlotTaken(false);
    let demoCard: { number: string; expMonth: number; expYear: number } | undefined;
    if (usingNewCard) {
      setShowErrors(true);
      const v = validateCard(card);
      if (Object.values(v.errors).some(Boolean)) return;
      demoCard = v.parsed;
    }
    setBusy(true);
    try {
      let paymentIntentId: string | undefined;
      if (payNow && payments.stripeEnabled && config.backend !== "furwell") {
        const res = await payments.pay(token!, { dogIds: draft.dogIds, serviceIds: draft.serviceIds }, `${listNames(chosen.map((d) => d.name))} · ${fmt.short(start)}`);
        if ("cancelled" in res) { setBusy(false); return; }
        paymentIntentId = res.paymentIntentId;
      }
      const appt = await book({
        dogIds: draft.dogIds,
        serviceIds: draft.serviceIds,
        groomerId,
        start: start.toISOString(),
        durationMin: t.durationMin,
        total: t.price,
        payment: draft.payment,
        notes: draft.notes.trim() || undefined,
        firstVisit: draft.firstVisit,
        paymentIntentId,
        demoCard,
        paymentMethodId: payNow && !payments.stripeEnabled && methodId !== "new" ? methodId : undefined,
      });
      // Furwell books first, then charges the booking. If they back out of the card sheet, it stays booked to pay at the visit.
      if (config.backend === "furwell" && payNow && payments.stripeEnabled && appt.paymentClientSecret) {
        const paid = await payments.payIntent(appt.paymentClientSecret, `${listNames(chosen.map((d) => d.name))} · ${fmt.short(start)}`);
        if ("ok" in paid) await api.appointments.confirmPayment?.(token!, appt.id);
      }
      done.current = true;
      haptic.success();
      router.dismissAll();
      router.push(`/appointment/${appt.id}?new=1`);
      resetDraft();
    } catch (e) {
      haptic.error();
      if (e instanceof ApiError && e.code === "slot_taken") setSlotTaken(true);
      setToast(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Screen
      overlay={<Toast message={toast} onClose={closeToast} />}
      header={<TopBar close="/" />}
      footer={
        <StickyFooter total={money(t.price)} caption={payNow ? "Pay now in full" : "Pay at the salon"}>
          <Button loading={busy} onPress={submit}>{payNow ? "Pay now" : "Book"}</Button>
        </StickyFooter>
      }
    >
      <ScreenTitle>Review and confirm</ScreenTitle>

      <Card>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Placeholder style={{ width: 48, height: 48, borderRadius: 8 }} icon={20} />
          <View style={{ flex: 1 }}>
            <Text variant="bodyStrong">{catalog.salon.name}</Text>
            <Text variant="caption" tone="muted">★ {catalog.salon.rating} · {catalog.salon.address}</Text>
          </View>
        </View>
        <Divider />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><Calendar size={16} color={colors.text} /><Text variant="bodyRegular">{fmt.long(date)}</Text></View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 }}>
          <Clock size={16} color={colors.text} />
          <Text variant="bodyRegular">{timeLabel(draft.slot)} – {timeLabel(draft.slot + t.durationMin)} ({duration(t.durationMin)})</Text>
        </View>
        {slotTaken ? (
          <Text variant="captionStrong" tone="danger" accessibilityRole="link" onPress={() => router.back()} style={{ marginTop: 8, textDecorationLine: "underline" }}>Pick another time</Text>
        ) : null}
        <Divider />
        <View style={{ gap: 16 }}>
          {chosen.map((d) => (
            <View key={d.id}>
              {chosen.length > 1 ? <Text variant="captionStrong" style={{ marginBottom: 8 }}>{d.name}</Text> : null}
              <View style={{ gap: 12 }}>
                {items.filter((i) => i.dogId === d.id).map((i) => (
                  <View key={i.serviceId} style={{ flexDirection: "row", justifyContent: "space-between", gap: 16 }}>
                    <View style={{ flex: 1 }}>
                      <Text variant="bodyRegular">{i.name}</Text>
                      <Text variant="caption" tone="muted">{duration(i.durationMin)} with {groomer?.name}</Text>
                    </View>
                    <Text variant="bodyRegular">{money(i.price)}</Text>
                  </View>
                ))}
              </View>
            </View>
          ))}
        </View>
        <Divider />
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <Text variant="bodyStrong" style={{ fontFamily: "Inter_700Bold" }}>Total</Text>
          <Text variant="bodyStrong" style={{ fontFamily: "Inter_700Bold" }}>{money(t.price)}</Text>
        </View>
      </Card>

      <Card style={{ marginTop: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 12 }}>
        <View style={{ flex: 1 }}>
          <Text variant="body">First visit with us?</Text>
          <Text variant="caption" tone="muted">We&apos;ll ask for a short intake form.</Text>
        </View>
        <Toggle value={draft.firstVisit} onChange={(firstVisit) => setDraft({ firstVisit })} label="First visit with us" />
      </Card>

      <SectionLabel>Notes for your groomer</SectionLabel>
      <Card>
        {notesOpen ? (
          <TextField multiline autoFocus accessibilityLabel="Notes for your groomer" placeholder="Matted behind the ears, nervous with clippers…" value={draft.notes} onChangeText={(notes) => setDraft({ notes })} />
        ) : (
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <Text variant="bodyRegular" tone="muted" style={{ flex: 1 }}>{draft.notes || "Anything we should know?"}</Text>
            <Button variant="secondary" onPress={() => setNotesOpen(true)}>{draft.notes ? "Edit" : "Add"}</Button>
          </View>
        )}
      </Card>

      <SectionLabel>Payment</SectionLabel>
      <RadioCard
        value={draft.payment}
        onChange={(payment) => setDraft({ payment })}
        options={[
          { value: "now", title: "Pay now", caption: "Card charged today" },
          { value: "in_salon", title: "Pay at the salon", caption: "No deposit needed" },
        ]}
      />
      <Card style={{ marginTop: 12 }}>
        <Text variant="bodyStrong">Cancellation policy</Text>
        <Text variant="caption" tone="muted" style={{ marginTop: 4 }}>{catalog.salon.policy}</Text>
      </Card>

      {payNow ? (
        <>
          <SectionLabel>Payment method</SectionLabel>
          {payments.stripeEnabled ? (
            <Card style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <Lock size={18} color={colors.text} />
              <Text variant="caption" tone="muted" style={{ flex: 1 }}>You&apos;ll choose a card, Apple Pay or Google Pay on the next step. Payments are handled by Stripe.</Text>
            </Card>
          ) : (
            <>
              {methods.length ? (
                <View style={{ marginBottom: 12 }}>
                  <RadioCard
                    value={methodId}
                    onChange={setMethodId}
                    options={[
                      ...methods.map((m) => ({ value: m.id, title: `${m.brand} •••• ${m.last4}`, caption: `Expires ${String(m.expMonth).padStart(2, "0")}/${String(m.expYear).slice(-2)}` })),
                      { value: "new", title: "Use a new card", caption: "Visa, Mastercard, Amex" },
                    ]}
                  />
                </View>
              ) : null}
              {usingNewCard ? <Card><CardForm value={card} onChange={setCard} showErrors={showErrors} /></Card> : null}
              {!usingNewCard ? (
                <Press accessibilityRole="button" onPress={() => router.push("/payment-methods")} style={{ marginHorizontal: SIDE, flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <CreditCard size={16} color={colors.textMuted} />
                  <Text variant="caption" tone="muted">Manage saved cards</Text>
                </Press>
              ) : null}
            </>
          )}
        </>
      ) : null}
    </Screen>
  );
}
