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
    // reuse pages visited in the last 30 s when navigating back and forth (instant tab switches);
    // server actions that change data call revalidatePath(), which clears this cache
    staleTimes: { dynamic: 30, static: 300 },
  },
};

export default nextConfig;
