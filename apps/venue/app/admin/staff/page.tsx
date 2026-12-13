import type { Metadata } from "next";
import { PageHead, Placeholder } from "@/components/page";

export const metadata: Metadata = { title: "Staff" };

export default function StaffPage() {
  return (
    <>
      <PageHead title="Staff" parent={{ href: "/admin", label: "Admin" }} />
      <Placeholder>Who works at the hall and what each person can do.</Placeholder>
    </>
  );
}
