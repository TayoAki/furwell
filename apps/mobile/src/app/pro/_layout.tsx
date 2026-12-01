import { Stack } from "expo-router";
import { ProProvider, usePro } from "@/pro/state";
import { colors } from "@/theme/tokens";

function ProStack() {
  const { status } = usePro();
  if (status === "loading") return null;
  const signedIn = status === "signedIn";
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.surfaceAlt } }}>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="index" />
        <Stack.Screen name="route" />
        <Stack.Screen name="team" />
        <Stack.Screen name="care" />
        <Stack.Screen name="assistant" />
        <Stack.Screen name="appointment/[id]" />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="sign-in" />
      </Stack.Protected>
    </Stack>
  );
}

/** Business mode: a groomer's or front desk's day, backed by the Furwell API. */
export default function ProLayout() {
  return <ProProvider><ProStack /></ProProvider>;
}
