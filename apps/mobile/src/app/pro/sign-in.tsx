import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/Button";
import { Screen } from "@/components/ui/Screen";
import { Text } from "@/components/ui/Text";
import { TextField } from "@/components/ui/TextField";
import { TopBar } from "@/components/ui/TopBar";
import { proError } from "@/pro/api";
import { usePro } from "@/pro/state";
import { SIDE } from "@/theme/tokens";

export default function ProSignIn() {
  const { start, verify } = usePro();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [dev, setDev] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const go = async () => {
    setBusy(true); setErr(null);
    try {
      if (step === "email") { const r = await start(email.trim()); setDev(r.devCode); setStep("code"); }
      else await verify(email.trim(), code.trim());
    } catch (e) { setErr(proError(e)); } finally { setBusy(false); }
  };

  return (
    <Screen header={<TopBar back={false} close="Close" variant="form" right={null} />}>
      <View style={{ paddingHorizontal: SIDE, gap: 16, marginTop: 16 }}>
        <Text variant="display" accessibilityRole="header">Furwell for business</Text>
        <Text tone="muted">{"Sign in with the email your business invited. You'll see your schedule, clients and pets."}</Text>
        {step === "email" ? (
          <TextField label="Work email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" error={err ?? undefined} />
        ) : (
          <TextField label="6-digit code" helper={dev ? `Dev mode code: ${dev}` : `Sent to ${email}`} value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} autoComplete="one-time-code" error={err ?? undefined} />
        )}
        <Button full loading={busy} disabled={step === "email" ? !email.includes("@") : code.length < 6} onPress={go}>{step === "email" ? "Send code" : "Sign in"}</Button>
        {step === "code" && <Button variant="ghost" onPress={() => { setStep("email"); setCode(""); setErr(null); }}>Use a different email</Button>}
        <Button variant="ghost" onPress={() => router.dismissTo("/")}>Back to the customer app</Button>
      </View>
    </Screen>
  );
}
