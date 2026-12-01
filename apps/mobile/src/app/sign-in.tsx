import { router } from "expo-router";
import { PawPrint } from "lucide-react-native";
import { useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Banner } from "@/components/ui/Banner";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { TextField } from "@/components/ui/TextField";
import { api } from "@/services/api";
import { config } from "@/services/config";
import { haptic } from "@/services/device";
import { errorMessage, useApp } from "@/state/app";
import { colors, SIDE } from "@/theme/tokens";

export default function SignIn() {
  const { signIn, catalog } = useApp();
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const codeRef = useRef<TextInputInstance>(null);

  const sendCode = async () => {
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Enter a valid email address.");
    setBusy(true);
    try {
      await api.auth.start(email.trim());
      setStep("code");
      setTimeout(() => codeRef.current?.focus(), 50);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    setError(null);
    if (code.length !== 6) return setError("Enter the 6-digit code.");
    setBusy(true);
    try {
      const session = await api.auth.verify(email.trim(), code);
      haptic.success();
      await signIn(session);
    } catch (e) {
      haptic.error();
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, backgroundColor: colors.surface }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, paddingTop: insets.top + 48, paddingBottom: insets.bottom + 24, paddingHorizontal: SIDE }}>
        <View style={{ width: 56, height: 56, borderRadius: 16, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" }}>
          <PawPrint size={28} color={colors.onPrimary} />
        </View>
        <Text variant="display" style={{ marginTop: 24 }}>{step === "email" ? `Welcome to ${catalog.salon.name}` : "Check your email"}</Text>
        <Text variant="bodyRegular" tone="muted" style={{ marginTop: 8 }}>
          {step === "email" ? "Sign in or create an account to book a groom." : `We sent a 6-digit code to ${email.trim()}.`}
        </Text>

        <View style={{ marginTop: 32, gap: 16 }}>
          {step === "email" ? (
            <TextField label="Email" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" autoComplete="email" textContentType="emailAddress" returnKeyType="next" onSubmitEditing={sendCode} error={error ?? undefined} />
          ) : (
            <TextField ref={codeRef} label="Code" value={code} onChangeText={(c) => setCode(c.replace(/\D/g, "").slice(0, 6))} placeholder="123456" keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" returnKeyType="done" onSubmitEditing={verify} error={error ?? undefined} />
          )}
          {config.mode === "demo" ? (
            <Banner style={{ marginHorizontal: 0 }}>{step === "email" ? "Demo mode: any email works. Nothing is sent." : `Demo mode: the code is ${config.demoOtp}.`}</Banner>
          ) : null}
        </View>

        <View style={{ flex: 1 }} />
        <View style={{ gap: 12, marginTop: 32 }}>
          <Button full loading={busy} onPress={step === "email" ? sendCode : verify}>{step === "email" ? "Continue" : "Sign in"}</Button>
          {step === "code" ? (
            <Button full variant="ghost" onPress={() => { setStep("email"); setCode(""); setError(null); }}>Use a different email</Button>
          ) : (
            <Button full variant="ghost" onPress={() => router.push("/pro")}>{"I'm a groomer or run a business"}</Button>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
