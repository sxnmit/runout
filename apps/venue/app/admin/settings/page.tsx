import type { Metadata } from "next";
import { PageHead, Placeholder } from "@/components/page";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <>
      <PageHead title="Settings" parent={{ href: "/admin", label: "Admin" }} />
      <Placeholder>Your hall&apos;s name, opening hours, currency and tax.</Placeholder>
    </>
  );
}
