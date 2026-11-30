import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The dashboard is a signed-in, client-rendered app; booking pages fetch live availability.
  transpilePackages: ["@furwell/core"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
