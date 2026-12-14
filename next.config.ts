import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  experimental: {
    serverActions: { bodySizeLimit: "8mb" },
    // dynamic: reuse pages visited in the last 30 s when navigating back and forth (instant tab switches).
    // static: how long a page warmed in the background (RouteWarmer, full prefetch) may be shown on tap;
    // older than that it is fetched again, so a warmed page never shows numbers more than a minute old.
    // Server actions that change data call revalidatePath(), which clears both at once.
    staleTimes: { dynamic: 30, static: 60 },
  },
};

export default nextConfig;
