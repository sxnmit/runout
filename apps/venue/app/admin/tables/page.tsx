import type { Metadata } from "next";
import { PageHead, Placeholder } from "@/components/page";

export const metadata: Metadata = { title: "Tables" };

export default function TablesPage() {
  return (
    <>
      <PageHead title="Tables" parent={{ href: "/admin", label: "Admin" }} />
      <Placeholder>Your tables: their names, sizes and which ones are in service.</Placeholder>
    </>
  );
}
