import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';
import { siteConfig } from '@/lib/site-config';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  title: `${siteConfig.sign.chinese} · ${siteConfig.sign.english}`,
  description:
    '将真实二维码约束转译为流动水系、院落、林地与高低错落建筑的三维社区实验。',
  openGraph: {
    title: `${siteConfig.sign.chinese} · ${siteConfig.sign.english}`,
    description: '一座只在正上方显露二维码秩序的三维山水社区。',
    images: ['/og.png'],
  },
  twitter: {
    card: 'summary_large_image',
    title: `${siteConfig.sign.chinese} · ${siteConfig.sign.english}`,
    description: '一座只在正上方显露二维码秩序的三维山水社区。',
    images: ['/og.png'],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
