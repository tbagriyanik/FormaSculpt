import type { Metadata } from 'next';
import { Plus_Jakarta_Sans, JetBrains_Mono } from 'next/font/google';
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

export const metadata: Metadata = {
  title: 'Forma Sculpt — 3D Sculpting, Masking, Clipping & OBJ/STL Studio',
  description:
    'Online 3D sculpting software with real-time brushes, masking, plane clipping, texture painting, and native OBJ and STL import/export.',
  openGraph: {
    title: 'Forma Sculpt — 3D Sculpting Studio',
    description:
      'Sculpt, mask, clip, paint textures, and export high-resolution OBJ and STL meshes directly in your browser.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Forma Sculpt — 3D Sculpting Studio',
    description:
      'Sculpt, mask, clip, paint textures, and export high-resolution OBJ and STL meshes directly in your browser.',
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
    >
      <body
        className="font-sans antialiased bg-[#16181d] text-[#f1f3f5] overflow-hidden select-none"
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}
