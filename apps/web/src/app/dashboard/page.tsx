"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, Card } from "@/components/ui";
import { api, session } from "@/lib/api";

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
      <Button variant="secondary" className="w-full" onClick={() => router.push("/onboarding")}>Add another business</Button>
    </main>
  );
}
