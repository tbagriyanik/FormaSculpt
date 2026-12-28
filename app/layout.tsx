import type { Metadata, Viewport } from 'next';
import { Plus_Jakarta_Sans, JetBrains_Mono } from 'next/font/google';
import { PWARuntime } from '@/components/PWARuntime';
import './globals.css';

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-mono',
  display: 'swap',
});

export const viewport: Viewport = {
  themeColor: '#161920',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export const metadata: Metadata = {
  title: 'Forma Sculpt — 3D Sculpting, Masking, Clipping & OBJ/STL Studio',
  description:
    'Online 3D sculpting software with real-time brushes, masking, plane clipping, texture painting, polygon optimization, and native OBJ, STL, GLB, and Blender import/export.',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'FormaSculpt',
  },
  icons: {
    icon: [
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/favicon.ico', sizes: 'any' },
    ],
    apple: [
      { url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
    ],
  },
  openGraph: {
    title: 'Forma Sculpt — 3D Sculpting Studio',
    description:
      'Sculpt, mask, clip, paint textures, optimize polygons, and export OBJ, STL, GLB, and Blender meshes directly in your browser.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Forma Sculpt — 3D Sculpting Studio',
    description:
      'Sculpt, mask, clip, paint textures, optimize polygons, and export OBJ, STL, GLB, and Blender meshes directly in your browser.',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${plusJakarta.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <body
        className="font-sans antialiased bg-[var(--bg-canvas)] text-[var(--text-primary)] overflow-hidden select-none"
        suppressHydrationWarning
      >
        {children}
        <PWARuntime />
      </body>
    </html>
  );
}
