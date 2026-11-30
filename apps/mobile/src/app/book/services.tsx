import { router } from "expo-router";
import { useRef, useState } from "react";
import { View, type ScrollViewInstance } from "react-native";
import { Button } from "@/components/ui/Button";
import { Chip, ChipRow } from "@/components/ui/Chip";
import { Screen } from "@/components/ui/Screen";
import { ScreenTitle } from "@/components/ui/ScreenTitle";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { ServiceCard } from "@/components/ui/ServiceCard";
import { StickyFooter } from "@/components/ui/StickyFooter";
import { TopBar } from "@/components/ui/TopBar";
import { SIZE_LABEL } from "@/lib/catalog";
import { duration, lineItems, listNames, money, totals } from "@/lib/format";
import { useApp } from "@/state/app";
import { colors, SIDE } from "@/theme/tokens";

export default function BookServices() {
  const { dogs, draft, setDraft, catalog } = useApp();
  const [active, setActive] = useState(catalog.categories[0]?.id);
  const scroll = useRef<ScrollViewInstance>(null);
  const offsets = useRef<Record<string, number>>({});
  const chosen = dogs.filter((d) => draft.dogIds.includes(d.id));
  const t = totals(lineItems(chosen, draft.serviceIds, catalog.services));
  const n = draft.serviceIds.length;

  const priceFor = (sid: string) => {
    const tt = totals(lineItems(chosen, [sid], catalog.services));
    const meta = chosen.length === 1 ? `${duration(tt.durationMin)} · ${SIZE_LABEL[chosen[0].size]} dog` : `${duration(tt.durationMin)} · for ${listNames(chosen.map((d) => d.name))}`;
    return { price: money(tt.price), meta };
  };

  const toggle = (id: string) => setDraft({ serviceIds: draft.serviceIds.includes(id) ? draft.serviceIds.filter((x) => x !== id) : [...draft.serviceIds, id], slot: null });
  const jump = (id: string) => { setActive(id); scroll.current?.scrollTo({ y: Math.max(0, (offsets.current[id] ?? 0) - 64), animated: true }); };

  return (
    <Screen
      scrollRef={scroll}
      stickyHeaderIndices={[1]}
      header={<TopBar close="/" />}
      footer={n > 0 ? (
        <StickyFooter animate total={money(t.price)} caption={`${n} service${n > 1 ? "s" : ""} · ${duration(t.durationMin)}`}>
          <Button arrow onPress={() => router.push("/book/time")}>Continue</Button>
        </StickyFooter>
      ) : null}
    >
      <ScreenTitle>Select services</ScreenTitle>
      <View style={{ backgroundColor: colors.surfaceAlt, paddingVertical: 12 }}>
        <ChipRow>
          {catalog.categories.map((c) => <Chip key={c.id} selected={active === c.id} onPress={() => jump(c.id)}>{c.name}</Chip>)}
        </ChipRow>
      </View>
      {catalog.categories.map((c) => (
        <View key={c.id} onLayout={(e) => { offsets.current[c.id] = e.nativeEvent.layout.y; }}>
          <SectionLabel style={{ marginTop: 20 }}>{c.name}</SectionLabel>
          <View style={{ marginHorizontal: SIDE, gap: 12 }}>
            {catalog.services.filter((s) => s.categoryIds.includes(c.id)).map((s) => {
              const p = priceFor(s.id);
              return <ServiceCard key={s.id} name={s.name} meta={p.meta} description={s.description} price={p.price} selected={draft.serviceIds.includes(s.id)} onToggle={() => toggle(s.id)} />;
            })}
          </View>
        </View>
      ))}
    </Screen>
  );
}
