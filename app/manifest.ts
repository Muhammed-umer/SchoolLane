import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'SchoolLane Transport',
    short_name: 'SchoolLane',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#f6f3eb',
    theme_color: '#26382d',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    ],
  };
}
