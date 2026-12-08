import type { MetadataRoute } from 'next';

/** Lets members install the site as an app (needed for push notifications on iPhone / iPad). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Shopify Catering Service',
    short_name: 'Catering',
    description: 'Catering orders, duty roster and payments for the Shopify team.',
    start_url: '/dashboard',
    scope: '/',
    display: 'standalone',
    background_color: '#020617',
    theme_color: '#064e3b',
    icons: [
      { src: '/apple-icon', sizes: '180x180', type: 'image/png' },
      { src: '/icon', sizes: '32x32', type: 'image/png' },
    ],
  };
}
