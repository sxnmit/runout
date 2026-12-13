import Link from "next/link";
import { PageHead } from "@/components/page";

export default function NotFound() {
  return (
    <>
      <PageHead title="Nothing here" />
      <p className="muted">That page doesn&apos;t exist. Check the link, or go to the floor.</p>
      <Link className="eyebrow" href="/floor">
        Go to Floor
      </Link>
    </>
  );
}
