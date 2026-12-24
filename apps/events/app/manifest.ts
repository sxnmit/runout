import type { MetadataRoute } from "next";
import kit from "@runout/ui/kit.json";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Runout",
    short_name: "Runout",
    description: "Run pool tournaments from your phone.",
    start_url: "/",
    display: "standalone",
    background_color: kit.color.ground,
    theme_color: kit.color.ground,
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
