import type { MetadataRoute } from "next";

/** Lets phones and computers install Pursuit as an app. Static: it holds no user data, so it is built once and cached. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Pursuit",
    short_name: "Pursuit",
    description: "Leads, follow-ups and the WhatsApp send queue.",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#e9f0ee",
    theme_color: "#0f766e",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
