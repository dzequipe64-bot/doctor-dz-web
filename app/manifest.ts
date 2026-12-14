import type { MetadataRoute } from 'next';

export const dynamic = 'force-static';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Doctor DZ',
    short_name: 'Doctor DZ',
    description: 'ملف صحي شخصي وتذكيرات دوائية بإذن واضح.',
    start_url: '/medical-file',
    scope: '/',
    display: 'standalone',
    background_color: '#f4fbff',
    theme_color: '#0b3d6b',
    lang: 'ar',
    dir: 'rtl',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}
