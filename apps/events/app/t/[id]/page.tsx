import { Suspense } from "react";
import Director from "@/components/director";

export default function Page() {
  return (
    <Suspense fallback={<main className="app" />}>
      <Director />
    </Suspense>
  );
}
