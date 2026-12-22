import type { MetadataRoute } from 'next';

/** Installable app: home-screen icon, opens full screen, shortcuts on long-press. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Shopify Catering Service',
    short_name: 'Catering',
    description: 'Catering orders, duty roster and payments for the Shopify team.',
    start_url: '/dashboard',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#05110d',
    theme_color: '#05110d',
    categories: ['food', 'productivity', 'business'],
    icons: [
      { src: '/pwa-icon/any-192', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/pwa-icon/any-512', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/pwa-icon/maskable-512', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      { src: '/apple-icon', sizes: '180x180', type: 'image/png' },
    ],
    shortcuts: [
      { name: 'Menu & order', short_name: 'Order', url: '/menu', icons: [{ src: '/pwa-icon/any-192', sizes: '192x192' }] },
      { name: 'My Catering Hub', short_name: 'My Hub', url: '/user', icons: [{ src: '/pwa-icon/any-192', sizes: '192x192' }] },
      { name: 'Duty Roster', short_name: 'Duty', url: '/roster', icons: [{ src: '/pwa-icon/any-192', sizes: '192x192' }] },
    ],
  };
}
