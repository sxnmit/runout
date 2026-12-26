import { Suspense } from "react";
import RunAgain from "@/components/run-again";

export default function Page() {
  return (
    <Suspense fallback={<main className="app" />}>
      <RunAgain />
    </Suspense>
  );
}
