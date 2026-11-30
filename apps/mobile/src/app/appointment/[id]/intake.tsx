import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useApptText } from "@/components/AppointmentCard";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Checkbox } from "@/components/ui/Checkbox";
import { Screen } from "@/components/ui/Screen";
import { ScreenTitle } from "@/components/ui/ScreenTitle";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { StickyFooter } from "@/components/ui/StickyFooter";
import { Text } from "@/components/ui/Text";
import { TextField } from "@/components/ui/TextField";
import { TopBar } from "@/components/ui/TopBar";
import type { Appointment } from "@/lib/types";
import { haptic } from "@/services/device";
import { errorMessage, useApp } from "@/state/app";
import { colors } from "@/theme/tokens";

export default function Intake() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { appointments } = useApp();
  const appt = appointments.find((a) => a.id === id);
  return appt ? <IntakeForm appt={appt} /> : null;
}

function IntakeForm({ appt }: { appt: Appointment }) {
  const { submitIntake, user } = useApp();
  const t = useApptText(appt);
  const [f, setF] = useState({ emergencyName: "", emergencyPhone: user?.phone ?? "", vaccinesUpToDate: false, healthNotes: "", photoConsent: false, signedName: "" });
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (p: Partial<typeof f>) => setF((s) => ({ ...s, ...p }));
  const errors = {
    emergencyName: f.emergencyName.trim() ? undefined : "Add a name",
    emergencyPhone: f.emergencyPhone.replace(/\D/g, "").length >= 10 ? undefined : "Add a phone number",
    vaccinesUpToDate: f.vaccinesUpToDate ? undefined : "We need this to groom safely",
    signedName: f.signedName.trim() ? undefined : "Type your full name to sign",
  };
  const e = (k: keyof typeof errors) => (show ? errors[k] : undefined);

  const submit = async () => {
    setShow(true);
    if (Object.values(errors).some(Boolean)) return;
    setBusy(true);
    setError(null);
    try {
      await submitIntake(appt.id, { ...f, signedAt: new Date().toISOString() });
      haptic.success();
      router.back();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Screen header={<TopBar variant="form" title="Intake form" bg={colors.surfaceAlt} />} footer={<StickyFooter><Button full loading={busy} onPress={submit}>Submit form</Button></StickyFooter>}>
      <View style={{ height: 8 }} />
      <ScreenTitle sub={`For ${t.dogNames} · ${t.when}`}>A few things first</ScreenTitle>
      <SectionLabel style={{ marginTop: 0 }}>Emergency contact</SectionLabel>
      <Card style={{ gap: 16 }}>
        <TextField label="Name" value={f.emergencyName} onChangeText={(emergencyName) => set({ emergencyName })} error={e("emergencyName")} autoComplete="name" />
        <TextField label="Phone" value={f.emergencyPhone} onChangeText={(emergencyPhone) => set({ emergencyPhone })} error={e("emergencyPhone")} keyboardType="phone-pad" autoComplete="tel" />
      </Card>
      <SectionLabel>Health</SectionLabel>
      <Card style={{ gap: 16 }}>
        <Checkbox value={f.vaccinesUpToDate} onChange={(vaccinesUpToDate) => set({ vaccinesUpToDate })} label="Rabies, distemper and bordetella vaccines are up to date" error={e("vaccinesUpToDate")} />
        <TextField label="Anything else? (optional)" multiline placeholder="Allergies, skin conditions, recent surgery, seizures…" value={f.healthNotes} onChangeText={(healthNotes) => set({ healthNotes })} />
      </Card>
      <SectionLabel>Consent</SectionLabel>
      <Card style={{ gap: 16 }}>
        <Checkbox value={f.photoConsent} onChange={(photoConsent) => set({ photoConsent })} label="You can share before-and-after photos on social media (optional)" />
        <Text variant="caption" tone="muted">If your dog is severely matted, we may shave down rather than brush out, for their comfort. We&apos;ll call you first.</Text>
        <TextField label="Signature" helper="Type your full name" value={f.signedName} onChangeText={(signedName) => set({ signedName })} error={e("signedName")} autoComplete="name" />
      </Card>
      {error ? <Text variant="caption" tone="danger" style={{ marginHorizontal: 20, marginTop: 12 }}>{error}</Text> : null}
    </Screen>
  );
}
