import type { MetadataRoute } from "next";

/** Makes the app installable on a phone or desktop ("Add to home screen"). There is no offline mode: it needs the network. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Auction Desk",
    short_name: "Auction Desk",
    start_url: "/dashboard",
    display: "standalone",
    background_color: "#f8fafc",
    theme_color: "#1e3a8a",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}
