import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, View, type ScrollViewInstance } from "react-native";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Screen } from "@/components/ui/Screen";
import { Text } from "@/components/ui/Text";
import { TextField } from "@/components/ui/TextField";
import { Toast } from "@/components/ui/Toast";
import { TopBar } from "@/components/ui/TopBar";
import { pro, proError } from "@/pro/api";
import { usePro } from "@/pro/state";
import { colors, radius, SIDE } from "@/theme/tokens";

type Msg = { role: "user" | "assistant"; text: string; tools?: string[] };
const STARTERS = ["What does today look like?", "Fill tomorrow's gaps", "Any texts I should answer?", "How was last week?"];

/** Business mode → Assistant: chat with the AI operator and approve what it queued. */
export default function ProAssistant() {
  const { current } = usePro();
  const b = `/businesses/${current!.id}`;
  const [status, setStatus] = useState<any | null>(null);
  const [pending, setPending] = useState<any[]>([]);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: "danger" | "success" } | null>(null);
  const scroll = useRef<ScrollViewInstance | null>(null);
  const load = useCallback(async () => {
    try {
      const s = await pro("GET", `${b}/assistant/status`);
      setStatus(s);
      setPending(s.canApprove ? (await pro("GET", `${b}/assistant/actions?status=pending`)).actions : []);
    } catch (e) { setToast({ msg: proError(e), tone: "danger" }); }
  }, [b]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const send = async (m: string) => {
    if (!m.trim() || busy) return;
    setText(""); setBusy(true);
    setMsgs((x) => [...x, { role: "user", text: m }]);
    try {
      const r = await pro("POST", `${b}/assistant/chat`, { message: m, threadId });
      setThreadId(r.threadId);
      setMsgs((await pro("GET", `${b}/assistant/threads/${r.threadId}`)).messages);
      await load();
    } catch (e) { setToast({ msg: proError(e), tone: "danger" }); } finally { setBusy(false); setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50); }
  };
  const decide = async (id: string, approve: boolean) => {
    try { await pro("POST", `${b}/assistant/actions/${id}/decide`, { approve }); setToast({ msg: approve ? "Approved" : "Rejected", tone: "success" }); await load(); if (threadId) setMsgs((await pro("GET", `${b}/assistant/threads/${threadId}`)).messages); }
    catch (e) { setToast({ msg: proError(e), tone: "danger" }); }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Screen
        scrollRef={scroll}
        header={<TopBar title="Assistant" />}
        bottomPad={24}
        overlay={<Toast message={toast?.msg ?? null} tone={toast?.tone} onClose={() => setToast(null)} />}
        footer={
          <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-end", padding: SIDE, paddingBottom: SIDE + 8, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border }}>
            <View style={{ flex: 1 }}><TextField label="Message" value={text} onChangeText={setText} placeholder="Ask or tell it to do something" multiline multilineHeight={44} /></View>
            <Button loading={busy} disabled={!text.trim()} onPress={() => send(text)}>Send</Button>
          </View>
        }
      >
        {status && !status.available && <Card style={{ margin: SIDE }}><Text tone="muted">The assistant isn&apos;t switched on yet.</Text></Card>}
        {pending.length > 0 && (
          <View style={{ gap: 8, marginHorizontal: SIDE, marginTop: 8 }}>
            <Text variant="captionStrong">Waiting for your approval</Text>
            {pending.map((a) => (
              <Card key={a.id} style={{ gap: 8 }}>
                <Text>{a.summary}</Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Button style={{ flex: 1 }} onPress={() => decide(a.id, true)}>Approve</Button>
                  <Button style={{ flex: 1 }} variant="secondary" onPress={() => decide(a.id, false)}>Reject</Button>
                </View>
              </Card>
            ))}
          </View>
        )}
        {msgs.length === 0 && (
          <View style={{ gap: 8, margin: SIDE }}>
            <Text variant="title">How can I help today?</Text>
            {STARTERS.map((s) => (
              <Pressable key={s} accessibilityRole="button" onPress={() => send(s)} style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radius.card, padding: 12, backgroundColor: colors.surface }}>
                <Text>{s}</Text>
              </Pressable>
            ))}
          </View>
        )}
        <View style={{ gap: 10, marginHorizontal: SIDE, marginTop: 12 }}>
          {msgs.map((m, i) => (
            <View key={i} style={{ alignSelf: m.role === "user" ? "flex-end" : "flex-start", maxWidth: "88%", backgroundColor: m.role === "user" ? colors.text : colors.surface, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10, gap: 4 }}>
              {m.tools && m.tools.length > 0 && <Text variant="caption" tone="muted">Used {[...new Set(m.tools)].map((x) => x.replace(/_/g, " ").toLowerCase()).join(" · ")}</Text>}
              {!!m.text && <Text tone={m.role === "user" ? "inverse" : "default"}>{m.text}</Text>}
            </View>
          ))}
          {busy && <Text tone="muted">Working…</Text>}
        </View>
      </Screen>
    </KeyboardAvoidingView>
  );
}
