import type { Metadata, Viewport } from "next";
import "@runout/ui/theme";
import "./globals.css";
import { ThemeInit } from "@runout/ui";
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
        <VenueShell>{children}</VenueShell>
      </body>
    </html>
  );
}
