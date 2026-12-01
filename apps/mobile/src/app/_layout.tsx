import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold } from "@expo-google-fonts/inter";
import { PlusJakartaSans_700Bold } from "@expo-google-fonts/plus-jakarta-sans";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { loadRemoteConfig } from "@/services/config";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { PaymentsProvider } from "@/services/payments/stripe";
import { AppProvider, useApp } from "@/state/app";
import { colors } from "@/theme/tokens";

SplashScreen.preventAutoHideAsync().catch(() => {});

function RootStack() {
  const { status } = useApp();
  const [fontsLoaded] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, PlusJakartaSans_700Bold });
  const ready = fontsLoaded && status !== "loading";

  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => {});
  }, [ready]);
  if (!ready) return null;

  const signedIn = status === "signedIn";
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.surfaceAlt } }}>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="book/dogs" />
        <Stack.Screen name="book/services" />
        <Stack.Screen name="book/time" />
        <Stack.Screen name="book/review" />
        <Stack.Screen name="appointment/[id]/index" />
        <Stack.Screen name="appointment/[id]/reschedule" />
        <Stack.Screen name="appointment/[id]/intake" options={{ presentation: "modal" }} />
        <Stack.Screen name="dog/new" options={{ presentation: "modal" }} />
        <Stack.Screen name="dog/[id]" />
        <Stack.Screen name="payment-methods" />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="sign-in" />
      </Stack.Protected>
      {/* Business mode has its own Furwell sign-in, so it's reachable either way. */}
      <Stack.Screen name="pro" />
    </Stack>
  );
}

export default function RootLayout() {
  const [configured, setConfigured] = useState(false);
  useEffect(() => { loadRemoteConfig().finally(() => setConfigured(true)); }, []);
  if (!configured) return null;
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <AppProvider>
        <PaymentsProvider>
          <RootStack />
        </PaymentsProvider>
      </AppProvider>
    </SafeAreaProvider>
  );
}
