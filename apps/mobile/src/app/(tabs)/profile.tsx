import { router } from "expo-router";
import { Bell, Briefcase, CreditCard, LogOut, RotateCcw, Server } from "lucide-react-native";
import { useState } from "react";
import { Alert, Platform, View } from "react-native";
import { ActionRow } from "@/components/ui/ActionRow";
import { Avatar } from "@/components/ui/Avatar";
import { BottomSheet } from "@/components/ui/BottomSheet";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Screen } from "@/components/ui/Screen";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { Text } from "@/components/ui/Text";
import { TextField } from "@/components/ui/TextField";
import { Toggle } from "@/components/ui/Toggle";
import { config } from "@/services/config";
import { ensureNotificationPermission } from "@/services/device";
import { errorMessage, useApp } from "@/state/app";
import { colors, SIDE } from "@/theme/tokens";

function confirm(title: string, body: string, ok: string, run: () => void) {
  if (Platform.OS === "web") {
    if (window.confirm(`${title}\n\n${body}`)) run();
    return;
  }
  Alert.alert(title, body, [{ text: "Cancel", style: "cancel" }, { text: ok, style: "destructive", onPress: run }]);
}

export default function Profile() {
  const { user, methods, remindersOn, setRemindersOn, signOut, resetDemo, updateProfile } = useApp();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(user?.name ?? "");
  const [phone, setPhone] = useState(user?.phone ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const save = async () => {
    if (!name.trim()) return setErr("Add your name");
    setBusy(true);
    setErr(null);
    try {
      await updateProfile({ name: name.trim(), phone: phone.trim() || undefined });
      setEditing(false);
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const toggleReminders = async (on: boolean) => {
    setNotice(null);
    if (on && Platform.OS !== "web") {
      const ok = await ensureNotificationPermission();
      if (!ok) return setNotice("Notifications are off for this app. Turn them on in Settings to get reminders.");
    }
    await setRemindersOn(on);
  };

  return (
    <Screen>
      <Text variant="display" accessibilityRole="header" style={{ marginHorizontal: SIDE, marginTop: 24, marginBottom: 20 }}>Profile</Text>
      <Card style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Avatar name={user?.name ?? "?"} size={56} />
        <View style={{ flex: 1 }}>
          <Text variant="bodyStrong">{user?.name}</Text>
          <Text variant="caption" tone="muted">{user?.email}</Text>
          {user?.phone ? <Text variant="caption" tone="muted">{user.phone}</Text> : null}
        </View>
        <Button variant="secondary" onPress={() => { setName(user?.name ?? ""); setPhone(user?.phone ?? ""); setEditing(true); }}>Edit</Button>
      </Card>

      <SectionLabel>Payments</SectionLabel>
      <Card style={{ paddingVertical: 4 }}>
        <ActionRow icon={CreditCard} label="Payment methods" caption={methods.length ? `${methods.length} saved card${methods.length > 1 ? "s" : ""}` : "No cards saved"} onPress={() => router.push("/payment-methods")} />
      </Card>

      <SectionLabel>For groomers</SectionLabel>
      <Card style={{ paddingVertical: 4 }}>
        <ActionRow icon={Briefcase} label="Business mode" caption="Your schedule, clients and pets on Furwell" onPress={() => router.push("/pro")} />
      </Card>

      <SectionLabel>Notifications</SectionLabel>
      <Card style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: colors.selectedTint, alignItems: "center", justifyContent: "center" }}><Bell size={18} color={colors.text} /></View>
        <View style={{ flex: 1 }}>
          <Text variant="body">Appointment reminders</Text>
          <Text variant="caption" tone="muted">The day before, and 2 hours before</Text>
        </View>
        <Toggle value={remindersOn} onChange={toggleReminders} label="Appointment reminders" />
      </Card>
      {notice ? <Text variant="caption" tone="warning" style={{ marginHorizontal: SIDE, marginTop: 8 }}>{notice}</Text> : null}

      <SectionLabel>App</SectionLabel>
      <Card style={{ paddingVertical: 4 }}>
        <ActionRow icon={Server} chevron={false} label={config.mode === "demo" ? "Demo mode" : "Connected"} caption={config.mode === "demo" ? "Data stays on this device. Add an API URL in .env to go live." : config.apiUrl} />
        <ActionRow icon={CreditCard} chevron={false} label={config.stripeEnabled ? "Stripe payments on" : "Stripe not set up"} caption={config.stripeEnabled ? "Cards are taken with Stripe PaymentSheet." : "Pay now uses a demo card form. Nothing is charged."} />
        {config.mode === "demo" ? (
          <ActionRow icon={RotateCcw} label="Reset demo data" onPress={() => confirm("Reset demo data?", "This signs you out and restores the sample dogs and bookings.", "Reset", () => { resetDemo(); })} />
        ) : null}
        <ActionRow icon={LogOut} tone="danger" label="Sign out" onPress={() => confirm("Sign out?", "You'll need a new code to sign back in.", "Sign out", () => { signOut(); })} />
      </Card>

      <BottomSheet open={editing} onClose={() => setEditing(false)} title="Edit profile">
        <View style={{ gap: 16 }}>
          <TextField label="Name" value={name} onChangeText={setName} autoComplete="name" error={err ?? undefined} />
          <TextField label="Mobile number" helper="For waitlist texts and day-of updates." value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" placeholder="(555) 555-0142" />
          <Button full loading={busy} onPress={save}>Save</Button>
        </View>
      </BottomSheet>
    </Screen>
  );
}
