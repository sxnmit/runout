import type { Metadata, Viewport } from "next";
import "@runout/ui/theme";
import "./globals.css";
import { ThemeInit, themeScript } from "@runout/ui";
import { ServiceWorker } from "@/components/service-worker";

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
      <head>
        {/* A saved Light or Dark choice applies before the page draws, so it never flashes. */}
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <ThemeInit />
        <ServiceWorker />
        {children}
      </body>
    </html>
  );
}
