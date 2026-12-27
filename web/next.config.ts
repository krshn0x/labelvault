import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    return [
      { source: "/devnet", destination: "/wallet", permanent: true },
      ...["view", "campaign"].map(key => ({
        source: "/", has: [{ type: "query" as const, key }], destination: "/wallet", permanent: true,
      })),
    ];
  },
};

export default nextConfig;
