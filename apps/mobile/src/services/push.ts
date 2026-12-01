import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { AndroidImportance } from "expo-notifications";
import { Platform } from "react-native";

/**
 * Registers this device for Expo push and returns the token, or null (simulator, no permission, or no EAS project id).
 * The EAS project id comes from app.config.ts → extra.eas.projectId (set by `eas init`).
 */
export async function expoPushToken(): Promise<string | null> {
  if (Platform.OS === "web" || !Device.isDevice) return null;
  const perm = await Notifications.getPermissionsAsync();
  const ok = perm.granted || (await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: true } })).granted;
  if (!ok) return null;
  if (Platform.OS === "android") await Notifications.setNotificationChannelAsync("default", { name: "Updates", importance: AndroidImportance.HIGH });
  const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) return null;
  try {
    return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  } catch {
    return null;
  }
}

/** Sends the token to Furwell for this signed-in user (customer app or business mode). */
export async function registerPush(baseUrl: string, authToken: string, audience: "customer" | "staff") {
  const token = await expoPushToken();
  if (!token) return null;
  await fetch(`${baseUrl}/public/me/push-tokens`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
    body: JSON.stringify({ token, platform: Platform.OS === "ios" ? "ios" : "android", audience }),
  }).catch(() => null);
  return token;
}
