import type { Metadata, Viewport } from "next";
import "@runout/ui/theme";
import "./globals.css";
import kit from "@runout/ui/kit.json";
import { VenueShell } from "@/components/shell";

export const metadata: Metadata = {
  title: { default: "Runout Venue", template: "%s · Runout Venue" },
  description: "The back office for your pool hall.",
  // Staff pages, not for search results.
  robots: { index: false, follow: false },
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
        <VenueShell>{children}</VenueShell>
      </body>
    </html>
  );
}
