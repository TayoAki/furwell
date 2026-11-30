import { View } from "react-native";
import { Avatar } from "./Avatar";
import { Text } from "./Text";
import { Toggle } from "./Toggle";

interface Props { title: string; lines: string[]; value: boolean; onChange: (v: boolean) => void; photoUri?: string }

export function ListRowToggle({ title, lines, value, onChange, photoUri }: Props) {
  return (
    <View style={{ minHeight: 72, paddingVertical: 12, flexDirection: "row", alignItems: "center", gap: 12 }}>
      <Avatar name={title} uri={photoUri} />
      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong">{title}</Text>
        {lines.map((l) => <Text key={l} variant="caption" tone="muted">{l}</Text>)}
      </View>
      <Toggle value={value} onChange={onChange} label={`Include ${title}`} />
    </View>
  );
}
