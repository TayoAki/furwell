import * as Location from "expo-location";
import { Linking, Platform } from "react-native";

export type Point = { lat: number; lng: number };

/** Where the phone is now, for an ETA. Null when permission is refused or it takes too long. */
export async function currentLocation(): Promise<Point | null> {
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (!perm.granted) return null;
    const last = await Location.getLastKnownPositionAsync({ maxAge: 5 * 60_000 });
    const pos = last ?? (await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<null>((r) => setTimeout(() => r(null), 6000)),
    ]));
    return pos ? { lat: pos.coords.latitude, lng: pos.coords.longitude } : null;
  } catch {
    return null;
  }
}

/** Turn-by-turn to one stop in the phone's maps app (Apple Maps on iOS, Google Maps elsewhere). */
export function navigateTo(point: Point | null, address: string | null) {
  const dest = point ? `${point.lat},${point.lng}` : encodeURIComponent(address ?? "");
  if (!dest) return;
  const url = Platform.OS === "ios" ? `maps://?daddr=${dest}&dirflg=d` : `https://www.google.com/maps/dir/?api=1&destination=${dest}&travelmode=driving`;
  Linking.openURL(url).catch(() => Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${dest}`));
}

/** Opens the phone's messages app with the text filled in. */
export const smsCompose = (phone: string, body: string) => Linking.openURL(`sms:${phone}${Platform.OS === "ios" ? "&" : "?"}body=${encodeURIComponent(body)}`);

export const isMobileKind = (kind?: string) => kind === "mobile" || kind === "hybrid" || kind === "scooper";
