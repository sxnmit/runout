// Android fetches this file to check that the app may open this site's links.
import { assetLinks } from "@/lib/app-links";

export const dynamic = "force-static";

export function GET() {
  return Response.json(assetLinks());
}
