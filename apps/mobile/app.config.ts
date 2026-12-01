import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * App config. Values that change per environment come from .env (see .env.example).
 * Changing a plugin option needs a new native build (`npx expo run:ios` / `eas build`).
 */
export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "Fetch & Fluff",
  slug: "fetch-fluff",
  version: "1.0.0",
  orientation: "portrait",
  icon: "./assets/images/icon.png",
  scheme: "fetchfluff",
  userInterfaceStyle: "light",
  ios: {
    bundleIdentifier: process.env.IOS_BUNDLE_ID ?? "com.fetchfluff.app",
    supportsTablet: false,
    icon: "./assets/expo.icon",
    infoPlist: {
      NSCalendarsUsageDescription: "Add your grooming appointments to your calendar.",
      NSPhotoLibraryUsageDescription: "Choose a photo of your dog for their profile.",
      CFBundleAllowMixedLocalizations: true,
    },
  },
  android: {
    package: process.env.ANDROID_PACKAGE ?? "com.fetchfluff.app",
    adaptiveIcon: {
      backgroundColor: "#ffffff",
      foregroundImage: "./assets/images/android-icon-foreground.png",
      backgroundImage: "./assets/images/android-icon-background.png",
      monochromeImage: "./assets/images/android-icon-monochrome.png",
    },
    permissions: ["android.permission.SCHEDULE_EXACT_ALARM"],
    predictiveBackGestureEnabled: false,
  },
  web: { output: "single", favicon: "./assets/images/favicon.png" },
  plugins: [
    "expo-router",
    "expo-secure-store",
    "expo-font",
    ["expo-splash-screen", { backgroundColor: "#ffffff", image: "./assets/images/splash-icon.png", imageWidth: 76 }],
    ["expo-image-picker", { photosPermission: "Choose a photo of your dog for their profile.", cameraPermission: "Take pet photos and proof-of-service photos at a visit." }],
    ["expo-location", { locationWhenInUsePermission: "Work out your ETA when you text a client that you're on the way." }],
    ["expo-calendar", { calendarPermission: "Add your grooming appointments to your calendar." }],
    ["expo-notifications", { color: "#111111" }],
    [
      "@stripe/stripe-react-native",
      {
        merchantIdentifier: process.env.EXPO_PUBLIC_APPLE_MERCHANT_ID || [],
        enableGooglePay: true,
      },
    ],
  ],
  experiments: { typedRoutes: true, reactCompiler: true },
});
