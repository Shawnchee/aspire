import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // @aspire/shared ships TypeScript source (no build step), so Next must compile it.
  transpilePackages: ["@aspire/shared"],
  // No floating Next.js dev badge (it shows up in demo recordings).
  devIndicators: false,
  // @aspire/shared uses NodeNext-style "./x.js" specifiers for .ts files (the worker needs them).
  // Turbopack can't map .js → .ts, so the app builds with webpack (`--webpack` in package.json).
  // Earn was folded into the Board.
  async redirects() {
    return [{ source: "/earn", destination: "/trade", permanent: false }];
  },
  webpack: (config) => {
    config.resolve.extensionAlias = {
      ...(config.resolve.extensionAlias ?? {}),
      ".js": [".ts", ".tsx", ".js"],
    };
    return config;
  },
};

export default nextConfig;
