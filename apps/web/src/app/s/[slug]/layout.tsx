import Script from "next/script";
import { SiteAnalytics } from "./analytics";

const API = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000").replace(/\/$/, "");

/** Shared by the site and its sign-up: built-in analytics plus the owner's optional Google Analytics / Meta Pixel. */
export default async function SiteLayout({ children, params }: { children: React.ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const res = await fetch(`${API}/public/sites/${encodeURIComponent(slug)}?preview=1`, { next: { revalidate: 60 } }).catch(() => null);
  const site = res?.ok ? ((await res.json()) as { site: { ga4Id: string | null; metaPixelId: string | null } }).site : null;
  return (
    <>
      <SiteAnalytics slug={slug} />
      {site?.ga4Id && /^G-[A-Z0-9]{4,12}$/.test(site.ga4Id) && (<>
        <Script src={`https://www.googletagmanager.com/gtag/js?id=${site!.ga4Id}`} strategy="afterInteractive" />
        <Script id="ga4" strategy="afterInteractive">{`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}if(location.search.indexOf('preview=1')<0){gtag('js',new Date());gtag('config','${site!.ga4Id}');}`}</Script>
      </>)}
      {site?.metaPixelId && /^\d{8,20}$/.test(site.metaPixelId) && (
        <Script id="meta-pixel" strategy="afterInteractive">{`!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');if(location.search.indexOf('preview=1')<0){fbq('init','${site!.metaPixelId}');fbq('track','PageView');}`}</Script>
      )}
      {children}
    </>
  );
}
