import { Suspense } from "react";
import Live from "@/components/live";

export default function Page() {
  return (
    <Suspense fallback={<main className="app wide" />}>
      <Live />
    </Suspense>
  );
}
