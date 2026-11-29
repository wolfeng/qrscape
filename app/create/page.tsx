import type { Metadata } from 'next';
import { siteConfig } from '@/lib/site-config';

import { HiddenCity } from '@/components/hidden-city';

export const metadata: Metadata = {
  title: `二维码生成器 · ${siteConfig.sign.chinese}`,
};

export default function CreatePage() {
  return <HiddenCity mode="create" />;
}
