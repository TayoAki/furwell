import { CreditCard, Plus, Trash2 } from "lucide-react-native";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { CardForm, emptyCard, validateCard } from "@/components/CardForm";
import { Banner } from "@/components/ui/Banner";
import { BottomSheet } from "@/components/ui/BottomSheet";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Press } from "@/components/ui/Pressable";
import { Screen } from "@/components/ui/Screen";
import { ScreenTitle } from "@/components/ui/ScreenTitle";
import { Text } from "@/components/ui/Text";
import { Toast } from "@/components/ui/Toast";
import { TopBar } from "@/components/ui/TopBar";
import { haptic } from "@/services/device";
import { usePayments } from "@/services/payments/stripe";
import { errorMessage, useApp } from "@/state/app";
import { colors, SIDE } from "@/theme/tokens";

export default function PaymentMethods() {
  const { methods, addDemoCard, removeMethod, reloadMethods, token } = useApp();
  const payments = usePayments();
  const [open, setOpen] = useState(false);
  const [card, setCard] = useState(emptyCard);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: "danger" | "success" } | null>(null);
  const closeToast = useCallback(() => setToast(null), []);

  const add = async () => {
    if (payments.stripeEnabled) {
      try {
        const r = await payments.addCard(token!);
        if ("ok" in r) { await reloadMethods(); setToast({ msg: "Card saved.", tone: "success" }); }
      } catch (e) {
        setToast({ msg: errorMessage(e), tone: "danger" });
      }
      return;
    }
    setCard(emptyCard());
    setShow(false);
    setOpen(true);
  };

  const saveDemo = async () => {
    setShow(true);
    const v = validateCard(card);
    if (Object.values(v.errors).some(Boolean)) return;
    setBusy(true);
    try {
      await addDemoCard(v.parsed);
      haptic.success();
      setOpen(false);
      setToast({ msg: "Card saved.", tone: "success" });
    } catch (e) {
      haptic.error();
      setToast({ msg: errorMessage(e), tone: "danger" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen overlay={<Toast message={toast?.msg ?? null} tone={toast?.tone} onClose={closeToast} />} header={<TopBar />}>
      <ScreenTitle>Payment methods</ScreenTitle>
      {!payments.stripeEnabled ? <Banner style={{ marginBottom: 16 }}>Demo mode: cards are stored on this device and never charged.</Banner> : null}
      {methods.length === 0 ? (
        <EmptyState icon={CreditCard} title="No cards saved" body="Save a card to check out faster." action="Add a card" onAction={add} />
      ) : (
        <Card style={{ paddingVertical: 4 }}>
          {methods.map((m, i) => (
            <View key={m.id} style={{ minHeight: 64, flexDirection: "row", alignItems: "center", gap: 12, borderTopWidth: i ? 1 : 0, borderTopColor: colors.border }}>
              <View style={{ width: 44, height: 30, borderRadius: 6, backgroundColor: colors.surfaceAlt, alignItems: "center", justifyContent: "center" }}><CreditCard size={16} color={colors.text} /></View>
              <View style={{ flex: 1 }}>
                <Text variant="body">{m.brand} •••• {m.last4}</Text>
                <Text variant="caption" tone="muted">Expires {String(m.expMonth).padStart(2, "0")}/{String(m.expYear).slice(-2)}</Text>
              </View>
              <Press accessibilityRole="button" accessibilityLabel={`Remove ${m.brand} ending ${m.last4}`} onPress={() => removeMethod(m.id).catch((e) => setToast({ msg: errorMessage(e), tone: "danger" }))} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
                <Trash2 size={18} color={colors.textMuted} />
              </Press>
            </View>
          ))}
        </Card>
      )}
      {methods.length ? (
        <Press accessibilityRole="button" onPress={add} style={{ marginHorizontal: SIDE, marginTop: 16, height: 48, flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Plus size={18} color={colors.text} />
          <Text variant="body">Add a card</Text>
        </Press>
      ) : null}

      <BottomSheet open={open} onClose={() => setOpen(false)} title="Add a card">
        <View style={{ gap: 20 }}>
          <CardForm value={card} onChange={setCard} showErrors={show} />
          <Button full loading={busy} onPress={saveDemo}>Save card</Button>
        </View>
      </BottomSheet>
    </Screen>
  );
}
