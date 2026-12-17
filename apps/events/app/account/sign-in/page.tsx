import type { Metadata } from "next";
import { SignInForm } from "@/components/account";

export const metadata: Metadata = { title: "Sign in · Runout", robots: { index: false } };

export default function Page() {
  return <SignInForm />;
}
