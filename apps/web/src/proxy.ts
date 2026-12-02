import { NextResponse, type NextRequest } from "next/server";

/**
 * Businesses' own domains: www.theirbusiness.com/ shows /s/<slug>, /start shows the sign-up.
 * Furwell's own hosts (Railway, localhost, APP_HOSTS) pass straight through.
 */
const API = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000").replace(/\/$/, "");
const OWN = (process.env.APP_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
const cache = new Map<string, { slug: string | null; at: number }>();

const isOwnHost = (host: string) => !host || host === "localhost" || host.endsWith(".railway.app") || host.endsWith(".railway.internal") || /^[\d.]+$/.test(host) || OWN.includes(host);

async function slugFor(host: string) {
  const hit = cache.get(host);
  if (hit && Date.now() - hit.at < 60_000) return hit.slug;
  let slug: string | null = null;
  try {
    const res = await fetch(`${API}/public/domains/resolve?host=${encodeURIComponent(host)}`, { cache: "no-store" });
    if (res.ok) slug = ((await res.json()) as { slug: string }).slug;
  } catch { /* API unreachable: treat as unknown for now */ }
  cache.set(host, { slug, at: Date.now() });
  return slug;
}

export async function proxy(req: NextRequest) {
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").split(":")[0]!.toLowerCase();
  if (isOwnHost(host)) return NextResponse.next();
  const slug = await slugFor(host);
  if (!slug) return NextResponse.next();
  const { pathname } = req.nextUrl;
  // Customer pages work on the business's own domain too: account, sign-in and invoice links.
  if (["/s/", "/b/", "/q/", "/gift", "/account/", "/i/", "/r/"].some((p) => pathname.startsWith(p)) || pathname === "/login") return NextResponse.next();
  const url = req.nextUrl.clone();
  if (pathname === "/" || pathname === "") url.pathname = `/s/${slug}`;
  else if (pathname === "/start") url.pathname = `/s/${slug}/start`;
  else if (pathname === "/quote") url.pathname = `/s/${slug}/quote`;
  else if (pathname === "/book") url.pathname = `/b/${slug}`;
  else if (pathname === "/account") url.pathname = `/account/${slug}`;
  else return NextResponse.redirect(new URL("/", req.url));
  return NextResponse.rewrite(url);
}

export const config = {
  // Skip Next internals and files with an extension (images, embed.js, favicon).
  matcher: ["/((?!_next/|api/|.*\\.[a-zA-Z0-9]+$).*)"],
};
