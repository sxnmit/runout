import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter";
import "@fontsource-variable/space-grotesk";
import "./globals.css";
import { ServiceWorker } from "@/components/service-worker";
import { EnvironmentNotice, ThemeInit } from "@/components/ui";

export const metadata: Metadata = {
  title: "Runout",
  description: "Run pool tournaments from your phone.",
  appleWebApp: { capable: true, title: "Runout", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F6F7F9" },
    { media: "(prefers-color-scheme: dark)", color: "#0C0E12" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <ThemeInit />
        <ServiceWorker />
        <EnvironmentNotice />
        {children}
      </body>
    </html>
  );
}
