import { createEventInCalendarAsync } from "expo-calendar/legacy";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import * as Notifications from "expo-notifications";
import { Linking, Platform } from "react-native";
import type { Salon } from "@/lib/types";

const isWeb = Platform.OS === "web";

/* ---------- Haptics ---------- */
export const haptic = {
  select() {
    if (!isWeb) Haptics.selectionAsync().catch(() => {});
  },
  success() {
    if (!isWeb) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  },
  error() {
    if (!isWeb) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
  },
};

/* ---------- Calendar ---------- */
const pad = (n: number) => String(n).padStart(2, "0");
const gcalDate = (d: Date) =>
  `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z`;

/**
 * Opens the system "new event" sheet prefilled (works in Expo Go, no calendar permission needed).
 * On web, opens Google Calendar's event template.
 */
export async function addToCalendar(e: { title: string; start: Date; end: Date; location: string; notes?: string }) {
  if (isWeb) {
    const url =
      "https://calendar.google.com/calendar/render?action=TEMPLATE" +
      `&text=${encodeURIComponent(e.title)}&dates=${gcalDate(e.start)}/${gcalDate(e.end)}` +
      `&location=${encodeURIComponent(e.location)}&details=${encodeURIComponent(e.notes ?? "")}`;
    await Linking.openURL(url);
    return "opened";
  }
  const res = await createEventInCalendarAsync({
    title: e.title,
    startDate: e.start,
    endDate: e.end,
    location: e.location,
    notes: e.notes,
  });
  return res.action; // "saved" | "canceled" | "deleted" | "done"
}

/* ---------- Maps / contact ---------- */
export async function openDirections(salon: Salon) {
  const q = encodeURIComponent(salon.fullAddress);
  const url = Platform.select({
    ios: `maps://?daddr=${q}`,
    android: `geo:${salon.lat},${salon.lng}?q=${q}`,
    default: `https://www.google.com/maps/dir/?api=1&destination=${q}`,
  });
  try {
    await Linking.openURL(url);
  } catch {
    await Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${q}`);
  }
}

export async function messageSalon(salon: Salon, body = "") {
  const sep = Platform.OS === "ios" ? "&" : "?";
  await Linking.openURL(`sms:${salon.phone}${body ? `${sep}body=${encodeURIComponent(body)}` : ""}`).catch(() => {});
}

export async function callSalon(salon: Salon) {
  await Linking.openURL(`tel:${salon.phone}`).catch(() => {});
}

/* ---------- Photos ---------- */
export async function pickDogPhoto(): Promise<string | null> {
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.7,
  });
  if (res.canceled || !res.assets?.length) return null;
  return res.assets[0].uri;
}

/* ---------- Local reminders ---------- */
if (!isWeb) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

export async function ensureNotificationPermission() {
  if (isWeb) return false;
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("reminders", {
      name: "Appointment reminders",
      // eslint-disable-next-line import/namespace -- re-exported enum the rule can't see through `export *`
      importance: Notifications.AndroidImportance.HIGH,
    });
  }
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  const asked = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } });
  return asked.granted;
}

/** Schedules "tomorrow" and "in 2 hours" reminders. Returns the scheduled ids (to cancel later). */
export async function scheduleReminders(a: { id: string; start: string; dogNames: string; salonName: string }) {
  if (isWeb) return [];
  if (!(await ensureNotificationPermission())) return [];
  const start = new Date(a.start).getTime();
  const plan = [
    { at: start - 24 * 3600000, title: "Grooming tomorrow", body: `${a.dogNames} is booked in at ${a.salonName} tomorrow.` },
    { at: start - 2 * 3600000, title: "Grooming in 2 hours", body: `See you soon! ${a.dogNames} is booked in at ${a.salonName}.` },
  ].filter((p) => p.at > Date.now() + 60000);
  const ids: string[] = [];
  for (const p of plan) {
    ids.push(
      await Notifications.scheduleNotificationAsync({
        content: { title: p.title, body: p.body, data: { url: `/appointment/${a.id}` } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(p.at), channelId: "reminders" },
      }),
    );
  }
  return ids;
}

export async function cancelReminders(ids: string[] | undefined) {
  if (isWeb || !ids?.length) return;
  await Promise.all(ids.map((i) => Notifications.cancelScheduledNotificationAsync(i).catch(() => {})));
}
