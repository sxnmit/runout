import type { Metadata } from "next";
import { PageHead, Placeholder } from "@/components/page";

export const metadata: Metadata = { title: "Tabs" };

export default function TabsPage() {
  return (
    <>
      <PageHead title="Tabs" />
      <Placeholder>Open tabs for players and groups: table time, food and drinks, settled at the end of the night.</Placeholder>
    </>
  );
}
