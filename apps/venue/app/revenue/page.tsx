import type { Metadata } from "next";
import { PageHead, Placeholder } from "@/components/page";

export const metadata: Metadata = { title: "Revenue" };

export default function RevenuePage() {
  return (
    <>
      <PageHead title="Revenue" />
      <Placeholder>Takings by day and week, from table time, the menu and tournaments.</Placeholder>
    </>
  );
}
