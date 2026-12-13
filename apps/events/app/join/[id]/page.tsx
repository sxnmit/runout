import { Suspense } from "react";
import Join from "@/components/join";

export default function Page() {
  return (
    <Suspense fallback={<main className="app" />}>
      <Join />
    </Suspense>
  );
}
