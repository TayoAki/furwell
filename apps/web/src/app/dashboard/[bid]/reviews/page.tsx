"use client";
import { Star } from "lucide-react";
import { useState } from "react";
import { useApi, useBusiness } from "@/components/business";
import { Button, Card, Empty, PageHeader, Textarea } from "@/components/ui";
import { api } from "@/lib/api";

export default function Reviews() {
  const { business, can } = useBusiness();
  const list = useApi(`/businesses/${business.id}/reviews`);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const rows: any[] = list.data?.reviews ?? [];
  return (
    <>
      <PageHeader title="Reviews" sub={business.ratingCount ? `${business.ratingAvg?.toFixed(1)} average from ${business.ratingCount} review${business.ratingCount === 1 ? "" : "s"} · shown on your booking page and in the marketplace` : "Review requests go out automatically after visits."} />
      {rows.length === 0 ? <Empty>No reviews yet.</Empty> : (
        <div className="space-y-3">
          {rows.map((r) => (
            <Card key={r.id} className="space-y-2 p-4 text-sm">
              <div className="flex items-center justify-between"><span className="flex">{[1, 2, 3, 4, 5].map((s) => <Star key={s} size={16} className={s <= r.rating ? "fill-ink text-ink" : "text-line-strong"} />)}</span><span className="text-muted">{r.author} · {new Date(r.createdAt).toLocaleDateString()}</span></div>
              {r.body && <p>{r.body}</p>}
              {r.reply ? <p className="rounded-lg bg-tint p-3"><span className="font-semibold">Your reply:</span> {r.reply}</p> : can("manage") && (
                <div className="flex gap-2"><Textarea rows={2} placeholder="Write a public reply" value={draft[r.id] ?? ""} onChange={(e) => setDraft({ ...draft, [r.id]: e.target.value })} /><Button disabled={!draft[r.id]?.trim()} onClick={async () => { await api("POST", `/businesses/${business.id}/reviews/${r.id}/reply`, { reply: draft[r.id] }); list.reload(); }}>Reply</Button></div>
              )}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
