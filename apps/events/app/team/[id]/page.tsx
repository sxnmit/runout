import { Suspense } from "react";
import TeamDirector from "@/components/team-director";

export default function Page() {
  return (
    <Suspense fallback={<main className="app" />}>
      <TeamDirector />
    </Suspense>
  );
}
