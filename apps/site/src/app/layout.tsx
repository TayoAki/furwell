import type { Metadata } from "next";
import { Inter, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const jakarta = Plus_Jakarta_Sans({ variable: "--font-jakarta", subsets: ["latin"], weight: ["600", "700", "800"] });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3001"),
  title: "Furwell: software for grooming, boarding, daycare and pooper-scooper businesses",
  description: "Online booking, scheduling, routes, texting, payments and an AI assistant that does the busywork. Start a 14-day free trial.",
  openGraph: { title: "Furwell: your front desk, on autopilot", description: "One app for grooming salons, mobile vans, boarding, daycare and pooper scoopers.", images: ["/shots/01-calendar.jpg"] },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${jakarta.variable} antialiased`}>
      <body>{children}</body>
    </html>
  );
}
