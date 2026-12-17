import type { Metadata } from "next";
import MySignups from "@/components/my-signups";

export const metadata: Metadata = { title: "My sign-ups · Runout" };

export default function Page() {
  return <MySignups />;
}
