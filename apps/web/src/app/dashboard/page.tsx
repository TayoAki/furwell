"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, Card } from "@/components/ui";
import { errMsg, api, session } from "@/lib/api";

export default function Businesses() {
  const router = useRouter();
  const [list, setList] = useState<{ id: string; name: string; role: string }[] | null>(null);
  useEffect(() => {
    if (!session.get()) return router.replace("/login");
    api("GET", "/me").then((r) => {
      if (r.businesses.length === 0) router.replace("/onboarding");
      else if (r.businesses.length === 1) router.replace(`/dashboard/${r.businesses[0].id}`);
      else setList(r.businesses);
    });
  }, [router]);
  if (!list) return null;
  return (
    <main className="mx-auto max-w-md space-y-3 p-6 py-12">
      <h1 className="font-display text-2xl font-bold">Choose a business</h1>
      {list.map((b) => (
        <Link key={b.id} href={`/dashboard/${b.id}`}><Card className="flex justify-between p-4 hover:bg-tint"><span className="font-semibold">{b.name}</span><span className="text-sm capitalize text-muted">{b.role.replace("_", " ")}</span></Card></Link>
      ))}
      <Orgs businesses={list} />
      <Button variant="secondary" className="w-full" onClick={() => router.push("/onboarding")}>Add another business</Button>
    </main>
  );
}

/** Multi-location: group owned businesses into an organization and open its rollup. */
function Orgs({ businesses }: { businesses: any[] }) {
  const [orgs, setOrgs] = useState<any[]>([]);
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api("GET", "/orgs").then((r) => setOrgs(r.orgs)).catch(() => {}); }, []);
  const owned = businesses.filter((b) => b.role === "owner" && !b.viaOrg);
  return (
    <div className="space-y-2 pt-4">
      {orgs.map((o) => <Link key={o.id} href={`/dashboard/org/${o.id}`}><Card className="flex justify-between p-4 hover:bg-tint"><span className="font-semibold">{o.name}</span><span className="text-sm text-muted">All locations →</span></Card></Link>)}
      {orgs.length === 0 && owned.length > 1 && (
        <Card className="space-y-2 p-4 text-sm">
          <p className="font-semibold">Run several locations?</p>
          <p className="text-muted">Group them to see every location's numbers side by side and give managers access to all of them.</p>
          <div className="flex gap-2"><input className="h-9 flex-1 rounded-lg border border-line px-3" placeholder="Company name" value={name} onChange={(e) => setName(e.target.value)} />
            <Button disabled={name.length < 2} onClick={async () => { try { const r = await api("POST", "/orgs", { name, businessIds: owned.map((b) => b.id) }); setOrgs([r.org]); } catch (e) { setErr(errMsg(e)); } }}>Group</Button></div>
          {err && <p className="text-danger">{err}</p>}
        </Card>
      )}
    </div>
  );
}
