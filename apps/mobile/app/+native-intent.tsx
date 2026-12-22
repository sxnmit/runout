// Links from outside the app (a tapped link, the phone's own camera reading a QR code) pass
// through here before they open a screen: every event link goes to /open/<id>, which checks
// the event still exists. Native only; the web build routes by its own address.
import { systemPath } from "@/lib/links";

export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    return systemPath(path);
  } catch {
    // Throwing here can crash the app; an unreadable link opens Home.
    return "/";
  }
}
