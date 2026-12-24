// iOS fetches this file (no extension) to learn which app opens which links. It must be
// JSON, served without a redirect. A route instead of a file in public/ so it is sent
// as application/json.
import { appleAppSiteAssociation } from "@/lib/app-links";

export const dynamic = "force-static";

export function GET() {
  return Response.json(appleAppSiteAssociation());
}
