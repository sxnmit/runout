import type { Metadata, Viewport } from "next";
import "@runout/ui/theme";
import "./globals.css";
import "./numbers.css";
import "./tailwind.css";
import kit from "@runout/ui/kit.json";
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
  // One dark theme: the browser bar is the page ground (kit.json mirrors theme.css).
  themeColor: kit.color.ground,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <ServiceWorker />
        {children}
      </body>
    </html>
  );
}
