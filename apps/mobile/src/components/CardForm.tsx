import { CreditCard } from "lucide-react-native";
import { View } from "react-native";
import { colors } from "@/theme/tokens";
import { TextField } from "./ui/TextField";
import { Text } from "./ui/Text";

export interface CardValue { name: string; number: string; exp: string; cvc: string }
export const emptyCard = (): CardValue => ({ name: "", number: "", exp: "", cvc: "" });

export function validateCard(c: CardValue) {
  const digits = c.number.replace(/\D/g, "");
  const m = /^(\d{2}) \/ (\d{2})$/.exec(c.exp);
  const month = m ? Number(m[1]) : 0;
  const year = m ? 2000 + Number(m[2]) : 0;
  const now = new Date();
  const expired = !!m && (year < now.getFullYear() || (year === now.getFullYear() && month < now.getMonth() + 1));
  return {
    errors: {
      name: c.name.trim() ? undefined : "Add the name on the card",
      number: digits.length >= 15 ? undefined : "Enter a valid card number",
      exp: !m || month < 1 || month > 12 ? "Use MM / YY" : expired ? "This card has expired" : undefined,
      cvc: c.cvc.length >= 3 ? undefined : "3 or 4 digits",
    },
    parsed: { number: digits, expMonth: month, expYear: year },
  };
}

const fmtNumber = (v: string) => v.replace(/\D/g, "").slice(0, 16).replace(/(.{4})/g, "$1 ").trim();
const fmtExp = (v: string) => { const d = v.replace(/\D/g, "").slice(0, 4); return d.length > 2 ? `${d.slice(0, 2)} / ${d.slice(2)}` : d; };

/** Demo-mode card entry. In Stripe mode the card is entered in Stripe's PaymentSheet instead. */
export function CardForm({ value, onChange, showErrors }: { value: CardValue; onChange: (v: CardValue) => void; showErrors: boolean }) {
  const { errors } = validateCard(value);
  const err = (k: keyof typeof errors) => (showErrors ? errors[k] : undefined);
  return (
    <View style={{ gap: 16 }}>
      <TextField label="Name on card" autoComplete="name" textContentType="name" placeholder="Full name" value={value.name} onChangeText={(name) => onChange({ ...value, name })} error={err("name")} />
      <TextField label="Card number" autoComplete="cc-number" keyboardType="number-pad" placeholder="1234 1234 1234 1234" trailing={<CreditCard size={18} color={colors.textMuted} />} value={value.number} onChangeText={(n) => onChange({ ...value, number: fmtNumber(n) })} error={err("number")} />
      <View style={{ flexDirection: "row", gap: 12 }}>
        <TextField style={{ flex: 1, minWidth: 0 }} label="Expiry" autoComplete="cc-exp" keyboardType="number-pad" placeholder="MM / YY" value={value.exp} onChangeText={(e) => onChange({ ...value, exp: fmtExp(e) })} error={err("exp")} />
        <TextField style={{ flex: 1, minWidth: 0 }} label="Security code" autoComplete="cc-csc" keyboardType="number-pad" placeholder="123" secureTextEntry value={value.cvc} onChangeText={(c) => onChange({ ...value, cvc: c.replace(/\D/g, "").slice(0, 4) })} error={err("cvc")} />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text variant="caption" tone="muted">Demo mode: use 4242 4242 4242 4242. 4000 0000 0000 0002 declines.</Text>
      </View>
    </View>
  );
}
