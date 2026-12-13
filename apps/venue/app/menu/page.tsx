import type { Metadata } from "next";
import { PageHead, Placeholder } from "@/components/page";

export const metadata: Metadata = { title: "Menu" };

export default function MenuPage() {
  return (
    <>
      <PageHead title="Menu" />
      <Placeholder>The food and drinks you sell, with the prices staff add to a tab.</Placeholder>
    </>
  );
}
