/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  compress: true,
  images: {
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [
      { protocol: 'https', hostname: 'images.unsplash.com' },
      { protocol: 'https', hostname: 'lh3.googleusercontent.com' },
      { protocol: 'https', hostname: 'firebasestorage.googleapis.com' },
      { protocol: 'https', hostname: 'ui-avatars.com' },
    ],
  },
  experimental: {
    optimizePackageImports: ['lucide-react', 'date-fns'],
  },
  // Google sign-in redirect fallback: serve Firebase's auth handler from this site's own domain, so the
  // redirect flow keeps working in browsers that block third-party storage (and when popups are blocked).
  async rewrites() {
    return [
      { source: '/__/auth/:path*', destination: 'https://shopify-catering-service.firebaseapp.com/__/auth/:path*' },
      { source: '/__/firebase/:path*', destination: 'https://shopify-catering-service.firebaseapp.com/__/firebase/:path*' },
    ];
  },
  async headers() {
    return [
      {
        // The push worker must always be fresh so fixes reach every browser
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      {
        source: '/:all*(svg|jpg|png|webp|avif|ico|woff|woff2)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
    ];
  },
};

module.exports = nextConfig;
