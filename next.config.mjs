/** @type {import('next').NextConfig} */
const nextConfig = {
  trailingSlash: true,
  // Local trial only. Resolve even existing stale files against the same
  // selected_posts window as the current development home.
  ...(process.env.NODE_ENV === "development" && process.env.MOBOM_HOME_PREVIEW_KEY && !process.env.MOBOM_HOME_KEY ? {
    async rewrites() {
      return {
        beforeFiles: [{
          source: "/data/posts/v1/:id([a-f0-9]{16}).json",
          destination: "/api/preview-post/:id/",
        }],
      };
    },
  } : {}),
  cacheComponents: false,
  turbopack: { root: process.cwd() },
  allowedDevOrigins: ["127.0.0.1"],
  // Let OpenNext copy the complete workerd export used by node-postgres.
  serverExternalPackages: ["pg-cloudflare"],
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
