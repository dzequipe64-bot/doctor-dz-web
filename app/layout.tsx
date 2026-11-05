import './globals.css';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Doctor DZ | الرعاية الصحية الرقمية في الجزائر',
  description: 'منصة صحية عربية للمرضى والأطباء والمختبرات والصيدليات.',
  manifest: '/manifest.webmanifest',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <body>{children}</body>
    </html>
  );
}
