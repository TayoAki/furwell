import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Furwell marketing site (static).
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
