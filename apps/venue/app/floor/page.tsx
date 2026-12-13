import type { Metadata } from "next";
import { PageHead, Placeholder } from "@/components/page";

export const metadata: Metadata = { title: "Floor" };

export default function FloorPage() {
  return (
    <>
      <PageHead title="Floor" />
      <Placeholder>Every table, who is on it and for how long. Start and stop table time from here.</Placeholder>
    </>
  );
}
