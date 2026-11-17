"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

const CACHE = "runout-v1"; // Keep in step with public/sw.js.

/**
 * Registers the service worker and makes sure the page you are on can be
 * reloaded offline. In-app navigation does not fetch a page's HTML, so the
 * worker would never see it: this stores it explicitly.
 */
export function ServiceWorker() {
  const pathname = usePathname();

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // No service worker just means no offline reload. The app itself is unaffected.
    });
  }, []);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("caches" in window) || !navigator.onLine) return;
    let cancelled = false;
    (async () => {
      try {
        const cache = await caches.open(CACHE);
        if (cancelled) return;
        // Build files fetched before the worker took control were not cached by it.
        const assets = performance
          .getEntriesByType("resource")
          .map((entry) => entry.name)
          .filter((name) => name.startsWith(window.location.origin) && name.includes("/_next/static/"));
        await Promise.allSettled([cache.add(pathname), ...assets.map(async (a) => (await cache.match(a)) ?? cache.add(a))]);
      } catch {
        // Storage full or blocked: offline reload will not work, nothing else changes.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  return null;
}
