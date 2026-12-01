"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Card, Empty, ErrorText } from "@/components/ui";
import { api, errMsg, session } from "@/lib/api";

/** Every business this person is a customer of. One business goes straight to its page. */
export default function Accounts() {
  const router = useRouter();
  const [list, setList] = useState<any[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!session.get()) { router.replace("/login?next=/account"); return; }
    api("GET", "/public/me/account").then((r) => {
      if (r.businesses.length === 1) router.replace(`/account/${r.businesses[0].slug}`);
      else setList(r.businesses);
    }).catch((e) => setError(errMsg(e)));
  }, [router]);
  return (
    <main className="mx-auto max-w-xl px-5 py-12">
      <h1 className="font-display text-2xl font-bold">Your accounts</h1>
      <ErrorText error={error} />
      {list && !list.length && <div className="mt-6"><Empty>You&apos;re not a customer of any business on Furwell yet.</Empty></div>}
      <div className="mt-6 space-y-3">
        {list?.map((b) => (
          <Link key={b.slug} href={`/account/${b.slug}`} className="block">
            <Card className="flex items-center gap-3 p-4 hover:border-line-strong">
              {b.logoUrl ? <img src={b.logoUrl} alt="" className="h-10 w-10 rounded-lg object-cover" /> : <span className="grid h-10 w-10 place-items-center rounded-lg bg-ink font-bold text-white">{b.name[0]}</span>}
              <span className="font-semibold">{b.name}</span>
            </Card>
          </Link>
        ))}
      </div>
    </main>
  );
}
