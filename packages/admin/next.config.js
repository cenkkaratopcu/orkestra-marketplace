/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@orkestra/shared'],
  experimental: {
    typedRoutes: false,
  },
};

module.exports = nextConfig;
