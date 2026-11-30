/** Design tokens from UI_SPEC.md §3 (neutral brand). Swap values here to rebrand. */
export const colors = {
  primary: "#111111",
  onPrimary: "#ffffff",
  surface: "#ffffff",
  surfaceAlt: "#f5f5f5",
  border: "#e5e5e5",
  borderStrong: "#c9cdd0",
  text: "#111111",
  textMuted: "#6b6b6b",
  textDisabled: "#c4c4c4",
  selectedTint: "#f0f0f0",
  success: "#1f7a4d",
  successTint: "#e6f4ec",
  warning: "#8a5a00",
  warningTint: "#fff6d6",
  danger: "#d92d20",
  dangerTint: "#fdecea",
  placeholder: "#e9e4dc",
  placeholderIcon: "#8b7f6e",
  disabledBg: "#d4d4d4",
  skeleton: "#ececec",
  inputPlaceholder: "#9a9a9a",
  backdrop: "rgba(0,0,0,0.4)",
} as const;

export const fonts = {
  regular: "Inter_400Regular",
  medium: "Inter_500Medium",
  semibold: "Inter_600SemiBold",
  bold: "Inter_700Bold",
  display: "PlusJakartaSans_700Bold",
} as const;

export const type = {
  display: { fontFamily: fonts.display, fontSize: 28, lineHeight: 34 },
  title: { fontFamily: fonts.display, fontSize: 22, lineHeight: 28 },
  heading: { fontFamily: fonts.display, fontSize: 20, lineHeight: 24 },
  section: { fontFamily: fonts.semibold, fontSize: 17, lineHeight: 22 },
  body: { fontFamily: fonts.medium, fontSize: 15, lineHeight: 20 },
  bodyStrong: { fontFamily: fonts.semibold, fontSize: 15, lineHeight: 20 },
  bodyRegular: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 22 },
  caption: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  captionStrong: { fontFamily: fonts.semibold, fontSize: 13, lineHeight: 18 },
  micro: { fontFamily: fonts.medium, fontSize: 11, lineHeight: 14 },
  dateNum: { fontFamily: fonts.display, fontSize: 22, lineHeight: 26 },
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, section: 32 } as const;
export const radius = { card: 12, input: 8, sheet: 20, pill: 999 } as const;
export const SIDE = 20;
