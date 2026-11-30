import type { LucideIcon } from "lucide-react-native";
import { colors } from "@/theme/tokens";
import { Button } from "./Button";
import { Card } from "./Card";
import { Text } from "./Text";

export function EmptyState({ icon: Icon, title, body, action, onAction }: { icon: LucideIcon; title: string; body: string; action?: string; onAction?: () => void }) {
  return (
    <Card style={{ alignItems: "center", paddingVertical: 32, paddingHorizontal: 24 }}>
      <Icon size={40} strokeWidth={1.5} color={colors.text} />
      <Text variant="section" style={{ marginTop: 12, textAlign: "center" }}>{title}</Text>
      <Text variant="caption" tone="muted" style={{ marginTop: 4, textAlign: "center" }}>{body}</Text>
      {action ? <Button variant="secondary" onPress={onAction} style={{ marginTop: 20 }}>{action}</Button> : null}
    </Card>
  );
}
