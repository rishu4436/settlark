import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { headers } from "next/headers";
import { cookieToInitialState } from "wagmi";
import { TestnetBanner } from "@/components/banner";
import { Providers } from "@/components/providers";
import { wagmiConfig } from "@/lib/wagmi";
import "./globals.css";

const display = localFont({
  src: "./fonts/fraunces.woff2",
  display: "swap",
  variable: "--font-display",
  weight: "500 700",
  adjustFontFallback: "Times New Roman",
});

const sans = localFont({
  src: "./fonts/figtree.woff2",
  display: "swap",
  variable: "--font-sans",
  weight: "400 700",
});

const brand = localFont({
  src: "./fonts/sora.woff2",
  display: "swap",
  variable: "--font-brand",
  weight: "700",
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_ORIGIN ?? "https://settlark.vercel.app"),
  title: { default: "SETTLARK", template: "%s · SETTLARK" },
  description: "Money without boundaries. Settlement for invoices, checkouts, and capped workflows on Aevum testnet.",
  applicationName: "SETTLARK",
  openGraph: {
    type: "website",
    siteName: "SETTLARK",
    title: "SETTLARK · Money without boundaries.",
    description: "Bill anyone by @name. Get paid to your wallet. Aevum testnet.",
  },
  twitter: { card: "summary_large_image", title: "SETTLARK · Money without boundaries." },
};

export const viewport: Viewport = { themeColor: "#091712" };

const themeBoot = `try{var s=localStorage.getItem("sl-theme");var dark=s?s==="dark":window.matchMedia("(prefers-color-scheme: dark)").matches;if(dark)document.documentElement.dataset.theme="dark";}catch(e){}`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const headerList = await headers();
  const initialState = cookieToInitialState(wagmiConfig, headerList.get("cookie"));
  return (
    <html lang="en" className={`${display.variable} ${sans.variable} ${brand.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBoot }} />
      </head>
      <body>
        <a className="skip-link" href="#content">
          Skip to content
        </a>
        <Providers initialState={initialState}>
          <TestnetBanner />
          {children}
        </Providers>
      </body>
    </html>
  );
}
