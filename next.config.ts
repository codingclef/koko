import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async headers() {
    return ['/join', '/join-app', '/login', '/auth/callback'].map((source) => ({
      source,
      headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
    }));
  },
};

export default nextConfig;
