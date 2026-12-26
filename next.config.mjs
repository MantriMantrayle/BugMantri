/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // playwright-core is loaded dynamically by the server-side browser collector; keep it external.
  serverExternalPackages: ['playwright-core'],
  experimental: {
    serverActions: { bodySizeLimit: '2mb' },
  },
  outputFileTracingIncludes: {},
};

export default nextConfig;
