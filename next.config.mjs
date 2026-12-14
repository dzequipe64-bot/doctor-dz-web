/** @type {import('next').NextConfig} */
const firebaseStaticExport = process.env.FIREBASE_STATIC_EXPORT === 'true';

const nextConfig = {
  reactStrictMode: true,
  allowedDevOrigins: ['127.0.0.1'],
  ...(firebaseStaticExport && {
    output: 'export',
    images: { unoptimized: true },
  }),
  experimental: {
    agentUpgrade: 'security',
  },
};

export default nextConfig;
