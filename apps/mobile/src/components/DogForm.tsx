import { Camera, PawPrint } from "lucide-react-native";
import { Image } from "expo-image";
import { useRef, useState } from "react";
import { ScrollView, StyleSheet, View, type ScrollViewInstance, type TextInputInstance } from "react-native";
import { SIZE_LABEL, sizeForWeight } from "@/lib/catalog";
import type { Dog } from "@/lib/types";
import { pickDogPhoto } from "@/services/device";
import { colors, radius, SIDE } from "@/theme/tokens";
import { ChoiceChips } from "./ui/ChoiceChips";
import { Press } from "./ui/Pressable";
import { Segmented } from "./ui/Segmented";
import { Text } from "./ui/Text";
import { TextField } from "./ui/TextField";

export type DogDraft = Partial<Omit<Dog, "weightLb" | "ageYears" | "ageMonths">> & { weight?: string; years?: string; months?: string };

export const dogToDraft = (d: Dog): DogDraft => ({ ...d, weight: String(d.weightLb), years: d.ageYears?.toString(), months: d.ageMonths?.toString() });

export function validateDog(f: DogDraft) {
  const w = Number(f.weight);
  const rabies = f.rabiesExpiry?.trim();
  return {
    name: f.name?.trim() ? undefined : "Add your dog's name",
    weight: !f.weight || !Number.isFinite(w) || w <= 0 || w > 250 ? "Enter weight in pounds" : undefined,
    rabiesExpiry: rabies && !/^\d{4}-\d{2}-\d{2}$/.test(rabies) ? "Use YYYY-MM-DD" : undefined,
  };
}

export function draftToDog(f: DogDraft): Omit<Dog, "id"> {
  const w = Number(f.weight);
  return {
    name: f.name!.trim(),
    breed: f.breed?.trim() || "Breed not set",
    weightLb: w,
    size: sizeForWeight(w),
    photoUri: f.photoUri,
    ageYears: f.years ? Number(f.years) : undefined,
    ageMonths: f.months ? Number(f.months) : undefined,
    sex: f.sex,
    coat: f.coat,
    matting: f.matting,
    okWithDogs: f.okWithDogs,
    okWithDryer: f.okWithDryer,
    handlingNotes: f.handlingNotes,
    rabiesExpiry: f.rabiesExpiry?.trim() || undefined,
    vetInfo: f.vetInfo,
  };
}

function Section({ icon, title, sub, children }: { icon?: boolean; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <View style={{ marginTop: 24 }}>
      <View style={{ marginHorizontal: SIDE, marginBottom: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {icon ? <PawPrint size={20} color={colors.text} /> : null}
          <Text variant="heading" accessibilityRole="header">{title}</Text>
        </View>
        {sub ? <Text variant="caption" tone="muted" style={{ marginTop: 4 }}>{sub}</Text> : null}
      </View>
      <View style={styles.group}>{children}</View>
    </View>
  );
}

export function DogForm({ value, onChange, showErrors, scrollRef, footer }: { value: DogDraft; onChange: (v: DogDraft) => void; showErrors: boolean; scrollRef?: React.RefObject<ScrollViewInstance | null>; footer?: React.ReactNode }) {
  const set = (p: Partial<DogDraft>) => onChange({ ...value, ...p });
  const errors = validateDog(value);
  const show = (k: keyof typeof errors) => (showErrors ? errors[k] : undefined);
  const nameRef = useRef<TextInputInstance>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const w = Number(value.weight);

  const choosePhoto = async () => {
    setPhotoError(null);
    try {
      const uri = await pickDogPhoto();
      if (uri) set({ photoUri: uri });
    } catch {
      setPhotoError("Couldn't open your photos. Check photo access in Settings.");
    }
  };

  return (
    <ScrollView ref={scrollRef} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 48 }} style={{ backgroundColor: colors.surfaceAlt }}>
      <View style={styles.photo}>
        {value.photoUri ? (
          <Image source={{ uri: value.photoUri }} style={StyleSheet.absoluteFill} contentFit="cover" />
        ) : (
          <>
            <PawPrint size={120} color="#1c2a35" style={{ position: "absolute", top: -16, left: -24, opacity: 0.06, transform: [{ rotate: "-20deg" }] }} />
            <PawPrint size={90} color="#1c2a35" style={{ position: "absolute", right: 16, bottom: -24, opacity: 0.06, transform: [{ rotate: "15deg" }] }} />
          </>
        )}
        <Press accessibilityRole="button" accessibilityLabel={value.photoUri ? "Change photo" : "Add photo"} onPress={choosePhoto} style={styles.photoBtn}>
          <Camera size={16} color={colors.text} />
          <Text variant="body">{value.photoUri ? "Change photo" : "Add photo"}</Text>
        </Press>
      </View>
      {photoError ? <Text variant="caption" tone="danger" style={{ marginHorizontal: SIDE, marginTop: 8 }}>{photoError}</Text> : null}

      <Section icon title="Dog details" sub="Tell your groomer about your dog">
        <TextField ref={nameRef} label="Name" value={value.name ?? ""} onChangeText={(name) => set({ name })} error={show("name")} autoCapitalize="words" />
        <TextField label="Weight (lb)" keyboardType="decimal-pad" value={value.weight ?? ""} onChangeText={(weight) => set({ weight })} error={show("weight")}
          helper={value.weight && !errors.weight ? `Size: ${SIZE_LABEL[sizeForWeight(w)]} (used for pricing)` : undefined} />
        <View style={{ flexDirection: "row", gap: 24 }}>
          <TextField style={{ flex: 1 }} label="Age (years)" keyboardType="number-pad" placeholder="Years" value={value.years ?? ""} onChangeText={(years) => set({ years: years.replace(/\D/g, "") })} />
          <TextField style={{ flex: 1 }} label="Age (months)" keyboardType="number-pad" placeholder="Months" value={value.months ?? ""} onChangeText={(months) => set({ months: months.replace(/\D/g, "").slice(0, 2) })} />
        </View>
        <Segmented label="Sex" value={value.sex} onChange={(sex) => set({ sex })} options={[{ value: "male", label: "Male" }, { value: "female", label: "Female" }]} />
        <TextField label="Breed(s)" helper="If mixed, add 'Mixed' too." value={value.breed ?? ""} onChangeText={(breed) => set({ breed })} />
      </Section>

      <Section title="Coat & grooming">
        <ChoiceChips label="Coat type" value={value.coat} onChange={(coat) => set({ coat })} options={["Short", "Double", "Curly", "Wire", "Long & silky"]} />
        <ChoiceChips label="Matting right now?" value={value.matting} onChange={(matting) => set({ matting })} options={["Yes", "No", "Not sure"]} />
      </Section>

      <Section title="Temperament">
        <ChoiceChips label="Okay with other dogs?" value={value.okWithDogs} onChange={(okWithDogs) => set({ okWithDogs })} options={["Yes", "No", "Not sure"]} />
        <ChoiceChips label="Okay with the dryer?" value={value.okWithDryer} onChange={(okWithDryer) => set({ okWithDryer })} options={["Yes", "Nervous", "Not sure"]} />
        <TextField label="Handling notes" multiline placeholder="Sensitive paws, nervous with nail trims…" value={value.handlingNotes ?? ""} onChangeText={(handlingNotes) => set({ handlingNotes })} />
      </Section>

      <Section title="Health">
        <TextField label="Rabies vaccine expiry" placeholder="YYYY-MM-DD" keyboardType="numbers-and-punctuation" value={value.rabiesExpiry ?? ""} onChangeText={(rabiesExpiry) => set({ rabiesExpiry })} error={show("rabiesExpiry")} />
        <TextField label="Vet info" multiline placeholder="Vet name, clinic and phone" value={value.vetInfo ?? ""} onChangeText={(vetInfo) => set({ vetInfo })} />
      </Section>
      {footer}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  photo: { height: 140, backgroundColor: "#e7ebee", alignItems: "center", justifyContent: "center", overflow: "hidden" },
  photoBtn: { height: 40, paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: "#fff", flexDirection: "row", alignItems: "center", gap: 8 },
  group: { marginHorizontal: 16, borderRadius: radius.card, backgroundColor: colors.surface, padding: 20, gap: 20 },
});
